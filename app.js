"use strict";
const D = window.DATA;
const app = document.getElementById("app");
const PAGE = 20;

// ---------- pomocne
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const rsd = v => v.toLocaleString("sr-Latn-RS") + " RSD";
const date = s => s ? s.slice(0, 10).split("-").reverse().join(".") + "." : "–";
const span = (a, b) => a === b ? date(a) : `${date(a)} – ${date(b)}`;
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);
const byId = (list, key = "id") => new Map(list.map(x => [x[key], x]));
// pretraga bez obzira na velika slova i kvacice; imena se u podacima NE menjaju
const plain = s => s.toLowerCase().replace(/đ/g, "dj").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const compare = (a, b) => String(a).localeCompare(String(b), "sr-Latn");
const options = (list, all) => `<option value="">${all}</option>` +
  list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("");
const profileUrl = id => "#/profil/" + encodeURIComponent(id);

let stations, discounts, trains, routes, relations, products, tiers, categories, sameName;
function prepare() {
  stations = byId(D.stations); routes = byId(D.routes); trains = byId(D.trains);
  relations = byId(D.relations); discounts = byId(D.discounts, "code");
  products = byId(D.pass_products, "code"); tiers = byId(D.pass_tiers); categories = byId(D.pass_categories);
  sameName = new Map();
  D.stations.forEach(s => sameName.set(s.name, (sameName.get(s.name) || 0) + 1));
}
// dve stanice se zovu isto ("Raca"), pa se tada dodaje sifra
function station(id) {
  const s = stations.get(id);
  return !s ? `Stanica ${id}` : sameName.get(s.name) > 1 ? `${s.name} (${id})` : s.name;
}

function readForm(form) { return Object.fromEntries(new FormData(form)); }
function onFilter(form, update) {
  form.addEventListener("input", update);
  form.addEventListener("submit", e => e.preventDefault());
}

// ---------- lista putnika
const SORTS = {
  name: ["Ime", (a, b) => compare(a.name, b.name)],
  orders: ["Broj karata", (a, b) => b.orders - a.orders],
  spent: ["Potrošeno", (a, b) => b.total_spent - a.total_spent],
  last: ["Poslednje putovanje", (a, b) => compare(b.last_date || "", a.last_date || "")],
};

function profileCard(p) {
  return `<a class="card" href="${esc(profileUrl(p.id))}">
    <div class="row"><strong>${esc(p.name || "Bez imena")}</strong><span>${rsd(p.total_spent)}</span></div>
    <div class="muted">${p.kind === "dog" ? "Pas · " : ""}Nalog ${p.account_id} · Karata: ${p.orders} · Poslednje putovanje: ${date(p.last_date)}</div>
  </a>`;
}

function showProfiles(account) {
  app.innerHTML = `<h1>Putnici</h1>
    <form class="filters">
      <label>Ime<input type="search" name="q" autocomplete="off"></label>
      <label>Nalog<select name="account">${options(D.accounts.map(a => [a.account_id, a.account_id]), "Svi")}</select></label>
      <label>Tip<select name="kind">${options([["person", "Osoba"], ["dog", "Pas"]], "Svi")}</select></label>
      <label>Sortiraj<select name="sort">${Object.entries(SORTS).map(([k, s]) => `<option value="${k}">${s[0]}</option>`).join("")}</select></label>
    </form><div id="list"></div>`;
  const form = app.querySelector("form"), list = app.querySelector("#list");
  if (account) form.elements.account.value = account;
  let page = 1;
  const draw = () => {
    const f = readForm(form), q = plain(f.q.trim());
    const rows = D.profiles
      .filter(p => plain(p.name || "").includes(q) && (!f.account || String(p.account_id) === f.account) && (!f.kind || p.kind === f.kind))
      .sort((a, b) => SORTS[f.sort][1](a, b) || compare(a.id, b.id));
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    page = Math.min(page, pages);
    list.innerHTML = `<p class="muted">Pronađeno: ${rows.length}</p>` +
      rows.slice((page - 1) * PAGE, page * PAGE).map(profileCard).join("") +
      (pages > 1 ? `<div class="pager"><button data-step="-1" ${page === 1 ? "disabled" : ""}>Prethodna</button>
        <span>${page} / ${pages}</span><button data-step="1" ${page === pages ? "disabled" : ""}>Sledeća</button></div>` : "");
  };
  list.addEventListener("click", e => {
    const b = e.target.closest("[data-step]");
    if (b) { page += Number(b.dataset.step); draw(); scrollTo(0, 0); }
  });
  onFilter(form, () => { page = 1; draw(); });
  draw();
}

