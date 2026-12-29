"use strict";
const D = window.DATA;
const app = document.getElementById("app");
const PAGE = 25;
const TOP_NAMES = 3;   // koliko imena se ispisuje uz nalog pre "… +N"

// ---------- pomocne
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const rsd = v => v.toLocaleString("sr-Latn-RS") + " RSD";
const date = s => s ? s.slice(0, 10).split("-").reverse().join(".") + "." : "–";
const span = (a, b) => a === b ? date(a) : `${date(a)} – ${date(b)}`;
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);
const byId = (list, key = "id") => new Map(list.map(x => [x[key], x]));
// pretraga bez obzira na velika slova i kvacice; imena se u podacima NE menjaju
const plain = s => s.toLowerCase().replace(/đ/g, "dj").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const compare = (a, b) => typeof a === "number" && typeof b === "number" ? a - b
  : String(a ?? "").localeCompare(String(b ?? ""), "sr-Latn");
const options = (list, all) => `<option value="">${all}</option>` +
  list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("");
const badge = (cls, text) => `<span class="badge ${cls}">${esc(text)}</span>`;
const kindBadge = kind => kind === "pass" ? badge("pass", "Pretplatna") : badge("single", "Pojedinačna");
const nameLink = p => `<a href="${esc("#/profil/" + encodeURIComponent(p.id))}">${esc(p.name || "Bez imena")}</a>`;

let stations, discounts, trains, routes, relations, products, tiers, categories, profiles, sameName;
function prepare() {
  stations = byId(D.stations); routes = byId(D.routes); trains = byId(D.trains);
  relations = byId(D.relations); discounts = byId(D.discounts, "code"); profiles = byId(D.profiles);
  products = byId(D.pass_products, "code"); tiers = byId(D.pass_tiers); categories = byId(D.pass_categories);
  sameName = new Map();
  D.stations.forEach(s => sameName.set(s.name, (sameName.get(s.name) || 0) + 1));

  const accounts = byId(D.accounts, "account_id");
  for (const x of [...D.profiles, ...D.accounts]) Object.assign(x, { single: 0, pass: 0, unpaid: 0 });
  for (const o of D.orders) {
    const people = [...new Set(o.passengers.map(p => p.profile_id))].map(id => profiles.get(id));
    for (const x of [...people, accounts.get(people[0]?.account_id)].filter(Boolean)) {
      x[o.kind]++;
      if (o.status !== 1) x.unpaid++;
    }
  }
  for (const x of [...D.stations, ...D.discounts]) x.tickets = 0;
  for (const o of D.orders) {
    for (const id of new Set([o.from_station, o.to_station])) stations.get(id).tickets++;
    for (const code of new Set(o.passengers.map(p => p.discount_code))) if (code != null) discounts.get(code).tickets++;
  }
  // najpre oni sa najvise karata
  for (const a of D.accounts) a.people = [];
  for (const p of D.profiles) accounts.get(p.account_id).people.push(p);
  for (const a of D.accounts) a.people.sort((x, y) => y.orders - x.orders || compare(x.name, y.name));
}
// dve stanice se zovu isto ("Raca"), pa se tada dodaje sifra
function station(id) {
  const s = stations.get(id);
  return !s ? `Stanica ${id}` : sameName.get(s.name) > 1 ? `${s.name} (${id})` : s.name;
}

