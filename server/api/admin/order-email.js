// POST /api/admin/order-email: sends (or resends) the order email, {id, who: "customer" | "owner"}.
import { json, requireAdmin, fail } from "../../../lib/server.js";
import { loadOrder, toOrder, ORDER_ID, sendOwnerEmail, sendCustomerEmail, markMailed } from "../../../lib/mail.js";
export async function onRequestPost({ request, env }) {
  const denied = await requireAdmin(request, env); if (denied) return denied;
  const { id, who } = await request.json().catch(() => ({}));
  if (!ORDER_ID.test(id || "") || !["customer", "owner"].includes(who)) return json(400, { error: "bad_request" });
  try {
    const o = toOrder(await loadOrder(env, id));
    await (who === "customer" ? sendCustomerEmail : sendOwnerEmail)(env, o);
    await markMailed(env, id, who);
    return json(200, { ok: true, to: who === "customer" ? o.customer.email : "owner" });
  } catch (e) { return fail(e); }
}
