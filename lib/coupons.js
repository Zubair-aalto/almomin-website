// Discount coupons, created in almomin.eu/admin.
// They are saved in the website repository as data/coupons.json, ENCRYPTED (the repository is public, so the codes must not be readable there).
// The key comes from ADMIN_PASSWORD: if that password is changed, the old coupons can no longer be read and must be created again.
// A coupon: { code, type: "percent" | "amount", value, min (EUR, 0 = none), expires ("YYYY-MM-DD" or ""), limit (uses, 0 = unlimited), used, active }
import { github, b64FromBytes, b64FromText, textFromB64 } from "./server.js";

const FILE = "data/coupons.json";
const enc = new TextEncoder();
export const CODE = /^[A-Z0-9][A-Z0-9-]{2,23}$/;
export const normCode = c => String(c || "").trim().toUpperCase().replace(/\s+/g, "");

async function key(env) {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode("almomin-coupons:" + (env.ADMIN_PASSWORD || "")));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
async function seal(env, list) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(env), enc.encode(JSON.stringify(list)));
  return JSON.stringify({ note: "Almo'min coupons (encrypted, edit them in almomin.eu/admin)", v: 1, iv: b64FromBytes(iv), data: b64FromBytes(new Uint8Array(data)) }, null, 1) + "\n";
}
async function open(env, text) {
  const f = JSON.parse(text);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(f.iv) }, await key(env), bytes(f.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

// { list, sha, locked }: locked = the file exists but can't be opened (ADMIN_PASSWORD changed)
export async function readCoupons(env) {
  let f;
  try { f = await github(env, `contents/${FILE}?ref=main`); }
  catch (e) { if (/not found/i.test(e.message)) return { list: [], sha: null, locked: false }; throw e; }
  try { return { list: await open(env, textFromB64(f.content)), sha: f.sha, locked: false }; }
  catch { return { list: [], sha: f.sha, locked: true }; }
}
export async function writeCoupons(env, list, sha, message) {
  const body = { message, content: b64FromText(await seal(env, list)), branch: "main" };
  if (sha) body.sha = sha;
  const r = await github(env, `contents/${FILE}`, { method: "PUT", body });
  return r.content?.sha;
}

// Today's date in Finland, "YYYY-MM-DD"
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Helsinki", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

// Checks a code against the basket subtotal (cents). Returns { coupon, discount } or { error }
export function checkCoupon(list, code, subtotal) {
  const c = list.find(x => x.code === normCode(code));
  if (!c || !c.active) return { error: "coupon_invalid" };
  if (c.expires && c.expires < today()) return { error: "coupon_expired" };
  if (c.limit > 0 && (c.used || 0) >= c.limit) return { error: "coupon_used_up" };
  const min = Math.round((c.min || 0) * 100);
  if (subtotal < min) return { error: "coupon_min:" + (c.min || 0) };
  const discount = Math.min(subtotal, c.type === "percent" ? Math.round(subtotal * c.value / 100) : Math.round(c.value * 100));
  return { coupon: c, discount, label: c.type === "percent" ? `${c.value}% off` : `€${Number(c.value).toFixed(2)} off` };
}

// Lowers the line prices so they add up to exactly (subtotal − discount). Stripe can't take negative lines, so the
// discount is spread over the books in proportion to their price; a line may be split in two to land on the exact cent.
export function applyDiscount(lines, discount, code) {
  if (!discount) return lines;
  const subtotal = lines.reduce((t, l) => t + l.unit * l.qty, 0);
  const out = lines.map(l => ({ ...l, off: Math.floor(discount * l.unit / subtotal) }));
  let left = discount - out.reduce((t, l) => t + l.off * l.qty, 0);
  const res = [];
  for (const l of out) {
    const extra = Math.min(left, l.qty, l.unit - l.off);       // units that take one more cent
    left -= Math.max(0, extra);
    const name = `${l.name} · coupon ${code}`;
    if (extra > 0 && extra < l.qty) res.push({ ...l, name, qty: l.qty - extra, unit: l.unit - l.off }, { ...l, name, qty: extra, unit: l.unit - l.off - 1 });
    else res.push({ ...l, name, unit: l.unit - l.off - (extra > 0 ? 1 : 0) });
  }
  return res.map(({ off, ...l }) => l);
}

// Counts one use of a coupon (after a paid card order or a cash-on-delivery order)
export async function useCoupon(env, code, orderId) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { list, sha, locked } = await readCoupons(env);
    const c = list.find(x => x.code === code);
    if (locked || !c) return false;
    c.used = (c.used || 0) + 1;
    try { await writeCoupons(env, list, sha, `Coupon used: order ${String(orderId).slice(-8)}`); return true; }
    catch (e) { if (e.status !== 409) throw e; }
  }
  throw new Error("coupon_update_conflict");
}
