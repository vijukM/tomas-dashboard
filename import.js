"use strict";
// Stranica "Dodaj nalog": odgovor API-ja (uvek ceo nalog) -> Parser (parser.js) -> pregled -> prikaz u aplikaciji.
//   nov nalog                 -> pregled, pa dodavanje
//   nalog postoji, fale karte -> ode na nalog i ponudi da doda samo razliku
//   nalog postoji, nema novih -> ode na nalog sa greskom "vec postoji"
// Aplikacija je staticna, pa dodato vazi do osvezavanja stranice. Trajno: fajl ide u samples/, pa build.

// Izmisljen nalog, u istom obliku u kom stize sa API-ja
const EXAMPLE = {
  totalOrders: 1,
  orders: [{
    iD_USER: 999001, ordeR_ID: "PRIMER-1", orbr: 1, hash: "", datuM_KUPOVINE: "2026-12-20T09:15:30.5", iD_RELACIJE: 172023,
    od: 16003, do: 16807, smer: 1, via: 1, vazI_OD: "2026-12-21T00:00:00", vazI_DO: "2026-12-21T23:59:59",
    voza: 552, razreda: 2, vremE_POLASKAA: "18:04", vremE_DOLASKAA: "18:32",
    iD_RELACIJER: 0, vozr: 0, razredr: 0, vremE_POLASKAR: "     ", vremE_DOLASKAR: "     ",
    broJ_PUTNIKA: 2, kurS_DINARA_ZA_EVRO: 0, ukupnA_CENA: 1518, placena: 1,
    etkartadata: JSON.stringify({
      smer: "1", uneseneleg: [], ukupnacena: 1518,
      sifraod: { sifra: 16003, naziv: "Novi Beograd" }, sifrado: { sifra: 16807, naziv: "Petrovaradin" },
      putnici: ["Petar Primer", "Ana Primer"].map(imeprezime => ({ imeprezime, datumrodjenja: "01-01-2000", sifrapovlastice: 1,
        cenaa: [{ cenao: 436, cenad: 209, cenar: 114, cenab: 0, cenau: 759, tiprez: 0 }] })),
      vozData: { datum1: "2026-12-21T00:00:00", brojputnika: 2, razred: "2", vozp: "", datum2: "", razredp: "", cenauk: 1518,
        voz: { odsifra: 16003, dosifra: 16807, nazivod: "Novi Beograd", nazivdo: "Petrovaradin", idrel: 172023, relkm: 82,
          idvoz: 509, brvoz: 552, nazivvoz: "IC", rang: 2, vremep: "18:04", vremed: "18:32", cenau: 1518, ponuda: "ABvIRW",
          br_slobodnih_mesta: 66, bsM_R1: 39, bsM_R2: 27, rezervacioni_sistem: true, soko: true,
          etTrasaVoza: [
            { rb: 1, sifrA_STANICE: 16003, naziV_STANICE: "Novi Beograd", vremE_DOLASKA: "18:03", vremE_POLASKA: "18:04" },
            { rb: 2, sifrA_STANICE: 16807, naziV_STANICE: "Petrovaradin", vremE_DOLASKA: "18:32", vremE_POLASKA: "18:33" }] } },
    }),
    witH_REGISTER: null, uuid: null, izvor: "PRIMER", rowNum: 1,
  }],
};

const message = (cls, html) => `<div class="message ${cls}">${html}</div>`;
// "relation_differs" je uobicajeno kod pretplatnih i vec ima svoju oznaku
const realWarnings = o => o.warnings.filter(w => !w.startsWith("relation_differs"));
const TEMPORARY = `<p class="muted">Dodato se vidi samo dok ne osvežiš stranicu, jer aplikacija još nema bazu.</p>`;

