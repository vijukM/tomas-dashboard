"use strict";
// Stranica "Dodaj karte": odgovor API-ja -> Parser (parser.js) -> pregled -> prikaz u aplikaciji.
// Aplikacija je staticna, pa dodato vazi do osvezavanja stranice. Trajno: preuzeti fajl ide u samples/, pa build.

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

function showImport() {
  app.innerHTML = `<h1>Dodaj karte</h1>
    <p>Nalepi odgovor API-ja ili izaberi fajl. Može ceo nalog, više karata ili samo jedna karta.</p>
    <label class="muted" for="source">JSON</label>
    <textarea id="source" spellcheck="false" placeholder='{ "totalOrders": 18, "orders": [ … ] }'></textarea>
    <div class="actions"><button type="button" class="btn main" id="parse">Parsiraj</button>
      <label class="muted">Fajl <input type="file" id="file" accept=".json,.txt,application/json"></label>
      <button type="button" class="btn" id="example">Ubaci izmišljen primer</button></div>
    <div id="result" aria-live="polite"></div>`;
  const $ = s => app.querySelector(s), source = $("#source"), box = $("#result");
  let parsed = null;

  function preview() {
    parsed = null;
    try { parsed = Parser.parse(source.value); }
    catch (ex) { box.innerHTML = message("bad", esc(ex.message)); return; }
    const existing = new Set(D.orders.map(o => o.order_id));
    const users = [...new Set(parsed.orders.map(x => x.account))];
    const missing = parsed.total !== null && parsed.total > parsed.raws.length
      ? message("warn", `Nalog ima ukupno ${parsed.total} karata, a ovde ih je ${parsed.raws.length}. Odgovor stiže po stranama, pa dodaj i ostale.`) : "";
    const errors = parsed.errors.length ? message("bad", `Nije moglo da se pročita: ${parsed.errors.length}<ul>${parsed.errors.map(e =>
      `<li>${esc(e.order_id || `karta br. ${e.index + 1}`)}: ${esc(e.error)}</li>`).join("")}</ul>`) : "";
    box.innerHTML = `<h2>Pregled</h2><p>User ID: <strong>${users.join(", ") || "–"}</strong> · Pročitano karata: <strong>${parsed.orders.length}</strong></p>
      ${missing}${errors}<div id="preview"></div>
      ${parsed.orders.length ? `<div class="actions"><button type="button" class="btn main" id="add">Dodaj u prikaz</button>
        <button type="button" class="btn" id="save">Preuzmi JSON fajl</button></div>` : ""}`;
    makeTable($("#preview"), [
      { key: "id", label: "Broj karte", value: x => x.order.order_id, html: x => esc(x.order.order_id) },
      { key: "user", label: "User ID", value: x => x.account, html: x => x.account },
      { key: "kind", label: "Vrsta", value: x => x.order.kind, html: x => kindBadge(x.order.kind) },
      { key: "relation", label: "Relacija", value: x => x.stations[0].name, html: x => `${esc(x.stations[0].name)} – ${esc(x.stations[1].name)}` },
      { key: "date", label: "Važi", cls: "nowrap", desc: true, value: x => x.order.valid_from, html: x => span(x.order.valid_from, x.order.valid_to) },
      { key: "people", label: "Putnici", value: x => x.order.passengers[0]?.name, html: x => esc(x.order.passengers.map(p => p.name).join(", ")) },
      { key: "price", label: "Cena", num: true, desc: true, value: x => x.order.total, html: x => rsd(x.order.total) },
      { key: "state", label: "Oznake", html: x => (existing.has(x.order.order_id) ? badge("warn", "Već postoji, zamenjuje se") : badge("ok", "Nova")) +
        (x.order.status === 1 ? "" : badge("bad", "Nije plaćeno")) + realWarnings(x.order).map(w => badge("warn", w)).join("") },
    ], { sort: "date", desc: true, rowClass: x => "row-" + x.order.kind, empty: "Nema nijedne ispravne karte." })(parsed.orders);
  }

  function add() {
    const r = Parser.merge(D, parsed);
    prepare();
    parsed = null;
    source.value = "";
    box.innerHTML = message("ok", `Dodato karata: ${r.added}. Zamenjeno: ${r.updated}.
      ${r.accounts.map(id => `<a href="#/nalog/${id}">Otvori nalog ${id}</a>`).join(" · ")}`) +
      `<p class="muted">Ovo se vidi samo dok ne osvežiš stranicu, jer aplikacija još nema bazu.</p>`;
  }

  // oblik koji ocekuje tools/build_dataset.py
  function save() {
    const users = [...new Set(parsed.orders.map(x => x.account))];
    const known = users.length === 1 ? D.accounts.find(a => a.account_id === users[0])?.total_orders ?? 0 : 0;
    const data = { totalOrders: parsed.total ?? Math.max(known, parsed.raws.length), orders: parsed.raws };
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
    link.download = `orders_${users.join("_")}_${parsed.orders[0].order.order_id.replace(/[^\w-]/g, "")}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  $("#parse").addEventListener("click", preview);
  $("#example").addEventListener("click", () => { source.value = JSON.stringify(EXAMPLE, null, 2); preview(); });
  $("#file").addEventListener("change", async e => {
    const file = e.target.files[0];
    if (!file) return;
    source.value = await file.text();
    e.target.value = "";
    preview();
  });
  source.addEventListener("input", () => { parsed = null; box.innerHTML = ""; });
  box.addEventListener("click", e => {
    if (!parsed) return;
    if (e.target.id === "add") add();
    else if (e.target.id === "save") save();
  });
}
