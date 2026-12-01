// POST /api/admin/order-update: saves status, tracking number and note on the Stripe order (metadata).
// With notify, moving an order to "packed" or "shipped" emails the customer once (lib/mail.js).
import { json, requireAdmin, stripe, fail } from "../../../lib/server.js";
import { loadOrder, orderFromSession, sendStatusEmail, markMailed, mailConfigured } from "../../../lib/mail.js";
const STATUSES = ["new", "packed", "shipped", "collected", "cancelled"];
export async function onRequestPost({ request, env }) {
  const denied = await requireAdmin(request, env); if (denied) return denied;
  const { id, status, tracking = "", note = "", notify = false } = await request.json().catch(() => ({}));
  if (!/^cs_(live|test)_[A-Za-z0-9]+$/.test(id || "") || !STATUSES.includes(status)) return json(400, { error: "bad_request" });
  try {
    const f = new URLSearchParams();
    f.set("metadata[fulfil_status]", status);
    f.set("metadata[tracking]", String(tracking).slice(0, 200));
    f.set("metadata[note]", String(note).slice(0, 480));
    f.set("metadata[updated]", new Date().toISOString());
    await stripe(env, "checkout/sessions/" + id, { method: "POST", form: f });
    let emailed = "";
    if (notify && (status === "packed" || status === "shipped") && mailConfigured(env)) {
      const s = await loadOrder(env, id);
      if (!s.metadata?.["mail_" + status]) {
        try { await sendStatusEmail(env, orderFromSession(s), status); await markMailed(env, id, status); emailed = status; }
        catch (e) { return json(200, { ok: true, emailError: e.message }); }
      }
    }
    return json(200, { ok: true, emailed });
  } catch (e) { return fail(e); }
}
