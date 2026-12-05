// POST /api/coupon: checks a coupon code against the basket, for the discount shown in the basket.
// (Checkout and cash on delivery check the code again themselves.)
import { json } from "../../lib/server.js";
import { priceBasket } from "./checkout.js";
import { readCoupons, checkCoupon, normCode } from "../../lib/coupons.js";

export async function onRequestPost({ request, env }) {
  const b = await request.json().catch(() => null);
  if (!b || !normCode(b.code)) return json(400, { error: "coupon_invalid" });
  await new Promise(r => setTimeout(r, 300));                       // slows down guessing codes
  let basket;
  try { basket = priceBasket(b.items); } catch (e) { return json(400, { error: e.message }); }
  let list;
  try { ({ list } = await readCoupons(env)); } catch (e) { console.error("coupons", e.message); return json(503, { error: "coupon_unavailable" }); }
  const r = checkCoupon(list, b.code, basket.subtotal);
  if (r.error) return json(400, { error: r.error });
  return json(200, { ok: true, code: r.coupon.code, discount: r.discount, label: r.label, subtotal: basket.subtotal });
}
