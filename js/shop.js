(function () {
  const SHOP = window.SHOP, C = window.ALMOMIN || {};
  if (!SHOP) return;
  SHOP.items = SHOP.items.filter(it => !it.hidden); // hidden in the admin (e.g. out of stock)
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const rich = s => esc(s).replace(/ﷺ/g, '<span class="saw">ﷺ</span>');
  const money = n => "€" + n.toFixed(2);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const byId = Object.fromEntries(SHOP.items.map(it => [it.id, it]));
  const catLabel = id => (SHOP.categories.find(c => c.id === id) || {}).label || "";
  const fromPrice = it => Math.min(...it.options.map(o => o.price));
  const WA = n => "https://wa.me/" + (C.whatsapp || "") + "?text=" + encodeURIComponent(n);

  /* ---------- SKUs: "id" or "id~optionIndex" ---------- */
  const skuOf = (it, k) => it.options.length > 1 ? `${it.id}~${k}` : it.id;
  const parse = sku => { const [id, k] = sku.split("~"); const it = byId[id]; if (!it) return null; const o = it.options[+k || 0]; return o ? { it, o } : null; };
  /* ---------- Stock (set in the admin; no number = not tracked) ---------- */
  const stockOfSku = sku => { const p = parse(sku); return p && Number.isFinite(p.o.stock) ? p.o.stock : Infinity; };
  const maxQty = sku => Math.min(20, stockOfSku(sku));
  const soldOut = it => it.options.every(o => o.stock === 0);
  const lowest = it => { const s = it.options.map(o => o.stock).filter(Number.isFinite); return s.length === it.options.length ? Math.max(...s) : Infinity; };
  const stockText = n => !Number.isFinite(n) ? "" : n <= 0 ? "Sold out" : n <= 3 ? `Only ${n} left` : `In stock: ${n}`;
  const nameOf = sku => { const p = parse(sku); return p ? p.it.title + (p.o.label ? ` (${p.o.label})` : "") : sku; };

  /* ---------- Basket state (saved in this browser) ---------- */
  let bag = [];
  try { bag = JSON.parse(localStorage.getItem("almomin-bag") || "[]").filter(l => parse(l.sku)); } catch (e) { bag = []; }
  // keep the saved basket within today's stock
  bag = bag.map(l => ({ ...l, qty: Math.min(l.qty, stockOfSku(l.sku), 20) })).filter(l => l.qty > 0);
  const save = () => { try { localStorage.setItem("almomin-bag", JSON.stringify(bag)); } catch (e) {} };
  const count = () => bag.reduce((s, l) => s + l.qty, 0);
  const subtotal = () => bag.reduce((s, l) => s + parse(l.sku).o.price * l.qty, 0);
  const add = (sku, qty = 1) => {
    const max = maxQty(sku), l = bag.find(x => x.sku === sku), have = l ? l.qty : 0;
    if (max <= 0) return toast(nameOf(sku), "Sold out:");
    if (have >= max) return toast(nameOf(sku), `Only ${max} in stock:`);
    if (l) l.qty = Math.min(max, l.qty + qty); else bag.push({ sku, qty: Math.min(max, qty) });
    save(); renderBag(); toast(nameOf(sku));
  };

  /* ---------- Collection grid ---------- */
  const grid = $("shopGrid"), chips = $("shopChips");
  const GROUPS = SHOP.groups || {};
  // Search: lower-case, no accents, straight apostrophes, so "yunus", "Yūnus" and "Yunus’" all match
  const norm = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘`]/g, "'").toLowerCase();
  const textOf = it => norm([it.title, it.desc, it.specs, catLabel(it.cat), (it.includes || []).map(b => b.title).join(" "),
    it.group && GROUPS[it.group] ? GROUPS[it.group].title : "", it.options.map(o => o.label || "").join(" ")].join(" "));
  const groupCard = (id, g) => `
    <li data-cat="bundles" data-group-card="${id}" data-text="${esc(norm(g.title + " " + g.sub))}">
      <a class="pc pc--bundle pc--group" href="${g.url}">
        <span class="pc__stage"><img src="${g.cover}" alt="${esc(g.title)}" loading="lazy"></span>
        <span class="pc__meta">
          <span class="pc__cat">Prophet stories</span>
          <span class="pc__title">${esc(g.title)}: ${esc(g.sub)}</span>
          <span class="pc__price">${esc(g.price)}</span>
          <span class="pc__more">Explore each book →</span>
        </span>
      </a>
    </li>`;
  const card = it => `
    <li data-cat="${it.cat}"${it.group ? ` data-in-group="${it.group}"` : ""} data-text="${esc(textOf(it))}">
      <a class="pc${it.cat === "bundles" ? " pc--bundle" : ""}" href="/books/${it.id}/" data-open="${it.id}">
        <span class="pc__stage"><img src="${it.cover}" alt="${esc(it.title)}" loading="lazy">${soldOut(it) ? '<span class="pc__new pc__new--out">Sold out</span>' : it.isNew ? '<span class="pc__new">New</span>' : ""}</span>
        <span class="pc__meta">
          <span class="pc__cat">${esc(catLabel(it.cat))}</span>
          <span class="pc__title">${rich(it.title)}</span>
          <span class="pc__price">${it.options.length > 1 ? "from " : ""}${money(fromPrice(it))}</span>
          ${Number.isFinite(lowest(it)) && lowest(it) > 0 ? `<span class="pc__stock${lowest(it) <= 3 ? " is-low" : ""}">${stockText(lowest(it))}</span>` : ""}
        </span>
      </a>
    </li>`;
  // Every product is in the grid. Books in a series show as one card while browsing, and one by one when searching.
  const seen = new Set();
  grid.innerHTML = SHOP.items.map(it => {
    if (it.group && GROUPS[it.group] && !seen.has(it.group)) { seen.add(it.group); return groupCard(it.group, GROUPS[it.group]) + card(it); }
    return card(it);
  }).join("");
  const browseCount = grid.querySelectorAll("li:not([data-in-group])").length;

  const opts = [{ id: "all", label: `All ${browseCount}` }, ...SHOP.categories];
  chips.innerHTML = opts.map((o, i) => `<button class="chip" role="tab" type="button" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}" data-f="${o.id}">${esc(o.label)}</button>`).join("");

  const search = $("shopSearch"), status = $("shopStatus"), empty = $("shopEmpty");
  let cat = "all";
  const apply = () => {
    // "duas" also finds "dua"; if no book has every word, show books with any of them
    const words = norm(search ? search.value : "").split(/\s+/).filter(Boolean).map(w => w.length > 3 ? w.replace(/s$/, "") : w);
    const has = (li, w) => li.dataset.text.includes(w);
    const lis = [...grid.querySelectorAll("li")];
    const all = words.length && lis.some(li => !li.dataset.groupCard && (cat === "all" || li.dataset.cat === cat) && words.every(w => has(li, w)));
    let n = 0;
    lis.forEach(li => {
      const inCat = cat === "all" || li.dataset.cat === cat;
      const hit = all ? words.every(w => has(li, w)) : words.some(w => has(li, w));
      const show = words.length
        ? inCat && hit && !li.dataset.groupCard          // searching: show matching books one by one
        : inCat && !li.dataset.inGroup;                   // browsing: series shown as one card
      li.hidden = !show; if (show) n++;
    });
    if (status) status.textContent = words.length ? (n ? `${n} result${n === 1 ? "" : "s"} for “${search.value.trim()}”` : "") : "";
    if (empty) empty.hidden = !(words.length && n === 0);
  };
  const select = btn => {
    chips.querySelectorAll(".chip").forEach(c => { c.setAttribute("aria-selected", c === btn); c.tabIndex = c === btn ? 0 : -1; });
    cat = btn.dataset.f; apply();
  };
  if (search) {
    search.addEventListener("input", apply);
    search.addEventListener("keydown", e => { if (e.key === "Escape") { search.value = ""; apply(); } });
    $("shopSearchClear").addEventListener("click", () => { search.value = ""; apply(); search.focus(); });
    // /?q=yunus or /#search (from the search button on other pages)
    const q = new URLSearchParams(location.search).get("q");
    if (q || location.hash === "#search") {
      if (q) search.value = q;
      apply();
      requestAnimationFrame(() => { $("collection").scrollIntoView({ block: "start" }); search.focus({ preventScroll: true }); });
    }
    // The search button in the top bar: scroll to the shop and put the cursor in the search box
    document.addEventListener("click", e => {
      const a = e.target.closest("[data-search]"); if (!a) return;
      e.preventDefault(); $("collection").scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      setTimeout(() => search.focus({ preventScroll: true }), reduce ? 0 : 450);
    });
  }
  apply();
  chips.addEventListener("click", e => { const b = e.target.closest(".chip"); if (b) select(b); });
  document.addEventListener("click", e => {
    const f = e.target.closest("[data-filter]"); if (!f) return;
    const chip = chips.querySelector(`[data-f="${f.dataset.filter}"]`); if (chip) select(chip);
  });
  chips.addEventListener("keydown", e => {
    if (!["ArrowRight", "ArrowLeft"].includes(e.key)) return;
    const all = [...chips.querySelectorAll(".chip")]; let i = all.indexOf(document.activeElement);
    i = (i + (e.key === "ArrowRight" ? 1 : -1) + all.length) % all.length; all[i].focus(); select(all[i]); e.preventDefault();
  });

  if (!reduce) grid.addEventListener("pointermove", e => {
    const card = e.target.closest(".pc"); if (!card || e.pointerType !== "mouse") return;
    const r = card.getBoundingClientRect();
    card.style.setProperty("--tx", ((e.clientY - r.top) / r.height - .5) * -8 + "deg");
    card.style.setProperty("--ty", ((e.clientX - r.left) / r.width - .5) * 10 + "deg");
  });
  grid.addEventListener("pointerout", e => { const c = e.target.closest(".pc"); if (c && !c.contains(e.relatedTarget)) { c.style.removeProperty("--tx"); c.style.removeProperty("--ty"); } });

  /* ---------- Product dialog ---------- */
  const pd = $("pd");
  let cur = null, opt = 0;
  const paint = () => {
    const o = cur.options[opt];
    $("pd-price").textContent = money(o.price);
    const n = Number.isFinite(o.stock) ? o.stock : Infinity;
    $("pd-stock").textContent = stockText(n); $("pd-stock").className = "pd__stock" + (n <= 0 ? " is-out" : n <= 3 ? " is-low" : "");
    $("pd-add").disabled = n <= 0; $("pd-add").textContent = n <= 0 ? "Sold out" : "Add to basket";
    $("pd-wa").href = WA(`Assalamu alaikum! I have a question about “${cur.title}”${o.label ? ` (${o.label})` : ""}, ${money(o.price)}.`);
    $("pd-opts").querySelectorAll("button").forEach((b, i) => { b.setAttribute("aria-checked", i === opt); b.tabIndex = i === opt ? 0 : -1; });
  };
  const openProduct = id => {
    cur = byId[id]; opt = 0; if (!cur) return;
    gal = cur.gallery && cur.gallery.length ? cur.gallery : [cur.cover];
    $("pd-thumbs").innerHTML = gal.length < 2 ? "" : gal.map((src, i) => `<li><button type="button" data-g="${i}" aria-label="Photo ${i + 1} of ${gal.length}"><img src="${src}" alt="" loading="lazy"></button></li>`).join("");
    showPhoto(0);
    $("pd").classList.toggle("pd--bundle", cur.cat === "bundles");
    $("pd-cat").textContent = catLabel(cur.cat) + (cur.isNew ? " · New" : "");
    $("pd-title").innerHTML = rich(cur.title);
    $("pd-desc").innerHTML = rich(cur.desc);
    $("pd-specs").textContent = cur.specs || "";
    $("pd-page").href = `/books/${cur.id}/`;
    $("pd-explore").hidden = !cur.explore;
    $("pd-explore").href = typeof cur.explore === "string" ? cur.explore : "/shop/our-prophets-our-heroes/";
    const op = $("pd-opts");
    op.hidden = cur.options.length < 2;
    op.innerHTML = cur.options.length < 2 ? "" : cur.options.map((o, k) => `<button type="button" role="radio" data-k="${k}">${esc(o.label)} <span>${money(o.price)}</span></button>`).join("");
    const inc = $("pd-inc");
    inc.hidden = !cur.includes;
    $("pd-inc-list").innerHTML = (cur.includes || []).map(b => `<li><img src="${b.cover}" alt="" loading="lazy"><span>${rich(b.title)}</span></li>`).join("");
    paint();
    pd.showModal();
    pd.scrollTop = 0;
  };
  /* ---------- Photo gallery + full-screen viewer ---------- */
  let gal = [], gi = 0;
  const showPhoto = (i, dir = 0) => {
    const prevSrc = gal[gi];
    gi = (i + gal.length) % gal.length;
    const img = $("pd-img");
    // 3D page turn: the old photo turns away like a page, revealing the new one
    if (dir && !reduce && pd.open && prevSrc && prevSrc !== gal[gi]) {
      const page = document.createElement("img");
      page.src = prevSrc; page.alt = ""; page.className = "gal__page " + (dir > 0 ? "is-fwd" : "is-back");
      img.parentNode.appendChild(page);
      page.addEventListener("animationend", () => page.remove());
      setTimeout(() => page.remove(), 1200);
    }
    img.classList.remove("is-in"); img.src = gal[gi];
    img.alt = `${cur.title}, photo ${gi + 1} of ${gal.length}`;
    requestAnimationFrame(() => img.classList.add("is-in"));
    const many = gal.length > 1;
    $("pd-prev").hidden = $("pd-next").hidden = !many;
    $("pd-count").textContent = many ? `${gi + 1} / ${gal.length}` : "";
    $("pd-thumbs").querySelectorAll("button").forEach((b, k) => b.setAttribute("aria-current", k === gi));
    const act = $("pd-thumbs").querySelector(`[data-g="${gi}"]`); if (act) act.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (lb.open) paintLb();
    [gal[gi + 1], gal[gi - 1]].forEach(src => { if (src) { const p = new Image(); p.src = src; } }); // preload neighbours
  };
  $("pd-prev").addEventListener("click", () => showPhoto(gi - 1, -1));
  $("pd-next").addEventListener("click", () => showPhoto(gi + 1, 1));
  $("pd-thumbs").addEventListener("click", e => { const b = e.target.closest("[data-g]"); if (b) showPhoto(+b.dataset.g, +b.dataset.g > gi ? 1 : -1); });
  pd.addEventListener("keydown", e => {
    if (lb.open || e.target.closest("#pd-opts")) return;
    if (e.key === "ArrowRight") { showPhoto(gi + 1, 1); e.preventDefault(); }
    if (e.key === "ArrowLeft") { showPhoto(gi - 1, -1); e.preventDefault(); }
  });
  // swipe on touch screens
  let sx = null;
  $("pd-zoom").addEventListener("touchstart", e => { sx = e.touches[0].clientX; }, { passive: true });
  $("pd-zoom").addEventListener("touchend", e => { if (sx === null) return; const dx = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 40) { swiped = true; showPhoto(gi + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1); } }, { passive: true });
  let swiped = false;
  const lb = $("lb");
  const paintLb = () => { $("lb-img").src = gal[gi]; $("lb-img").alt = $("pd-img").alt; $("lb-count").textContent = gal.length > 1 ? `${gi + 1} / ${gal.length}` : ""; $("lb-prev").hidden = $("lb-next").hidden = gal.length < 2; };
  $("pd-zoom").addEventListener("click", () => { if (swiped) { swiped = false; return; } paintLb(); lb.showModal(); });
  $("lb-x").addEventListener("click", () => lb.close());
  $("lb-prev").addEventListener("click", () => showPhoto(gi - 1));
  $("lb-next").addEventListener("click", () => showPhoto(gi + 1));
  lb.addEventListener("click", e => { if (e.target === lb) lb.close(); });
  lb.addEventListener("keydown", e => {
    if (e.key === "ArrowRight") { showPhoto(gi + 1); e.preventDefault(); }
    if (e.key === "ArrowLeft") { showPhoto(gi - 1); e.preventDefault(); }
  });

  $("pd-opts").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { opt = +b.dataset.k; paint(); } });
  $("pd-opts").addEventListener("keydown", e => {
    if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key)) return;
    const n = cur.options.length; opt = (opt + (["ArrowRight", "ArrowDown"].includes(e.key) ? 1 : -1) + n) % n; paint();
    $("pd-opts").querySelectorAll("button")[opt].focus(); e.preventDefault();
  });
  $("pd-add").addEventListener("click", () => { add(skuOf(cur, opt)); pd.close(); });
  pd.addEventListener("click", e => { if (e.target === pd) pd.close(); });

  document.addEventListener("click", e => {
    const o = e.target.closest("[data-open]");
    if (o) {
      if (o.tagName === "A" && (e.metaKey || e.ctrlKey || e.shiftKey || e.button)) return; // let new-tab clicks open the product page
      e.preventDefault(); openProduct(o.dataset.open); return;
    }
    const a = e.target.closest("[data-add]"); if (a && !a.disabled) { add(a.dataset.add); }
  });

  /* ---------- Basket dialog ---------- */
  const bagDlg = $("bag");
  const renderBag = () => {
    const n = count();
    $("bagCount").textContent = n; $("bagCount").hidden = n === 0;
    $("bagEmpty").hidden = n > 0; $("bagFoot").hidden = n === 0;
    $("bagList").innerHTML = bag.map((l, i) => {
      const { it, o } = parse(l.sku);
      const max = maxQty(l.sku);
      return `<li>
        <img src="${it.cover}" alt="">
        <div class="bag__info"><p class="bag__name">${rich(it.title)}${o.label ? ` <small>${esc(o.label)}</small>` : ""}</p>
          <div class="qty" role="group" aria-label="Quantity">
            <button type="button" data-q="${i}" data-d="-1" aria-label="One fewer">−</button><span aria-live="polite">${l.qty}</span><button type="button" data-q="${i}" data-d="1" aria-label="One more"${l.qty >= max ? " disabled" : ""}>+</button>
          </div>${Number.isFinite(max) && l.qty >= max ? `<small class="bag__max">${max <= 0 ? "Sold out, please remove" : `Only ${max} in stock`}</small>` : ""}</div>
        <div class="bag__right"><b>${money(o.price * l.qty)}</b><button type="button" class="bag__rm" data-rm="${i}">Remove</button></div>
      </li>`;
    }).join("");
    paintCoupon();
    $("bagSubtotal").textContent = money(net());
    // Free delivery in Espoo, Helsinki & Vantaa from €40 (counted after the coupon)
    const left = FREE_OVER - net(), done = left <= 0.0001;
    $("bagFree").classList.toggle("is-done", done);
    $("bagFreeText").innerHTML = done ? "<b>Free delivery unlocked</b> in Espoo, Helsinki &amp; Vantaa"
      : `Add <b>${money(left)}</b> more for <b>free delivery</b> in Espoo, Helsinki &amp; Vantaa`;
    $("bagFreeBar").style.width = Math.min(100, net() / FREE_OVER * 100) + "%";
    paintPay();
    $("bagWa").href = WA("Assalamu alaikum! I’d like to order:\n" + bag.map(l => `• ${l.qty} × ${nameOf(l.sku)} (${money(parse(l.sku).o.price * l.qty)})`).join("\n") + (coupon && coupon.discount ? `\nCoupon ${coupon.code}: −${money(coupon.discount / 100)}` : "") + `\nSubtotal: ${money(net())}`);
    $("bagMsg").textContent = "";
  };
  $("bagList").addEventListener("click", e => {
    const q = e.target.closest("[data-q]"), r = e.target.closest("[data-rm]");
    if (q) { const l = bag[+q.dataset.q]; l.qty = Math.max(1, Math.min(maxQty(l.sku), l.qty + +q.dataset.d)); }
    if (r) bag.splice(+r.dataset.rm, 1);
    if (q || r) { save(); renderBag(); }
  });
  $("bagBtn").addEventListener("click", () => { renderBag(); bagDlg.showModal(); });
  bagDlg.addEventListener("click", e => { if (e.target === bagDlg || e.target.closest("[data-close-bag]")) bagDlg.close(); });

  /* ---------- Coupon code ---------- */
  // { code, discount (cents), label, sig }: sig = the basket it was checked for; checked again when the basket changes
  let coupon = null;
  const COUPON_KEY = "almomin-coupon";
  const sig = () => bag.map(l => l.sku + "*" + l.qty).join(",");
  const net = () => Math.max(0, subtotal() - (coupon && coupon.sig === sig() ? coupon.discount / 100 : 0));
  const COUPON_ERR = {
    coupon_invalid: "This code isn’t valid. Please check the spelling.", coupon_expired: "Sorry, this code has expired.",
    coupon_used_up: "Sorry, this code has already been used up.", coupon_unavailable: "Coupons can’t be checked right now. Please try again in a moment."
  };
  const couponErr = e => { const m = /^coupon_min:(.*)$/.exec(e); return m ? `This code works on orders from ${money(+m[1])} (before delivery).` : COUPON_ERR[e]; };
  async function checkCode(code, quiet) {
    const s = sig();
    try {
      const r = await fetch("/api/coupon", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, items: bag.map(l => ({ sku: l.sku, qty: l.qty })) }) });
      const d = await r.json().catch(() => ({}));
      if (s !== sig()) return;                                   // basket changed meanwhile: a newer check follows
      if (r.ok && d.ok) { coupon = { code: d.code, discount: d.discount, label: d.label, sig: s }; sessionStorage.setItem(COUPON_KEY, d.code); $("couponMsg").textContent = ""; }
      else {
        coupon = null; if (!quiet || d.error !== "coupon_unavailable") sessionStorage.removeItem(COUPON_KEY);
        $("couponMsg").textContent = couponErr(d.error) || "This code can’t be used.";
        $("couponForm").hidden = false; $("couponCode").value = code;
      }
    } catch { if (!quiet) $("couponMsg").textContent = COUPON_ERR.coupon_unavailable; }
    renderBag();
  }
  function paintCoupon() {
    const on = !!(coupon && coupon.sig === sig()), saved = sessionStorage.getItem(COUPON_KEY);
    if (!bag.length) { coupon = null; $("coupon").hidden = true; } else $("coupon").hidden = false;
    // basket changed since the last check: check the code again
    if (bag.length && saved && !(coupon && coupon.sig === sig()) && !paintCoupon.busy) { paintCoupon.busy = true; checkCode(saved, true).finally(() => paintCoupon.busy = false); }
    $("couponOn").hidden = !on;
    $("couponOpen").hidden = on || !$("couponForm").hidden;
    if (on) { $("couponName").textContent = coupon.code; $("couponLabel").textContent = "(" + coupon.label + ")"; $("couponOff").textContent = "−" + money(coupon.discount / 100); $("couponForm").hidden = true; }
    $("bagSumLabel").textContent = on ? "Subtotal after coupon" : "Subtotal";
  }
  $("couponOpen").onclick = () => { $("couponForm").hidden = false; $("couponOpen").hidden = true; $("couponOpen").setAttribute("aria-expanded", "true"); $("couponCode").focus(); };
  $("couponForm").onsubmit = async e => {
    e.preventDefault();
    const code = $("couponCode").value.trim().toUpperCase().replace(/\s+/g, "");
    if (!code) { $("couponMsg").textContent = "Please type your coupon code."; return; }
    $("couponApply").disabled = true; $("couponMsg").textContent = "Checking…";
    await checkCode(code, false);
    $("couponApply").disabled = false;
  };
  $("couponRm").onclick = () => { coupon = null; sessionStorage.removeItem(COUPON_KEY); $("couponMsg").textContent = ""; $("couponCode").value = ""; renderBag(); };
  const couponFor = () => coupon && coupon.sig === sig() ? coupon.code : "";
  // A coupon error from checkout: drop the coupon and say why
  function couponFailed(e, msg) {
    const t = couponErr(e); if (!t) return false;
    coupon = null; sessionStorage.removeItem(COUPON_KEY); renderBag();
    msg.textContent = t + " The coupon has been removed, please check your new total."; msg.classList.add("is-err"); return true;
  }

  /* ---------- Pay online or cash on delivery ---------- */
  const FREE_OVER = 40;
  const codForm = $("codForm");
  const payMode = () => ($("payOpt").querySelector("input:checked") || {}).value || "online";
  const delivery = () => (codForm.querySelector("[name=delivery]:checked") || {}).value || "home";
  function paintPay() {
    const cod = payMode() === "cod", homeOk = net() >= FREE_OVER - 0.0001;
    codForm.hidden = !cod;
    const home = codForm.querySelector("[name=delivery][value=home]");
    home.disabled = !homeOk;
    if (!homeOk && home.checked) codForm.querySelector("[name=delivery][value=pickup]").checked = true;
    $("codHomeNote").textContent = homeOk ? "Espoo, Helsinki & Vantaa · free for your order" : `Espoo, Helsinki & Vantaa · from €${FREE_OVER} (add ${money(FREE_OVER - net())} more)`;
    $("codAddr").hidden = delivery() !== "home";
    $("bagCheckout").textContent = cod ? "Place order · pay cash on delivery" : "Checkout securely";
    $("bagPay").textContent = cod ? `You pay ${money(net())} in cash when you get your books` : "Card · MobilePay · Apple Pay · Google Pay";
    $("bagShip").hidden = cod;
  }
  $("payOpt").addEventListener("change", () => { paintPay(); $("bagMsg").textContent = ""; if (payMode() === "cod") codForm.querySelector("input:not([type=radio])").focus(); });
  codForm.addEventListener("change", paintPay);
  codForm.addEventListener("submit", e => { e.preventDefault(); $("bagCheckout").click(); });
  const COD_ERR = {
    name: "Please write your full name.", email: "Please check your email address.", phone: "Please write a phone number we can reach you on.",
    address: "Please write your street address.", postal: "Please write a 5-digit postcode.", area: "Home delivery is for Espoo, Helsinki and Vantaa.",
    min_total: `Free home delivery starts from €${FREE_OVER}. Add a little more, or choose pickup in Espoo.`
  };
  async function placeCod(btn, msg) {
    const f = Object.fromEntries(new FormData(codForm));
    f.delivery = delivery();
    const local = !f.name || f.name.trim().length < 2 ? "name" : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email || "") ? "email"
      : (f.phone || "").replace(/\D/g, "").length < 7 ? "phone"
      : f.delivery === "home" && !(f.line1 || "").trim() ? "address" : f.delivery === "home" && !/^\d{5}$/.test((f.postal || "").trim()) ? "postal" : "";
    if (local) { msg.textContent = COD_ERR[local]; msg.classList.add("is-err"); const el = codForm.querySelector(`[name=${local === "address" ? "line1" : local}]`); if (el) el.focus(); return; }
    btn.disabled = true; btn.textContent = "Placing your order…";
    try {
      const r = await fetch("/api/order-cod", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...f, coupon: couponFor(), items: bag.map(l => ({ sku: l.sku, qty: l.qty })) }) });
      const data = await r.json().catch(() => ({}));
      if (r.ok && data.ok) {
        bag = []; save(); sessionStorage.removeItem(COUPON_KEY);
        location.href = "/thanks?cod=" + encodeURIComponent(data.id || "") + (f.delivery === "pickup" ? "&pickup=1" : ""); return;
      }
      if (data.detail) console.warn("Order not placed:", data.detail);
      throw new Error(data.error || "unavailable");
    } catch (err) {
      if (couponFailed(err.message, msg)) { btn.disabled = false; paintPay(); return; }
      const m = /^(sold_out|not_enough):(.*)$/.exec(err.message);
      msg.textContent = m ? `Sorry, “${m[2]}” ${m[1] === "sold_out" ? "has just sold out" : "doesn’t have that many in stock"}. Please change your basket and try again.`
        : COD_ERR[err.message] || `Sorry, we couldn’t place the order right now (${String(err.message).slice(0, 60)}). Please send it on WhatsApp instead.`;
      msg.classList.add("is-err");
    }
    btn.disabled = false; paintPay();
  }

  /* ---------- Checkout ---------- */
  $("bagCheckout").addEventListener("click", async () => {
    const btn = $("bagCheckout"), msg = $("bagMsg");
    msg.classList.remove("is-err");
    if (payMode() === "cod") { msg.textContent = ""; return placeCod(btn, msg); }
    btn.disabled = true; btn.textContent = "Opening secure checkout…"; msg.textContent = "";
    try {
      const r = await fetch("/api/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ coupon: couponFor(), items: bag.map(l => ({ sku: l.sku, qty: l.qty })) })
      });
      const data = await r.json().catch(() => ({}));
      if (r.ok && data.url) { location.href = data.url; return; }
      throw new Error(data.error || "unavailable");
    } catch (err) {
      if (couponFailed(err.message, msg)) { btn.disabled = false; btn.textContent = "Checkout securely"; return; }
      const m = /^(sold_out|not_enough):(.*)$/.exec(err.message);
      msg.textContent = m ? `Sorry, “${m[2]}” ${m[1] === "sold_out" ? "has just sold out" : "doesn’t have that many in stock"}. Please change your basket and try again.`
        : "Online payment isn’t available right now. You can send this order on WhatsApp instead and pay by MobilePay or card.";
      msg.classList.add("is-err");
    }
    btn.disabled = false; btn.textContent = "Checkout securely";
  });

  /* ---------- Toast ---------- */
  const t = document.createElement("div");
  t.className = "toast"; t.setAttribute("role", "status");
  document.body.appendChild(t);
  let tt;
  const toast = (name, head = "Added:") => {
    t.innerHTML = `<span><b>${esc(head)}</b> ${rich(name)}</span><button type="button" class="toast__btn">View basket</button>`;
    t.classList.add("is-on"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("is-on"), 3800);
    t.querySelector("button").onclick = () => { t.classList.remove("is-on"); renderBag(); bagDlg.showModal(); };
    $("bagBtn").classList.remove("is-bump"); void $("bagBtn").offsetWidth; $("bagBtn").classList.add("is-bump");
  };

  renderBag();
  if (location.hash === "#bag") { bagDlg.showModal(); history.replaceState(null, "", location.pathname + location.search); }
  window.AlmominShop = { open: openProduct, add };
})();