// ---------- lista naloga
function showAccounts() {
  app.innerHTML = "<h1>Nalozi</h1>" + D.accounts.map(a => `<a class="card" href="#/nalog/${a.account_id}">
    <div class="row"><strong>${a.account_id}</strong><span>${rsd(a.paid_total)}</span></div>
    <div class="muted">Putnika: ${a.profiles} · Učitano karata: ${a.loaded_orders} od ${a.total_orders}</div></a>`).join("");
}

// ---------- detalji putnika
function stopsHtml(o, leg) {
  const route = routes.get(leg.route_id);
  if (!route) return "";
  const [from, to] = leg.leg_no === 2 ? [o.to_station, o.from_station] : [o.from_station, o.to_station];
  const a = route.stops.findIndex(s => s.station === from), b = route.stops.findIndex(s => s.station === to);
  if (a < 0 || b < a) return "";
  const stops = route.stops.slice(a, b + 1);
  return `<details><summary>Trasa, broj stanica: ${stops.length}</summary><table class="stops">
    <tr><th>Stanica</th><th>Dolazak</th><th>Polazak</th></tr>` +
    stops.map((s, i) => `<tr><td>${esc(station(s.station))}</td><td>${i ? esc(s.arr) : ""}</td>
      <td>${i < stops.length - 1 ? esc(s.dep) : ""}</td></tr>`).join("") + "</table></details>";
}

function legHtml(o, leg) {
  const type = trains.get(leg.train_id)?.type;
  return `<div>${o.legs.length > 1 ? (leg.leg_no === 2 ? "Povratak: " : "Odlazak: ") : ""}${date(leg.travel_date)}
    ${esc(leg.departure || "?")}–${esc(leg.arrival || "?")} · Voz ${esc(type ? type + " " : "")}${esc(leg.train_number)} · ${esc(leg.class)}. razred</div>
    ${leg.note ? `<div class="muted">${esc(leg.note)}</div>` : ""}${stopsHtml(o, leg)}`;
}

function passHtml(o) {
  const p = o.pass, r = relations.get(o.relation_id);
  const differs = r && (r.from_station !== o.from_station || r.to_station !== o.to_station);
  return `<div>Važi ${span(o.valid_from, o.valid_to)} · ${esc(o.class)}. razred</div>
    <div class="muted">${esc([categories.get(p.category_id)?.name, products.get(p.product_code)?.name, tiers.get(p.tier_id)?.trains].filter(Boolean).join(" · "))}</div>
    ${differs ? `<div class="muted">Tarifna relacija: ${esc(station(r.from_station))} – ${esc(station(r.to_station))}</div>` : ""}`;
}

function ticketCard(t) {
  const o = t.order;
  return `<article class="card">
    <div class="row"><strong>${esc(station(o.from_station))} ${o.is_return ? "⇄" : "→"} ${esc(station(o.to_station))}</strong><span>${rsd(t.price)}</span></div>
    ${o.status === 1 ? "" : `<div class="bad">Nije plaćeno (status ${esc(o.status)})</div>`}
    ${o.kind === "pass" ? passHtml(o) : o.legs.map(l => legHtml(o, l)).join("")}
    <div class="muted">${o.kind === "pass" ? "Pretplatna" : "Pojedinačna"} · ${esc(t.codes.map(c => discounts.get(c)?.name || c).join(", ") || "Bez povlastice")}
      · Putnika na karti: ${o.passenger_count} · Kupljeno ${date(o.purchased_at)} · ${esc(o.order_id)}</div>
  </article>`;
}