// ---------- tabela: klik na zaglavlje sortira, strane po PAGE redova
// cols: { key, label, value(red) za sortiranje, html(red), num, desc, cls }; kolona bez value se ne sortira
function makeTable(box, cols, { sort, desc = false, detail, empty, rowClass = () => "" }) {
  let rows = [], shown = [], page = 1;
  function draw() {
    const col = cols.find(c => c.key === sort);
    const sorted = [...rows].sort((a, b) => (desc ? -1 : 1) * compare(col.value(a), col.value(b)));
    const pages = Math.max(1, Math.ceil(sorted.length / PAGE));
    page = Math.min(page, pages);
    const cls = c => `class="${c.num ? "num" : ""} ${c.cls || ""}"`;
    box.innerHTML = !rows.length ? `<p>${empty}</p>` : `<div class="wrap" tabindex="0" role="region" aria-label="Tabela"><table class="grid"><thead><tr>` +
      cols.map(c => c.value
        ? `<th ${cls(c)} aria-sort="${c.key !== sort ? "none" : desc ? "descending" : "ascending"}"><button type="button" data-sort="${c.key}">${c.label}</button></th>`
        : `<th ${cls(c)}><span>${c.label}</span></th>`).join("") + "</tr></thead><tbody>" +
      (shown = sorted.slice((page - 1) * PAGE, page * PAGE)).map((r, i) =>
        `<tr class="${rowClass(r)}">${cols.map(c => `<td ${cls(c)}>${c.html(r)}</td>`).join("")}</tr>` +
        (detail ? `<tr class="detail" data-row="${i}" hidden><td colspan="${cols.length}"></td></tr>` : "")).join("") +
      "</tbody></table></div>" + (pages > 1 ? `<div class="pager"><button type="button" class="btn" data-step="-1" ${page === 1 ? "disabled" : ""}>Prethodna</button>
        <span>${page} / ${pages}</span><button type="button" class="btn" data-step="1" ${page === pages ? "disabled" : ""}>Sledeća</button></div>` : "");
  }
  box.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.sort) {
      const left = box.querySelector(".wrap").scrollLeft;
      if (sort === b.dataset.sort) desc = !desc;
      else { sort = b.dataset.sort; desc = !!cols.find(c => c.key === sort).desc; }
      page = 1;
      draw();
      box.querySelector(".wrap").scrollLeft = left;
      box.querySelector(`[data-sort="${sort}"]`).focus({ preventScroll: true });
    } else if (b.dataset.step) {
      page += Number(b.dataset.step);
      draw();
      box.scrollIntoView();
    } else if (b.dataset.detail !== undefined) {
      const row = b.closest("tr").nextElementSibling;
      if (!row.cells[0].innerHTML) row.cells[0].innerHTML = detail(shown[row.dataset.row]);   // tek kad zatreba, zbog mape
      row.hidden = !row.hidden;
      b.setAttribute("aria-expanded", String(!row.hidden));
      b.textContent = row.hidden ? b.dataset.detail : "Sakrij";
    }
  });
  return list => { rows = list; page = 1; draw(); };
}

// ---------- tabovi: dugmad role=tab, svako pokazuje na svoj panel preko aria-controls
function makeTabs(onOpen) {
  const tabs = [...app.querySelectorAll("[role=tab]")];
  const open = name => {
    for (const b of tabs) {
      const id = b.getAttribute("aria-controls"), on = id === name;
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
      app.querySelector("#" + id).hidden = !on;
    }
    onOpen(name);
  };
  tabs.forEach((b, i) => {
    b.addEventListener("click", () => open(b.getAttribute("aria-controls")));
    b.addEventListener("keydown", e => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!step) return;
      const next = tabs[(i + step + tabs.length) % tabs.length];
      open(next.getAttribute("aria-controls"));
      next.focus();
    });
  });
  return open;
}

const readForm = form => Object.fromEntries(new FormData(form));
function onFilter(form, update) {
  form.addEventListener("input", update);
  form.addEventListener("submit", e => e.preventDefault());
}

// ---------- putnici
const COUNT_COLS = [
  { key: "single", label: "Pojedinačne", num: true, desc: true, value: r => r.single, html: r => r.single },
  { key: "pass", label: "Pretplatne", num: true, desc: true, value: r => r.pass, html: r => r.pass },
];

