// Order emails, sent through Resend (resend.com) from orders@almomin.eu.
// Secret in Cloudflare (Settings → Variables and Secrets): RESEND_API_KEY.
// Optional: MAIL_FROM (default "Almo’min <orders@almomin.eu>"), OWNER_EMAIL (default almomin.eu@gmail.com).
import { stripe } from "./server.js";

const SITE = "https://almomin.eu";
const WHATSAPP = "+358 41 722 5258";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const eur = cents => "€" + (Number(cents || 0) / 100).toFixed(2);
const addrLines = a => a ? [a.line1, a.line2, [a.postal_code, a.city].filter(Boolean).join(" "), a.country === "FI" ? "Finland" : a.country].filter(Boolean) : [];

// One order in a simple shape (used by the admin and the emails)
export function orderFromSession(s) {
  const ship = s.collected_information?.shipping_details || s.shipping_details || null;
  const rate = s.shipping_cost?.shipping_rate;
  return {
    id: s.id, created: s.created, total: s.amount_total, subtotal: s.amount_subtotal, currency: s.currency,
    paid: s.payment_status, paymentIntent: typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id,
    customer: { name: s.customer_details?.name || ship?.name || "", email: s.customer_details?.email || "", phone: s.customer_details?.phone || "" },
    shipping: ship ? { name: ship.name, address: ship.address } : null,
    delivery: { name: typeof rate === "object" && rate ? rate.display_name : "", amount: s.shipping_cost?.amount_total ?? 0 },
    items: (s.line_items?.data || []).map(l => ({ name: l.description, qty: l.quantity, amount: l.amount_total })),
    status: s.metadata?.fulfil_status || "new", tracking: s.metadata?.tracking || "", note: s.metadata?.note || "",
    mailed: { customer: s.metadata?.mail_customer || "", owner: s.metadata?.mail_owner || "", packed: s.metadata?.mail_packed || "", shipped: s.metadata?.mail_shipped || "" }
  };
}

export async function loadOrder(env, id) {
  const q = new URLSearchParams(); q.append("expand[]", "line_items"); q.append("expand[]", "shipping_cost.shipping_rate");
  return stripe(env, `checkout/sessions/${id}?${q}`);
}

export const mailConfigured = env => !!env.RESEND_API_KEY;

async function send(env, { to, subject, html, text, replyTo }) {
  if (!env.RESEND_API_KEY) throw Object.assign(new Error("email_not_configured"), { status: 503 });
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.MAIL_FROM || "Almo’min <orders@almomin.eu>", to: [to], subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}) })
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error("email_failed: " + (data.message || r.status)), { status: 502 });
  return data.id;
}

const isPickup = o => /pick/i.test(o.delivery.name || "");
const itemRows = o => o.items.map(i => `
  <tr><td style="padding:8px 0;border-bottom:1px solid #EDE4D1;color:#0B2E27">${i.qty} × ${esc(i.name)}</td>
      <td style="padding:8px 0;border-bottom:1px solid #EDE4D1;text-align:right;white-space:nowrap;color:#0B2E27">${eur(i.amount)}</td></tr>`).join("") + `
  <tr><td style="padding:8px 0;color:#3D554E">${esc(o.delivery.name || "Delivery")}</td><td style="padding:8px 0;text-align:right;color:#3D554E">${eur(o.delivery.amount)}</td></tr>
  <tr><td style="padding:10px 0;border-top:2px solid #0B2E27;font-weight:700;color:#0B2E27">Total</td>
      <td style="padding:10px 0;border-top:2px solid #0B2E27;text-align:right;font-weight:700;color:#0B2E27">${eur(o.total)}</td></tr>`;

function layout(inner) {
  return `<!doctype html><html><body style="margin:0;background:#F6F0E3;font-family:Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F6F0E3;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #D9CDB2">
<tr><td style="background:#0B2E27;padding:26px;text-align:center"><img src="${SITE}/assets/own/full-gold.png" alt="Almo’min" width="120" style="width:120px;max-width:50%;height:auto"></td></tr>
<tr><td style="padding:28px 26px;font-size:15px;line-height:1.55;color:#0B2E27">${inner}</td></tr>
<tr><td style="background:#0B2E27;color:#D9CDB2;padding:18px 26px;font-size:12.5px;line-height:1.6;text-align:center">
Almo’min · Islamic books for children · <a href="${SITE}" style="color:#D4AF5A">almomin.eu</a><br>
WhatsApp ${WHATSAPP} · Instagram @almomin.eu</td></tr>
</table></td></tr></table></body></html>`;
}