function summaryHtml(tickets) {
  const groups = new Map();
  for (const t of tickets.filter(t => t.order.status === 1)) {
    const o = t.order, key = `${o.from_station}-${o.to_station}-${o.kind}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length).map(g => {
    const o = g[0].order;
    const first = g.map(t => t.order.valid_from).sort()[0], last = g.map(t => t.order.valid_to).sort().pop();
    return `<div class="card"><div class="row"><strong>${esc(station(o.from_station))} – ${esc(station(o.to_station))}</strong>
      <span>${rsd(sum(g, t => t.price))}</span></div>
      <div class="muted">${o.kind === "pass" ? "Pretplatna" : "Pojedinačna"} · Karata: ${g.length} · ${span(first, last)}</div></div>`;
  }).join("") || "<p>Nema plaćenih karata.</p>";
}

function showProfile(id) {
  const p = D.profiles.find(x => x.id === id);
  if (!p) { app.innerHTML = `<p>Putnik nije pronađen. <a href="#/">Nazad na listu</a></p>`; return; }
  const tickets = D.orders.map(order => {
    const mine = order.passengers.filter(x => x.profile_id === id);
    return mine.length && {
      order, price: sum(mine, x => sum(x.prices, c => c.total)),
      codes: [...new Set(mine.map(x => x.discount_code).filter(c => c != null))],
    };
  }).filter(Boolean).sort((a, b) => compare(b.order.valid_from, a.order.valid_from) || compare(b.order.purchased_at, a.order.purchased_at));
  const places = key => [...new Set(tickets.map(t => t.order[key]))].map(s => [s, station(s)]).sort((a, b) => compare(a[1], b[1]));
  const codes = [...new Set(tickets.flatMap(t => t.codes))].map(c => [c, discounts.get(c)?.name || c]);

  app.innerHTML = `<a href="#/">← Putnici</a><h1>${esc(p.name || "Bez imena")}</h1>
    <div class="muted">${p.kind === "dog" ? "Pas · " : ""}<a href="#/nalog/${p.account_id}">Nalog ${p.account_id}</a>
      ${p.legitimacija ? ` · Legitimacija ${esc(p.legitimacija)}` : ""}
      ${p.birth_dates.length ? ` · Datum rođenja: ${p.birth_dates.map(date).join(", ")}` : ""}</div>
    <p>Karata: ${p.orders} · Plaćeno ukupno: ${rsd(p.total_spent)}</p>
    <form class="filters">
      <label>Od datuma<input type="date" name="since"></label>
      <label>Do datuma<input type="date" name="until"></label>
      <label>Polazna stanica<select name="from">${options(places("from_station"), "Sve")}</select></label>
      <label>Dolazna stanica<select name="to">${options(places("to_station"), "Sve")}</select></label>
      <label>Tip karte<select name="kind">${options([["single", "Pojedinačna"], ["pass", "Pretplatna"]], "Sve")}</select></label>
      <label>Povlastica<select name="code">${options(codes, "Sve")}</select></label>
    </form><div id="list"></div>`;
  const form = app.querySelector("form"), list = app.querySelector("#list");
  const draw = () => {
    const f = readForm(form);
    const rows = tickets.filter(({ order: o, codes: c }) =>
      (!f.since || o.valid_to >= f.since) && (!f.until || o.valid_from <= f.until) &&
      (!f.from || String(o.from_station) === f.from) && (!f.to || String(o.to_station) === f.to) &&
      (!f.kind || o.kind === f.kind) && (!f.code || c.map(String).includes(f.code)));
    list.innerHTML = `<h2>Relacije (samo plaćene karte)</h2>${summaryHtml(rows)}
      <h2>Karte (${rows.length})</h2>${rows.map(ticketCard).join("") || "<p>Nema karata za ove filtere.</p>"}`;
  };
  onFilter(form, draw);
  draw();
}

// ---------- navigacija preko #adrese
function route() {
  const [, view = "", arg = ""] = location.hash.split("/");
  document.querySelectorAll("nav a").forEach(a =>
    a.classList.toggle("active", a.hash === (view === "nalozi" ? "#/nalozi" : "#/")));
  if (view === "nalozi") showAccounts();
  else if (view === "nalog") showProfiles(arg);
  else if (view === "profil") showProfile(decodeURIComponent(arg));
  else showProfiles();
  scrollTo(0, 0);
}

if (!D) app.innerHTML = "<p>Nedostaje data/app-data.js. Pokreni build iz README.md.</p>";
else { prepare(); addEventListener("hashchange", route); route(); }