function showProfiles(account) {
  app.innerHTML = `<h1>Putnici</h1><div id="notice" aria-live="polite"></div>
    <form class="filters">
      <label>Ime<input type="search" name="q" autocomplete="off"></label>
      <label>User ID<select name="account">${options(D.accounts.map(a => [a.account_id, `${a.account_id} – ${a.people[0]?.name ?? ""}`]), "Svi")}</select></label>
      <label>Tip<select name="kind">${options([["person", "Osoba"], ["dog", "Pas"]], "Svi")}</select></label>
    </form><p class="muted" id="count" aria-live="polite"></p><div id="list"></div>`;
  const form = app.querySelector("form");
  if (account) form.elements.account.value = account;
  showNotice(app.querySelector("#notice"), Number(account));
  const show = makeTable(app.querySelector("#list"), [
    { key: "name", label: "Ime", value: r => r.name, html: r => nameLink(r) + (r.kind === "dog" ? " " + badge("warn", "Pas") : "") },
    { key: "account", label: "User ID", value: r => r.account_id, html: r => r.account_id },
    { key: "orders", label: "Ukupno karata", num: true, desc: true, value: r => r.orders, html: r => `<strong>${r.orders}</strong>` },
    ...COUNT_COLS,
    { key: "spent", label: "Plaćeno", num: true, desc: true, value: r => r.total_spent, html: r => rsd(r.total_spent) },
    { key: "last", label: "Poslednje putovanje", cls: "nowrap", desc: true, value: r => r.last_date, html: r => date(r.last_date) },
  ], { sort: "orders", desc: true, empty: "Nema putnika za ove filtere." });
  const draw = () => {
    const f = readForm(form), q = plain(f.q.trim());
    const rows = D.profiles.filter(p => plain(p.name || "").includes(q) &&
      (!f.account || String(p.account_id) === f.account) && (!f.kind || p.kind === f.kind));
    app.querySelector("#count").textContent = `Pronađeno putnika: ${rows.length}`;
    show(rows);
  };
  onFilter(form, draw);
  draw();
}

// ---------- nalozi
function peopleHtml(a) {
  const rest = a.people.length - TOP_NAMES;
  return a.people.slice(0, TOP_NAMES).map(nameLink).join(", ") +
    (rest > 0 ? ` … <a href="#/nalog/${a.account_id}">+${rest} ${rest === 1 ? "putnik" : "putnika"}</a>` : "");
}

function showAccounts() {
  app.innerHTML = `<h1>Nalozi</h1><p class="muted">Prvo su navedeni putnici sa najviše karata.</p><div id="list"></div>`;
  makeTable(app.querySelector("#list"), [
    { key: "id", label: "User ID", value: a => a.account_id, html: a => `<a href="#/nalog/${a.account_id}"><strong>${a.account_id}</strong></a>` },
    { key: "people", label: "Putnici", value: a => a.people[0]?.name, html: peopleHtml },
    { key: "loaded", label: "Učitano karata", num: true, desc: true, value: a => a.loaded_orders,
      html: a => `${a.loaded_orders} od ${a.total_orders}${a.loaded_orders < a.total_orders ? "<br>" + badge("warn", "Nepotpuno") : ""}` },
    ...COUNT_COLS,
    { key: "paid", label: "Plaćeno", num: true, desc: true, value: a => a.paid_total, html: a => rsd(a.paid_total) },
  ], { sort: "loaded", desc: true, empty: "Nema naloga." })(D.accounts);
}

// ---------- detalji jedne karte
function cutStops(route, from, to) {
  const a = route.stops.findIndex(s => s.station === from), b = route.stops.findIndex(s => s.station === to);
  return a < 0 || b < a ? [] : route.stops.slice(a, b + 1);
}
function legStops(o, leg) {
  const route = routes.get(leg.route_id);
  return !route ? [] : leg.leg_no === 2 ? cutStops(route, o.to_station, o.from_station) : cutStops(route, o.from_station, o.to_station);
}
// Stanice redom za mapu. Pretplatna nema voz, pa se uzima najduza poznata trasa izmedju te dve stanice (u bilo kom smeru).
function relationPath(o) {
  const own = o.legs.length ? legStops(o, o.legs[0]) : [];
  if (own.length) return { ids: own.map(s => s.station), source: "own" };
  let best = [];
  for (const r of D.routes) {
    for (const back of [false, true]) {
      const ids = (back ? cutStops(r, o.to_station, o.from_station) : cutStops(r, o.from_station, o.to_station)).map(s => s.station);
      if (ids.length > best.length) best = back ? ids.reverse() : ids;
    }
  }
  return best.length ? { ids: best, source: "known" } : { ids: [o.from_station, o.to_station], source: "none" };
}

function stopsHtml(o, leg) {
  const stops = legStops(o, leg);
  if (!stops.length) return "";
  return `<table class="stops"><tr><th>Stanica${o.legs.length > 1 ? (leg.leg_no === 2 ? " (povratak)" : " (odlazak)") : ""}</th><th>Dolazak</th><th>Polazak</th></tr>` +
    stops.map((s, i) => `<tr><td>${esc(station(s.station))}</td><td>${i ? esc(s.arr) : ""}</td>
      <td>${i < stops.length - 1 ? esc(s.dep) : ""}</td></tr>`).join("") + "</table>";
}

