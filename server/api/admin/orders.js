// GET /api/admin/orders: paid orders and cash-on-delivery orders from Stripe (Checkout Sessions), newest first.
import { json, requireAdmin, stripe, fail } from "../../../lib/server.js";
import { orderFromSession, orderFromCod, isCod } from "../../../lib/mail.js";
const pick = orderFromSession;
export async function onRequestGet({ request, env }) {
  const denied = await requireAdmin(request, env); if (denied) return denied;
  try {
    const orders = []; let after = "";
    for (let page = 0; page < 5; page++) {          // up to 500 most recent orders
      const q = new URLSearchParams({ limit: "100", status: "complete" });
      q.append("expand[]", "data.line_items"); q.append("expand[]", "data.shipping_cost.shipping_rate");
      if (after) q.set("starting_after", after);
      const res = await stripe(env, "checkout/sessions?" + q);
      res.data.filter(s => s.payment_status === "paid" || s.payment_status === "no_payment_required").forEach(s => orders.push(pick(s)));
      if (!res.has_more || !res.data.length) break;
      after = res.data[res.data.length - 1].id;
    }
    // Cash on delivery: closed sessions marked cod=1
    after = "";
    for (let page = 0; page < 5; page++) {
      const q = new URLSearchParams({ limit: "100", status: "expired" }); if (after) q.set("starting_after", after);
      const res = await stripe(env, "checkout/sessions?" + q);
      res.data.filter(isCod).forEach(s => orders.push(orderFromCod(s)));
      if (!res.has_more || !res.data.length) break;
      after = res.data[res.data.length - 1].id;
    }
    orders.sort((a, b) => b.created - a.created);
    return json(200, { orders });
  } catch (e) { return fail(e); }
}