export async function sendCustomerEmail(env, o) {
  if (!o.customer.email) throw Object.assign(new Error("no_customer_email"), { status: 400 });
  const first = (o.customer.name || "").trim().split(/\s+/)[0] || "";
  const no = o.id.slice(-8);
  const next = isPickup(o)
    ? "We will contact you on WhatsApp or by phone to agree a pickup time in Espoo."
    : "We pack every order with care and send it within 1–3 working days. You will get your tracking number as soon as it is on its way.";
  const where = isPickup(o) ? "" : `<p style="margin:18px 0 0"><b>Delivery address</b><br>${[o.shipping?.name, ...addrLines(o.shipping?.address)].filter(Boolean).map(esc).join("<br>")}</p>`;
  const html = layout(`
<p style="margin:0 0 6px;font-size:13px;letter-spacing:2px;color:#B8902F;font-weight:700">ORDER #${esc(no)}</p>
<h1 style="margin:0 0 14px;font-family:Georgia,serif;font-weight:400;font-size:28px;color:#0B2E27">JazakAllahu khayran${first ? ", " + esc(first) : ""}!</h1>
<p style="margin:0 0 18px">Assalamu alaikum. Thank you for your order. Your payment has been received and your books are reserved for you.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px">${itemRows(o)}</table>
${where}
<p style="margin:18px 0 0"><b>What happens next</b><br>${next}</p>
<p style="margin:18px 0 0">Any questions? Just reply to this email or message us on WhatsApp ${WHATSAPP}.</p>
<p style="margin:22px 0 0;font-style:italic;color:#3D554E">May every page bring your little ones closer to Allah.<br>With love and du’as, the Almo’min family</p>`);
  const text = [`JazakAllahu khayran${first ? ", " + first : ""}! Order #${no}`, "",
    ...o.items.map(i => `${i.qty} × ${i.name}  ${eur(i.amount)}`), `${o.delivery.name || "Delivery"}  ${eur(o.delivery.amount)}`, `Total  ${eur(o.total)}`, "",
    next, "", `Questions? Reply to this email or WhatsApp ${WHATSAPP}.`, "almomin.eu"].join("\n");
  return send(env, { to: o.customer.email, subject: `Your Almo’min order #${no} is confirmed`, html, text, replyTo: env.OWNER_EMAIL || "almomin.eu@gmail.com" });
}

export async function sendOwnerEmail(env, o) {
  const no = o.id.slice(-8);
  const contact = [o.customer.email, o.customer.phone].filter(Boolean);
  const html = layout(`
<p style="margin:0 0 6px;font-size:13px;letter-spacing:2px;color:#B8902F;font-weight:700">NEW ORDER #${esc(no)}</p>
<h1 style="margin:0 0 16px;font-family:Georgia,serif;font-weight:400;font-size:28px">${eur(o.total)} from ${esc(o.customer.name || "a customer")}</h1>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px">${itemRows(o)}</table>
<p style="margin:18px 0 0"><b>${isPickup(o) ? "Pickup in Espoo" : "Send to"}</b><br>${[o.shipping?.name, ...addrLines(o.shipping?.address)].filter(Boolean).map(esc).join("<br>")}</p>
<p style="margin:14px 0 0"><b>Contact</b><br>${contact.map(esc).join("<br>")}${o.customer.phone ? `<br><a href="https://wa.me/${esc(o.customer.phone.replace(/\D/g, ""))}" style="color:#B8902F">WhatsApp the customer</a>` : ""}</p>
<p style="margin:22px 0 0"><a href="${SITE}/admin/" style="display:inline-block;background:#D4AF5A;color:#0B2E27;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px">Open the admin</a></p>`);
  const text = [`New order #${no}: ${eur(o.total)} from ${o.customer.name}`, "", ...o.items.map(i => `${i.qty} × ${i.name}  ${eur(i.amount)}`),
    `${o.delivery.name}  ${eur(o.delivery.amount)}`, "", ...[o.shipping?.name, ...addrLines(o.shipping?.address)].filter(Boolean), "", ...contact, "", `${SITE}/admin/`].join("\n");
  return send(env, { to: env.OWNER_EMAIL || "almomin.eu@gmail.com", subject: `🛍 New order ${eur(o.total)} – ${o.customer.name || "customer"}`, html, text, replyTo: o.customer.email || undefined });
}