// Sta bi parsiran fajl promenio. known = karte koje vec imamo, po broju (kod vise fajlova raste iz fajla u fajl)
function inspect(parsed, known, accounts) {
  const fresh = [...new Map(parsed.orders.map(x => [x.order.order_id, x])).values()].filter(x => !known.has(x.order.order_id));
  // postojeca karta koja je u medjuvremenu promenjena (npr. neplacena -> placena)
  const changed = [...new Map(parsed.orders.map(x => [x.order.order_id, x])).values()].filter(x => known.has(x.order.order_id) && !sameOrder(known.get(x.order.order_id), x.order));
  const a = accounts.get(parsed.account);
  const have = a?.loaded ?? 0, total = Math.max(a?.total ?? 0, parsed.total, have + fresh.length);
  return { exists: !!a, fresh, changed, count: fresh.length + changed.length, have, total, missing: total - have - fresh.length, change: { ...parsed, orders: [...fresh, ...changed] } };
}
// isti sadrzaj bez obzira na redosled polja; route_id dodeljuje tek Parser.merge
const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === "object"
  ? Object.keys(v).filter(k => k !== "route_id").sort().map(k => [k, canonical(v[k])]) : v;
const sameOrder = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const changedText = i => i.changed.length ? ` Izmenjenih postojećih karata: ${i.changed.length}.` : "";
const currentAccounts = () => new Map(D.accounts.map(a => [a.account_id, { loaded: a.loaded_orders, total: a.total_orders }]));
const currentOrders = () => new Map(D.orders.map(o => [o.order_id, o]));

const errorsHtml = list => !list.length ? "" : message("bad", `Karte koje nisu mogle da se pročitaju: ${list.length}<ul>${list.map(e =>
  `<li>${esc(e.order_id || `karta br. ${e.index + 1}`)}: ${esc(e.error)}</li>`).join("")}</ul>`);
const missingHtml = r => r.missing > 0 ? ` Nalog ima ukupno ${r.total} karata, pa još fali: ${r.missing}.` : "";