const relationText = r => `${station(r.from_station)} – ${station(r.to_station)}`;
function tariffDiffers(o) {
  const r = relations.get(o.relation_id);
  return !!r && (r.from_station !== o.from_station || r.to_station !== o.to_station);
}

function ticketDetail(t) {
  const o = t.order, p = o.pass, r = relations.get(o.relation_id);
  const facts = [
    ["Broj karte", o.order_id], ["Kupljeno", `${date(o.purchased_at)} ${o.purchased_at.slice(11, 16)}`],
    ["Važi", span(o.valid_from, o.valid_to)], ["Razred", o.class],
    ["Povlastica", t.codes.map(c => discounts.get(c)?.name || c).join(", ") || "–"],
    ["Tarifna relacija", r ? relationText(r) + (o.relation_km == null ? "" : `, ${o.relation_km} km`) : "–"],
  ];
  if (p) facts.push(["Vrsta pretplatne", [categories.get(p.category_id)?.name, products.get(p.product_code)?.name].filter(Boolean).join(", ")],
    ["Vozovi", tiers.get(p.tier_id)?.trains]);
  o.legs.filter(l => l.note).forEach(l => facts.push(["Napomena", l.note]));
  const birth = [...new Set(t.mine.map(x => x.birth_date).filter(Boolean))];
  if (birth.length) facts.push(["Datum rođenja na karti", birth.map(date).join(", ")]);
  const others = [...new Set(o.passengers.map(x => x.profile_id))].filter(id => id !== t.profile).map(id => profiles.get(id));
  return `<div class="detail-grid"><div><dl>${facts.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}
    ${others.length ? `<dt>Ostali putnici</dt><dd>${others.map(nameLink).join(", ")}</dd>` : ""}
    ${o.passengers.length > 1 ? `<dt>Cela karta</dt><dd>${rsd(o.total)}</dd>` : ""}</dl>
    ${o.legs.map(l => stopsHtml(o, l)).join("")}</div>${relationMap(o)}</div>`;
}

const trainText = o => o.legs.map(l => [trains.get(l.train_id)?.type, l.train_number].filter(Boolean).join(" ")).join(" / ");
const timeText = o => o.legs.map(l => `${l.departure || "?"}–${l.arrival || "?"}`).join(" / ");
function marks(o) {
  return (o.status === 1 ? "" : badge("bad", "Nije plaćeno")) +
    (tariffDiffers(o) ? badge("warn", "Druga tarifna relacija") : "") +
    (o.kind === "single" && o.is_return ? badge("warn", "Povratna") : "") +
    (o.passengers.length > 1 ? badge("warn", `Putnika: ${o.passengers.length}`) : "");
}

const TICKET_COLS = [
  { key: "date", label: "Datum", cls: "nowrap", desc: true, value: t => t.order.valid_from + t.order.purchased_at,
    html: t => t.order.kind === "pass" ? `${date(t.order.valid_from)}<br><span class="muted">do ${date(t.order.valid_to)}</span>` : date(t.order.valid_from) },
  { key: "from", label: "Od", value: t => station(t.order.from_station), html: t => esc(station(t.order.from_station)) },
  { key: "to", label: "Do", value: t => station(t.order.to_station), html: t => esc(station(t.order.to_station)) },
  { key: "kind", label: "Vrsta", value: t => t.order.kind, html: t => kindBadge(t.order.kind) },
  { key: "train", label: "Voz", cls: "nowrap", value: t => trainText(t.order), html: t => esc(trainText(t.order) || "–") },
  { key: "time", label: "Vreme", cls: "nowrap", value: t => timeText(t.order), html: t => esc(timeText(t.order) || "–") },
  { key: "price", label: "Cena", num: true, desc: true, value: t => t.price, html: t => rsd(t.price) },
  { key: "marks", label: "Oznake", html: t => marks(t.order) },
  { key: "more", label: "", html: () => `<button type="button" class="btn" data-detail="Detalji" aria-expanded="false">Detalji</button>` },
];