// Tracking page for the carrier of this order (Matkahuolto or Posti)
export function trackingUrl(o) {
  const t = encodeURIComponent((o.tracking || "").trim()); if (!t) return "";
  return /posti/i.test(o.delivery.name || "") ? `https://www.posti.fi/en/tracking#/lahetys/${t}` : `https://www.matkahuolto.fi/seuranta?parcelNumber=${t}`;
}

// Status updates to the customer: "packed" and "shipped"
export async function sendStatusEmail(env, o, status) {
  if (!o.customer.email) throw Object.assign(new Error("no_customer_email"), { status: 400 });
  const first = (o.customer.name || "").trim().split(/\s+/)[0] || "";
  const no = o.id.slice(-8), pickup = isPickup(o), link = trackingUrl(o);
  const items = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;margin-top:6px">${o.items.map(i => `
    <tr><td style="padding:6px 0;border-bottom:1px solid #EDE4D1;color:#0B2E27">${i.qty} × ${esc(i.name)}</td></tr>`).join("")}</table>`;
  let subject, title, body, textBody;
  if (status === "packed") {
    subject = pickup ? `Your Almo’min order #${no} is ready for pickup` : `Your Almo’min order #${no} is packed`;
    title = pickup ? "Your books are ready!" : "Your books are packed!";
    body = pickup
      ? "Your order is packed and ready to collect in Espoo. We will message you on WhatsApp or call you to agree a time that suits you."
      : `Your order is packed with care and will be on its way with ${esc(o.delivery.name || "the courier")} very soon. We will email you the tracking number as soon as it is sent.`;
    textBody = pickup ? "Your order is packed and ready to collect in Espoo. We will contact you to agree a time."
      : `Your order is packed and will be sent with ${o.delivery.name || "the courier"} very soon. We will email you the tracking number.`;
  } else if (status === "shipped") {
    subject = `Your Almo’min order #${no} is on its way`;
    title = "Your books are on their way!";
    body = `Your order has been sent with ${esc(o.delivery.name || "the courier")}. It usually arrives in 1–3 working days.` +
      (o.tracking ? `<br><br><b>Tracking number:</b> ${esc(o.tracking)}` +
        (link ? `<br><br><a href="${link}" style="display:inline-block;background:#D4AF5A;color:#0B2E27;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px">Track your parcel</a>` : "") : "");
    textBody = `Your order has been sent with ${o.delivery.name || "the courier"}.` + (o.tracking ? ` Tracking number: ${o.tracking}${link ? " (" + link + ")" : ""}` : "");
  } else throw Object.assign(new Error("bad_status"), { status: 400 });
  const html = layout(`
<p style="margin:0 0 6px;font-size:13px;letter-spacing:2px;color:#B8902F;font-weight:700">ORDER #${esc(no)}</p>
<h1 style="margin:0 0 14px;font-family:Georgia,serif;font-weight:400;font-size:28px;color:#0B2E27">${title}</h1>
<p style="margin:0 0 10px">Assalamu alaikum${first ? " " + esc(first) : ""},</p>
<p style="margin:0 0 16px">${body}</p>
<p style="margin:0"><b>In your order</b></p>${items}
<p style="margin:18px 0 0">Any questions? Just reply to this email or message us on WhatsApp ${WHATSAPP}.</p>
<p style="margin:22px 0 0;font-style:italic;color:#3D554E">JazakAllahu khayran for shopping with us.<br>The Almo’min family</p>`);
  const text = [`Assalamu alaikum${first ? " " + first : ""},`, "", textBody, "", ...o.items.map(i => `${i.qty} × ${i.name}`), "", `Questions? WhatsApp ${WHATSAPP}`, "almomin.eu"].join("\n");
  return send(env, { to: o.customer.email, subject, html, text, replyTo: env.OWNER_EMAIL || "almomin.eu@gmail.com" });
}

// Marks on the Stripe order which emails went out, so a retried webhook never sends twice
export async function markMailed(env, id, who) {
  const f = new URLSearchParams(); f.set(`metadata[mail_${who}]`, new Date().toISOString());
  await stripe(env, "checkout/sessions/" + id, { method: "POST", form: f });
}