function saveFile(parsed) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify({ totalOrders: parsed.total, orders: parsed.raws })], { type: "application/json" }));
  link.download = `orders_${parsed.account}_${parsed.orders[0].order.order_id.replace(/[^\w-]/g, "")}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// ---------- poruka na stranici naloga posle dodavanja
let notice = null;      // { account, html, pending: { parsed, info } }
function openAccount(account, html, pending) {
  notice = { account, html, pending };
  const hash = "#/nalog/" + account;
  if (location.hash === hash) route(); else location.hash = hash;
}

function showNotice(box, account) {
  const n = notice;
  notice = null;
  if (!n || n.account !== account) return;
  box.innerHTML = n.html + (n.pending ? `<div class="actions"><button type="button" class="btn main" data-do="add">Dodaj razliku (${n.pending.info.count})</button>
    <button type="button" class="btn" data-do="save">Preuzmi JSON fajl</button><button type="button" class="btn" data-do="cancel">Odustani</button></div>` : "");
  box.addEventListener("click", e => {
    const action = e.target.dataset.do;
    if (action === "add") addAccount(n.pending.info);
    else if (action === "save") saveFile(n.pending.parsed);
    else if (action === "cancel") box.innerHTML = "";
  });
}

function addAccount(info) {
  const { added, updated } = Parser.merge(D, [info.change]);
  prepare();
  openAccount(info.change.account, message("ok", `${info.exists ? `Nalog je imao ${info.have} karata, a dodato je još ${added}.${updated ? ` Ažurirano postojećih: ${updated}.` : ""}` : `Nalog je dodat. Karata: ${added}.`}${missingHtml(info)}`) + TEMPORARY);
}

// ---------- stranica
function showImport() {
  app.innerHTML = `<h1>Dodaj nalog</h1>
    <p>Dodaje se ceo nalog sa kartama, onako kako stiže sa API-ja.</p>
    <div class="tabs" role="tablist" aria-label="Način dodavanja">
      <button type="button" role="tab" id="tab-one" aria-controls="one">Jedan nalog</button>
      <button type="button" role="tab" id="tab-many" aria-controls="many">Više fajlova</button></div>
    <div id="one" role="tabpanel" aria-labelledby="tab-one">
      <label class="muted" for="source">Nalepi JSON ili izaberi fajl</label>
      <textarea id="source" spellcheck="false" placeholder='{ "totalOrders": 18, "orders": [ … ] }'></textarea>
      <div class="actions"><button type="button" class="btn main" id="parse">Parsiraj</button>
        <label class="muted">Fajl <input type="file" id="file" accept=".json,.txt,application/json"></label>
        <button type="button" class="btn" id="example">Ubaci izmišljen primer</button></div>
      <div id="result" aria-live="polite"></div></div>
    <div id="many" role="tabpanel" aria-labelledby="tab-many">
      <p class="muted">Jedan fajl je jedan nalog. Ako nalog već postoji, dodaje se samo razlika.</p>
      <label class="muted">Izaberi više fajlova odjednom <input type="file" id="files" multiple accept=".json,.txt,application/json"></label>
      <div id="bulk" aria-live="polite"></div></div>`;
  makeTabs(() => {})("one");
  setupOne();
  setupMany();
}

function setupOne() {
  const $ = s => app.querySelector(s), source = $("#source"), box = $("#result");
  let parsed = null, info = null;

  function check() {
    parsed = info = null;
    let p;
    try { p = Parser.parse(source.value); }
    catch (ex) { box.innerHTML = message("bad", esc(ex.message)); return; }
    if (!p.orders.length) { box.innerHTML = errorsHtml(p.errors) || message("bad", "U odgovoru nema nijedne karte."); return; }
    const i = inspect(p, currentOrders(), currentAccounts());
    if (i.exists) {
      if (!i.count) openAccount(p.account, message("bad", `Greška: nalog ${p.account} već postoji sa ${i.have} karata, a u ovom odgovoru nema ni novih ni izmenjenih.${missingHtml(i)}`) + errorsHtml(p.errors));
      else openAccount(p.account, message("warn", `Nalog ${p.account} već postoji i ima ${i.have} karata. Dodaće se samo razlika: ${i.fresh.length}.${changedText(i)}${missingHtml(i)}`) + errorsHtml(p.errors), { parsed: p, info: i });
      return;
    }
    parsed = p;
    info = i;
    box.innerHTML = `<h2>Pregled</h2><p>User ID: <strong>${p.account}</strong> ${badge("ok", "Nov nalog")} · Karata: <strong>${i.fresh.length}</strong></p>
      ${i.missing > 0 ? message("warn", missingHtml(i)) : ""}${errorsHtml(p.errors)}<div id="preview"></div>
      <div class="actions"><button type="button" class="btn main" id="add">Dodaj nalog</button>
        <button type="button" class="btn" id="save">Preuzmi JSON fajl</button></div>`;
    makeTable($("#preview"), [
      { key: "id", label: "Broj karte", value: x => x.order.order_id, html: x => esc(x.order.order_id) },
      { key: "kind", label: "Vrsta", value: x => x.order.kind, html: x => kindBadge(x.order.kind) },
      { key: "relation", label: "Relacija", value: x => x.stations[0].name, html: x => `${esc(x.stations[0].name)} – ${esc(x.stations[1].name)}` },
      { key: "date", label: "Važi", cls: "nowrap", desc: true, value: x => x.order.valid_from, html: x => span(x.order.valid_from, x.order.valid_to) },
      { key: "people", label: "Putnici", value: x => x.order.passengers[0]?.name, html: x => esc(x.order.passengers.map(p => p.name).join(", ")) },
      { key: "price", label: "Cena", num: true, desc: true, value: x => x.order.total, html: x => rsd(x.order.total) },
      { key: "marks", label: "Oznake", html: x => (x.order.status === 1 ? "" : badge("bad", "Nije plaćeno")) + realWarnings(x.order).map(w => badge("warn", w)).join("") },
    ], { sort: "date", desc: true, rowClass: x => "row-" + x.order.kind, empty: "Nema karata." })(i.fresh);
  }

  $("#parse").addEventListener("click", check);
  $("#example").addEventListener("click", () => { source.value = JSON.stringify(EXAMPLE, null, 2); check(); });
  $("#file").addEventListener("change", async e => {
    const file = e.target.files[0];
    if (!file) return;
    source.value = await file.text();
    e.target.value = "";
    check();
  });
  source.addEventListener("input", () => { parsed = info = null; box.innerHTML = ""; });
  box.addEventListener("click", e => {
    if (!parsed) return;
    if (e.target.id === "add") addAccount(info);
    else if (e.target.id === "save") saveFile(parsed);
  });
}

function setupMany() {
  const box = app.querySelector("#bulk");
  let rows = [];

  async function check(files) {
    const list = [], known = currentOrders(), accounts = currentAccounts();
    for (const file of files) {
      const row = { file: file.name, account: null, info: null, errors: [], error: "" };
      list.push(row);
      try {
        const p = Parser.parse(await file.text());
        row.account = p.account;
        row.errors = p.errors;
        if (!p.orders.length) throw new Error(p.errors.length ? "Nijedna karta nije ispravna" : "Nema nijedne karte");
        row.info = inspect(p, known, accounts);
        // sledeci fajl istog naloga (sledeca strana) racuna i ove karte
        row.info.change.orders.forEach(x => known.set(x.order.order_id, x.order));
        accounts.set(p.account, { loaded: row.info.have + row.info.fresh.length, total: row.info.total });
      } catch (ex) { row.error = ex.message; }
    }
    rows = list;
    draw();
  }

  const state = r => r.error ? "Greška" : !r.info.exists ? "Nov nalog" : r.info.count ? "Dopuna" : "Već postoji";
  const STATE_CLASS = { "Greška": "bad", "Nov nalog": "ok", "Dopuna": "warn", "Već postoji": "bad" };
  function noteHtml(r) {
    if (r.error) return esc(r.error);
    const parts = [];
    if (r.info.exists) parts.push(r.info.count ? `Već ima ${r.info.have}, dodaje se razlika ${r.info.fresh.length}.${changedText(r.info)}` : `Već ima ${r.info.have}, nema novih karata.`);
    if (r.info.missing > 0) parts.push(`Još fali: ${r.info.missing} od ${r.info.total}.`);
    if (r.errors.length) parts.push(`Nije pročitano: ${r.errors.length} (${esc(r.errors.map(e => `${e.order_id || "karta br. " + (e.index + 1)}: ${e.error}`).join("; "))}).`);
    return parts.join(" ");
  }
  const COLS = [
    { key: "file", label: "Fajl", value: r => r.file, html: r => esc(r.file) },
    { key: "account", label: "User ID", value: r => r.account ?? 0, html: r => r.account ?? "–" },
    { key: "state", label: "Stanje", value: state, html: r => badge(STATE_CLASS[state(r)], state(r)) },
    { key: "fresh", label: "Novih karata", num: true, desc: true, value: r => r.info?.fresh.length ?? 0, html: r => r.info?.fresh.length ?? 0 },
    { key: "note", label: "Napomena", html: noteHtml },
  ];

  function draw() {
    const useful = rows.filter(r => r.info?.count), count = sum(useful, r => r.info.count), changed = sum(useful, r => r.info.changed.length);
    const accounts = new Set(useful.map(r => r.account)).size;
    box.innerHTML = `<h2>Pregled</h2><p>Fajlova: <strong>${rows.length}</strong> · Naloga za dodavanje: <strong>${accounts}</strong> · Novih karata: <strong>${count - changed}</strong>${changed ? ` · Izmenjenih: <strong>${changed}</strong>` : ""}</p>
      <div id="bulk-list"></div><div class="actions">${count ? `<button type="button" class="btn main" id="add-all">Dodaj sve (${count})</button>` : ""}</div>`;
    makeTable(box.querySelector("#bulk-list"), COLS, { sort: "file", empty: "Nije izabran nijedan fajl." })(rows);
  }

  app.querySelector("#files").addEventListener("change", async e => {
    const files = [...e.target.files];
    if (!files.length) return;
    box.innerHTML = `<p class="muted">Čitam fajlove: ${files.length}</p>`;
    await check(files);
    e.target.value = "";
  });
  box.addEventListener("click", e => {
    if (e.target.id !== "add-all") return;
    const useful = rows.filter(r => r.info?.count), skipped = rows.length - useful.length;
    const { added, updated } = Parser.merge(D, useful.map(r => r.info.change));
    prepare();
    const ids = [...new Set(useful.map(r => r.account))];
    rows = [];
    box.innerHTML = message("ok", `Dodato karata: ${added}, naloga: ${ids.length}.${updated ? ` Ažurirano postojećih: ${updated}.` : ""}${skipped ? ` Preskočeno fajlova: ${skipped}.` : ""}
      <a href="#/nalozi">Otvori naloge</a>`) + TEMPORARY;
  });
}
