// GET /api/admin/coupons: the coupon list. POST: { save: coupon } adds or changes one, { remove: code } deletes one.
// Saved encrypted in data/coupons.json in GitHub (see lib/coupons.js). Changes work at once, no rebuild needed.
import { json, requireAdmin, fail } from "../../../lib/server.js";
import { readCoupons, writeCoupons, CODE, normCode } from "../../../lib/coupons.js";

const bad = m => Object.assign(new Error(m), { status: 400 });
function clean(c) {
  const code = normCode(c.code);
  if (!CODE.test(code)) throw bad("coupon_bad_code");
  const type = c.type === "amount" ? "amount" : "percent";
  const value = Math.round(Number(c.value) * 100) / 100;
  if (!(value > 0) || (type === "percent" ? value > 100 : value > 500)) throw bad("coupon_bad_value");
  const min = Math.max(0, Math.round(Number(c.min || 0) * 100) / 100);
  const expires = c.expires ? String(c.expires) : "";
  if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(expires)) throw bad("coupon_bad_date");
  const limit = Math.max(0, Math.floor(Number(c.limit || 0)));
  return { code, type, value, min, expires, limit, active: c.active !== false, note: String(c.note || "").slice(0, 120) };
}

export async function onRequestGet({ request, env }) {
  const denied = await requireAdmin(request, env); if (denied) return denied;
  try { const { list, locked } = await readCoupons(env); return json(200, { coupons: list, locked }); }
  catch (e) { return fail(e); }
}

export async function onRequestPost({ request, env }) {
  const denied = await requireAdmin(request, env); if (denied) return denied;
  try {
    const b = await request.json();
    const c = b.save ? clean(b.save) : null;
    const was = b.was ? normCode(b.was) : (c && c.code);             // old code when the code itself is renamed
    for (let attempt = 0; attempt < 4; attempt++) {
      let { list, sha, locked } = await readCoupons(env);
      if (locked) list = [];                                         // old file can't be read (password changed): start a new list
      let msg;
      if (c) {
        const i = list.findIndex(x => x.code === was);
        if (list.some((x, k) => x.code === c.code && k !== i)) throw bad("coupon_exists");
        if (i >= 0) list[i] = { ...c, used: list[i].used || 0, created: list[i].created };
        else list.push({ ...c, used: 0, created: new Date().toISOString().slice(0, 10) });
        msg = "Coupons updated";
      } else if (b.remove) {
        list = list.filter(x => x.code !== normCode(b.remove)); msg = "Coupon deleted";
      } else throw bad("bad_request");
      try { await writeCoupons(env, list, sha, msg); return json(200, { ok: true, coupons: list }); }
      catch (e) { if (e.status !== 409) throw e; }
    }
    return json(409, { error: "changed_elsewhere" });
  } catch (e) { return fail(e); }
}