const RELATION_COLS = [
  { key: "from", label: "Od", value: g => station(g.from), html: g => esc(station(g.from)) },
  { key: "to", label: "Do", value: g => station(g.to), html: g => esc(station(g.to)) },
  { key: "kind", label: "Vrsta", value: g => g.kind, html: g => kindBadge(g.kind) },
  { key: "count", label: "Karata", num: true, desc: true, value: g => g.count, html: g => `<strong>${g.count}</strong>` },
  { key: "first", label: "Prvi datum", cls: "nowrap", desc: true, value: g => g.first, html: g => date(g.first) },
  { key: "last", label: "Poslednji datum", cls: "nowrap", desc: true, value: g => g.last, html: g => date(g.last) },
  { key: "total", label: "Plaćeno", num: true, desc: true, value: g => g.total, html: g => rsd(g.total) },
  { key: "more", label: "", cls: "nowrap", html: g => `<button type="button" class="btn" data-detail="Mapa" aria-expanded="false">Mapa</button>
    <button type="button" class="btn" data-from="${g.from}" data-to="${g.to}" data-kind="${g.kind}">Prikaži karte</button>` },
];

function groupRelations(tickets) {
  const groups = new Map();
  for (const { order: o, price } of tickets) {
    if (o.status !== 1) continue;
    const key = `${o.from_station}-${o.to_station}-${o.kind}`;
    const g = groups.get(key) || { from: o.from_station, to: o.to_station, kind: o.kind, order: o, count: 0, total: 0, first: o.valid_from, last: o.valid_to };
    g.count++;
    g.total += price;
    if (o.valid_from < g.first) g.first = o.valid_from;
    if (o.valid_to > g.last) g.last = o.valid_to;
    groups.set(key, g);
  }
  return [...groups.values()];
}

function relationDetail(g) {
  const { ids } = relationPath(g.order);
  return `<div class="detail-grid"><div><strong>${esc(station(g.from))} – ${esc(station(g.to))}</strong>
    ${ids.length > 2 ? `<p>Usputne stanice (${ids.length - 2}): ${esc(ids.slice(1, -1).map(station).join(", "))}</p>` : ""}</div>${relationMap(g.order)}</div>`;
}

