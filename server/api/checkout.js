// POST /api/checkout: turns a basket into a Stripe Checkout page.
// Optional settings: SHIPPING_POSTI_EUR, SHIPPING_MATKAHUOLTO_EUR ("off" hides one), PICKUP_ENABLED ("false" hides pickup),
// FREE_DELIVERY_OVER_EUR (default 40): orders from this amount get free delivery in Espoo, Helsinki and Vantaa.
import { ITEMS } from "../../lib/catalog.js";
import { json } from "../../lib/server.js";
import { readCoupons, checkCoupon, applyDiscount, normCode } from "../../lib/coupons.js";

const DEFAULT_SHIPPING = { posti: "7.90", matkahuolto: "6.90" };   // keep in sync with the website text
const cents = eur => Math.round(Number(eur) * 100);
export const FREE_AREA_NAME = "Free delivery – Espoo, Helsinki & Vantaa";
export const freeOverCents = env => cents(env.FREE_DELIVERY_OVER_EUR || "40");

export function shippingOptions(env, subtotalCents = 0) {
  const out = [];
  if (subtotalCents >= freeOverCents(env)) out.push({ name: FREE_AREA_NAME, eur: 0, free: true });
  const posti = env.SHIPPING_POSTI_EUR || DEFAULT_SHIPPING.posti;
  const mh = env.SHIPPING_MATKAHUOLTO_EUR || DEFAULT_SHIPPING.matkahuolto;
  if (mh !== "off") out.push({ name: "Matkahuolto", eur: mh });
  if (posti !== "off") out.push({ name: "Posti", eur: posti });
  if (env.PICKUP_ENABLED !== "false") out.push({ name: "Pickup in Espoo (free)", eur: 0 });
  return out;
}

// Checks the basket against the catalogue and the stock; returns priced lines (cents) and the stock string.
export function priceBasket(items) {
  const byId = Object.fromEntries(ITEMS.map(i => [i.id, i]));
  if (!Array.isArray(items) || !items.length || items.length > 40) throw new Error("bad_basket");
  const wanted = {};
  items.forEach(({ sku, qty }) => { wanted[sku] = (wanted[sku] || 0) + Math.floor(Number(qty)); });
  // Stock check: never sell more than the stock saved in the admin (no number = not tracked)
  for (const [sku, q] of Object.entries(wanted)) {
    const [id, k] = String(sku).split("~"); const it = byId[id]; const o = it && it.options[Number(k) || 0];
    if (o && Number.isInteger(o.stock) && q > o.stock) {
      throw new Error((o.stock <= 0 ? "sold_out:" : "not_enough:") + it.title + (o.label ? ` (${o.label})` : ""));
    }
  }
  const lines = items.map(({ sku, qty }) => {
    const [id, k] = String(sku).split("~");
    const it = byId[id]; const o = it && it.options[Number(k) || 0];
    const q = Math.floor(Number(qty));
    if (!it || !o || !(q >= 1 && q <= 20)) throw new Error("bad_item");
    return { sku: String(sku), qty: q, name: it.title + (o.label ? ` (${o.label})` : ""), unit: cents(o.price), image: it.image };
  });
  // What was bought, so the stock can be lowered after the order (see /api/stripe-webhook)
  const cart = Object.entries(wanted).map(([sku, q]) => `${sku}*${q}`).join(",");
  return { lines, cart, subtotal: lines.reduce((t, l) => t + l.unit * l.qty, 0) };
}
// Applies a coupon code to a priced basket: lower line prices, subtotal after the discount, and the code and discount for the order.
export async function withCoupon(env, basket, code) {
  if (!normCode(code)) return basket;
  let list;
  try { ({ list } = await readCoupons(env)); } catch (e) { console.error("coupons", e.message); throw new Error("coupon_unavailable"); }
  const r = checkCoupon(list, code, basket.subtotal);
  if (r.error) throw new Error(r.error);
  return { ...basket, lines: applyDiscount(basket.lines, r.discount, r.coupon.code), subtotal: basket.subtotal - r.discount, coupon: r.coupon.code, discount: r.discount };
}
export const couponMeta = (p, basket) => { if (basket.coupon) { p.set("metadata[coupon]", basket.coupon); p.set("metadata[discount]", String(basket.discount)); } };
export const chunk = (p, key, str) => { for (let c = 0; c * 480 < str.length && c < 20; c++) p.set(`metadata[${key}_${c}]`, str.slice(c * 480, c * 480 + 480)); };

export function buildSession(basket, origin, shipping) {
  const { lines, cart } = basket;
  const p = new URLSearchParams();
  p.set("mode", "payment");
  p.set("locale", "auto");
  p.set("success_url", `${origin}/thanks?session_id={CHECKOUT_SESSION_ID}`);
  p.set("cancel_url", `${origin}/#collection`);
  p.set("shipping_address_collection[allowed_countries][0]", "FI");
  p.set("phone_number_collection[enabled]", "true");
  p.set("billing_address_collection", "auto");
  chunk(p, "cart", cart);
  couponMeta(p, basket);
  lines.forEach((l, i) => {
    const L = `line_items[${i}]`;
    p.set(`${L}[quantity]`, String(l.qty));
    p.set(`${L}[price_data][currency]`, "eur");
    p.set(`${L}[price_data][unit_amount]`, String(l.unit));
    p.set(`${L}[price_data][product_data][name]`, l.name);
    if (l.image) p.set(`${L}[price_data][product_data][images][0]`, `${origin}/${l.image}`);
  });
  if (shipping.some(s => s.free)) p.set("custom_text[shipping_address][message]", "Free delivery is for addresses in Espoo, Helsinki and Vantaa. Other addresses: please choose Matkahuolto, Posti or pickup.");
  shipping.forEach((s, i) => {
    const S = `shipping_options[${i}][shipping_rate_data]`;
    p.set(`${S}[type]`, "fixed_amount");
    p.set(`${S}[display_name]`, s.name);
    p.set(`${S}[fixed_amount][amount]`, String(cents(s.eur)));
    p.set(`${S}[fixed_amount][currency]`, "eur");
  });
  return p;
}

export async function onRequestPost({ request, env }) {
  if (!env.STRIPE_SECRET_KEY || !shippingOptions(env).some(s => s.eur > 0)) return json(503, { error: "not_configured" });
  let body;
  try { body = await request.json(); } catch { return json(400, { error: "bad_json" }); }
  const origin = new URL(request.url).origin;
  let params;
  try { const basket = await withCoupon(env, priceBasket(body.items), body.coupon); params = buildSession(basket, origin, shippingOptions(env, basket.subtotal)); }
  catch (e) { return json(400, { error: e.message }); }
  const r = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: params
  });
  const data = await r.json();
  if (!r.ok) { console.error("Stripe error", data?.error?.message); return json(502, { error: "stripe_error" }); }
  return json(200, { url: data.url });
}
