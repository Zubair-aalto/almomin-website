// POST /api/order-cod: places a cash-on-delivery order (Espoo, Helsinki, Vantaa home delivery, or pickup in Espoo).
// Nothing is charged. The order is saved in Stripe as an unpaid PaymentIntent with the details in its metadata,
// so it shows in the admin next to the card orders. Stock is lowered and the order emails are sent right away.
// Optional setting: COD_ENABLED ("false" turns cash on delivery off).
import { json, stripe } from "../../lib/server.js";
import { priceBasket, chunk, freeOverCents } from "./checkout.js";
import { lowerStock } from "./stripe-webhook.js";
import { orderFromIntent, sendOwnerEmail, sendCustomerEmail, markMailed, mailConfigured, inFreeArea } from "../../lib/mail.js";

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
  try { basket = priceBasket(b.items); } catch (e) { return bad(e.message); }
  if (c.delivery === "home") {
    if (!c.line1) return bad("address");
    if (!/^\d{5}$/.test(c.postal)) return bad("postal");
    if (!inFreeArea({ city: c.city })) return bad("area");
    if (basket.subtotal < freeOverCents(env)) return bad("min_total");
  }
  const ship = 0;                                                        // home delivery from €40 and pickup are both free
  const f = new URLSearchParams();
  f.set("amount", String(basket.subtotal + ship));
  f.set("currency", "eur");
  f.set("payment_method_types[0]", "card");
  f.set("description", `Cash on delivery – ${c.name}`);
  f.set("metadata[cod]", "1");
  for (const k of ["name", "email", "phone", "delivery"]) f.set(`metadata[${k}]`, c[k]);
  if (c.delivery === "home") for (const k of ["line1", "postal", "city"]) f.set(`metadata[${k}]`, c[k]);
  f.set("metadata[ship]", String(ship));
  chunk(f, "items", JSON.stringify(basket.lines.map(l => [l.name, l.qty, l.unit * l.qty])));
  chunk(f, "cart", basket.cart);
  let pi;
  try { pi = await stripe(env, "payment_intents", { method: "POST", form: f }); }
  catch (e) { console.error("cod order failed", e.message); return json(502, { error: "order_failed" }); }

  // Stock, then the two emails. The order is already saved, so a failure here is only logged.
  try {
    const cart = basket.cart.split(",").filter(Boolean).map(x => { const i = x.lastIndexOf("*"); return [x.slice(0, i), parseInt(x.slice(i + 1), 10) || 0]; });
    if (env.GITHUB_TOKEN && await lowerStock(env, cart, pi.id) !== null) {
      const s = new URLSearchParams(); s.set("metadata[stock_done]", "1");
      await stripe(env, "payment_intents/" + pi.id, { method: "POST", form: s });
    }
  } catch (e) { console.error("cod stock update failed", e.message); }
  if (mailConfigured(env)) {
    const o = orderFromIntent(pi);
    for (const [who, fn] of [["owner", sendOwnerEmail], ["customer", sendCustomerEmail]]) {
      try { await fn(env, o); await markMailed(env, pi.id, who); } catch (e) { console.error(`cod ${who} email failed`, e.message); }
    }
  }
  return json(200, { ok: true, id: pi.id.slice(-8) });
}
