// POST /api/order-cod: places a cash-on-delivery order (Espoo, Helsinki, Vantaa home delivery, or pickup in Espoo).
// Nothing is charged. The order is saved in Stripe as a Checkout Session that is closed at once (so it can never be paid
// online), with metadata cod=1 and the details, so it shows in the admin next to the card orders. Stock is lowered and the order emails are sent right away.
// Optional setting: COD_ENABLED ("false" turns cash on delivery off).
import { json, stripe } from "../../lib/server.js";
import { priceBasket, chunk, freeOverCents, withCoupon, couponMeta } from "./checkout.js";
import { useCoupon } from "../../lib/coupons.js";
import { lowerStock } from "./stripe-webhook.js";
import { orderFromCod, sendOwnerEmail, sendCustomerEmail, markMailed, mailConfigured, inFreeArea } from "../../lib/mail.js";

const clean = (v, n = 120) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
const bad = error => json(400, { error });

export async function onRequestPost({ request, env }) {
  if (env.COD_ENABLED === "false" || !env.STRIPE_SECRET_KEY) return json(503, { error: "cod_unavailable" });
  const b = await request.json().catch(() => null);
  if (!b) return bad("bad_json");
  if (b.website) return json(200, { ok: true, id: "" });              // honeypot: bots fill the hidden field
  const c = {
    name: clean(b.name), email: clean(b.email, 160).toLowerCase(), phone: clean(b.phone, 40),
    line1: clean(b.line1, 160), postal: clean(b.postal, 10), city: clean(b.city, 40), delivery: b.delivery === "pickup" ? "pickup" : "home"
  };
  if (c.name.length < 2) return bad("name");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email)) return bad("email");
  if (c.phone.replace(/\D/g, "").length < 7) return bad("phone");
  let basket;
  try { basket = await withCoupon(env, priceBasket(b.items), b.coupon); } catch (e) { return bad(e.message); }
  if (c.delivery === "home") {
    if (!c.line1) return bad("address");
    if (!/^\d{5}$/.test(c.postal)) return bad("postal");
    if (!inFreeArea({ city: c.city })) return bad("area");
    if (basket.subtotal < freeOverCents(env)) return bad("min_total");
  }
  const ship = 0;                                                        // home delivery from €40 and pickup are both free
  const origin = new URL(request.url).origin;
  const f = new URLSearchParams();
  f.set("mode", "payment");
  f.set("success_url", `${origin}/thanks`);
  f.set("customer_email", c.email);
  basket.lines.forEach((l, i) => {
    const L = `line_items[${i}]`;
    f.set(`${L}[quantity]`, String(l.qty));
    f.set(`${L}[price_data][currency]`, "eur");
    f.set(`${L}[price_data][unit_amount]`, String(l.unit));
    f.set(`${L}[price_data][product_data][name]`, l.name);
  });
  f.set("metadata[cod]", "1");
  for (const k of ["name", "email", "phone", "delivery"]) f.set(`metadata[${k}]`, c[k]);
  if (c.delivery === "home") for (const k of ["line1", "postal", "city"]) f.set(`metadata[${k}]`, c[k]);
  f.set("metadata[ship]", String(ship));
  chunk(f, "items", JSON.stringify(basket.lines.map(l => [l.name, l.qty, l.unit * l.qty])));
  chunk(f, "cart", basket.cart);
  couponMeta(f, basket);
  let pi, saveError = "";
  try {
    pi = await stripe(env, "checkout/sessions", { method: "POST", form: f });
    try { pi = await stripe(env, `checkout/sessions/${pi.id}/expire`, { method: "POST", form: new URLSearchParams() }); }   // close it: nobody can pay it online
    catch (e) { console.error("cod session not closed", e.message); }
  } catch (e) {
    // Never lose the order: if Stripe refuses, the emails below still carry everything (it just won't be in the admin)
    console.error("cod order not saved in Stripe", e.message); saveError = e.message || "stripe_error";
    const meta = {}; for (const [k, v] of f) { const m = /^metadata\[(.+)\]$/.exec(k); if (m) meta[m[1]] = v; }
    pi = { id: "cs_" + Date.now().toString(36).toUpperCase(), amount_total: basket.subtotal + ship, currency: "eur", created: Math.floor(Date.now() / 1000), metadata: meta, unsaved: true };
  }

  // Stock, then the two emails. The order is already saved, so a failure here is only logged.
  if (!pi.unsaved) try {
    const cart = basket.cart.split(",").filter(Boolean).map(x => { const i = x.lastIndexOf("*"); return [x.slice(0, i), parseInt(x.slice(i + 1), 10) || 0]; });
    if (env.GITHUB_TOKEN) {
      await lowerStock(env, cart, pi.id);
      const s = new URLSearchParams(); s.set("metadata[stock_done]", "1");
      await stripe(env, "checkout/sessions/" + pi.id, { method: "POST", form: s });
    }
  } catch (e) { console.error("cod stock update failed", e.message); }
  if (!pi.unsaved && basket.coupon) try { await useCoupon(env, basket.coupon, pi.id); } catch (e) { console.error("coupon count failed", e.message); }
  const sent = [];
  if (mailConfigured(env)) {
    const o = orderFromCod(pi);
    if (saveError) o.warning = `This order could not be saved in Stripe, so it is NOT in the admin. Keep this email. (Stripe said: ${saveError})`;
    for (const [who, fn] of [["owner", sendOwnerEmail], ["customer", sendCustomerEmail]]) {
      try { await fn(env, o); sent.push(who); if (!pi.unsaved) await markMailed(env, pi.id, who); } catch (e) { console.error(`cod ${who} email failed`, e.message); }
    }
  }
  if (pi.unsaved && !sent.includes("owner")) return json(502, { error: "order_failed", detail: saveError });
  return json(200, { ok: true, id: pi.id.slice(-8), ...(saveError ? { saved: false } : {}) });
}