// ---------- detalji putnika
function showProfile(id) {
  const p = profiles.get(id);
  if (!p) { app.innerHTML = `<p>Putnik nije pronađen. <a href="#/">Nazad na listu</a></p>`; return; }
  const tickets = D.orders.map(order => {
    const mine = order.passengers.filter(x => x.profile_id === id);
    return mine.length && {
      order, mine, profile: id, price: sum(mine, x => sum(x.prices, c => c.total)),
      codes: [...new Set(mine.map(x => x.discount_code).filter(c => c != null))],
    };
  }).filter(Boolean);
  const places = key => [...new Set(tickets.map(t => t.order[key]))].map(s => [s, station(s)]).sort((a, b) => compare(a[1], b[1]));
  const codes = [...new Set(tickets.flatMap(t => t.codes))].map(c => [c, discounts.get(c)?.name || c]);
  const stat = (label, value, cls = "") => `<div class="${cls}"><dt>${label}</dt><dd>${value}</dd></div>`;
  const kindOption = (value, label, n) => `<label><input type="radio" name="kind" value="${value}" ${value ? "" : "checked"}><span>${label} (${n})</span></label>`;

  app.innerHTML = `<h1>${esc(p.name || "Bez imena")} ${p.kind === "dog" ? badge("warn", "Pas") : ""}</h1>
    <div class="muted">User ID <a href="#/nalog/${p.account_id}">${p.account_id}</a>
      ${p.legitimacija ? ` · Legitimacija ${esc(p.legitimacija)}` : ""}
      ${p.birth_dates.length ? ` · Datum rođenja: ${p.birth_dates.map(date).join(", ")}` : ""}
      ${p.birth_dates.length > 1 ? badge("warn", "Više datuma rođenja") : ""}</div>
    <dl class="stats">${stat("Ukupno karata", p.orders)}${stat("Pojedinačne", p.single, "stat-single")}${stat("Pretplatne", p.pass, "stat-pass")}
      ${stat("Nije plaćeno", p.unpaid)}${stat("Plaćeno ukupno", rsd(p.total_spent))}</dl>
    <div class="tabs" role="tablist" aria-label="Prikaz">
      <button type="button" role="tab" id="tab-tickets" aria-controls="tickets">Sve karte</button>
      <button type="button" role="tab" id="tab-relations" aria-controls="relations">Po relacijama</button></div>
    <form>
      <fieldset class="segment" aria-label="Vrsta karte">${kindOption("", "Sve", p.orders)}${kindOption("single", "Pojedinačne", p.single)}${kindOption("pass", "Pretplatne", p.pass)}</fieldset>
      <div class="filters">
        <label>Od datuma<input type="date" name="since"></label>
        <label>Do datuma<input type="date" name="until"></label>
        <label>Polazna stanica<select name="from">${options(places("from_station"), "Sve")}</select></label>
        <label>Dolazna stanica<select name="to">${options(places("to_station"), "Sve")}</select></label>
        <label>Povlastica<select name="code">${options(codes, "Sve")}</select></label>
        <label>Plaćanje<select name="paid">${options([["1", "Plaćene"], ["0", "Nisu plaćene"]], "Sve")}</select></label>
      </div>
      <button type="reset" class="btn">Poništi filtere</button>
    </form>
    <p class="muted" id="count" aria-live="polite"></p>
    <div id="tickets" role="tabpanel" aria-labelledby="tab-tickets"></div>
    <div id="relations" role="tabpanel" aria-labelledby="tab-relations"></div>`;

  const $ = s => app.querySelector(s), form = $("form");
  const showTickets = makeTable($("#tickets"), TICKET_COLS, { sort: "date", desc: true, detail: ticketDetail, rowClass: t => "row-" + t.order.kind, empty: "Nema karata za ove filtere." });
  const showRelations = makeTable($("#relations"), RELATION_COLS, { sort: "count", desc: true, detail: relationDetail, rowClass: g => "row-" + g.kind, empty: "Nema plaćenih karata za ove filtere." });
  let tab = "tickets";
  const draw = () => {
    const f = readForm(form);
    const rows = tickets.filter(({ order: o, codes: c }) =>
      (!f.since || o.valid_to >= f.since) && (!f.until || o.valid_from <= f.until) &&
      (!f.from || String(o.from_station) === f.from) && (!f.to || String(o.to_station) === f.to) &&
      (!f.kind || o.kind === f.kind) && (!f.code || c.map(String).includes(f.code)) &&
      (!f.paid || (o.status === 1) === (f.paid === "1")));
    const groups = groupRelations(rows);
    showTickets(rows);
    showRelations(groups);
    $("#count").textContent = tab === "tickets" ? `Prikazano karata: ${rows.length} od ${tickets.length}`
      : `Relacija: ${groups.length}. Računaju se samo plaćene karte.`;
  };
  const openTab = makeTabs(name => { tab = name; draw(); });
  $("#relations").addEventListener("click", e => {
    const b = e.target.closest("[data-from]");
    if (!b) return;
    form.elements.from.value = b.dataset.from;
    form.elements.to.value = b.dataset.to;
    form.elements.kind.value = b.dataset.kind;
    form.elements.paid.value = "1";
    openTab("tickets");
    $("#tab-tickets").focus();
  });
  form.addEventListener("reset", () => setTimeout(draw));   // posle sto browser vrati pocetne vrednosti
  onFilter(form, draw);
  openTab("tickets");
}

// ---------- navigacija preko #adrese
function route() {
  const [, view = "", arg = ""] = location.hash.split("/");
  document.querySelectorAll("nav a").forEach(a => {
    const on = a.hash === (["nalozi", "stanice", "povlastice", "dodaj"].includes(view) ? "#/" + view : "#/");
    a.classList.toggle("active", on);
    if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  if (view === "nalozi") showAccounts();
  else if (view === "nalog") showProfiles(arg);
  else if (view === "stanice") showStations();
  else if (view === "dodaj") showImport();
  else if (view === "povlastice") showDiscounts();
  else if (view === "profil") showProfile(decodeURIComponent(arg));
  else showProfiles();
  scrollTo(0, 0);
}

function start() {
  if (!D) app.innerHTML = "<p>Nedostaje data/app-data.js. Pokreni build iz README.md.</p>";
  else { prepare(); addEventListener("hashchange", route); route(); }
}
