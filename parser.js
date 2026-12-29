"use strict";
// Isto pravilo kao tools/srbvoz_parser.py + tools/build_dataset.py, da browser moze sam da primi novi nalog ili kartu.
// tests/test_dataset.py proverava da oba daju isti rezultat. Kad menjas jedno, promeni i drugo.
//
//   const r = Parser.parse(tekst);   // { account, raws, orders, total, errors } - samo ceo odgovor = jedan nalog
//   Parser.merge(D, [r, ...]);       // ubacuje u podatke aplikacije; karta sa istim brojem se zamenjuje novijom
const Parser = (() => {
  const DOG_DISCOUNT = 54;
  const KNOWN = Object.fromEntries(Object.entries({
    order: `id_user order_id orbr hash datum_kupovine id_relacije od do smer via vazi_od vazi_do voza razreda
      vreme_polaskaa vreme_dolaskaa id_relacijer vozr razredr vreme_polaskar vreme_dolaskar broj_putnika
      kurs_dinara_za_evro ukupna_cena placena etkartadata with_register uuid izvor rownum`,
    etkartadata: `app_version mozevisacena device_id smer uneseneleg os putnici cenasmer1 cenasmer2 mogucarezervacija
      sifraod sifrado pretplatnakarta ukupnacena vozdata`,
    putnik: "datumrodjenja imeprezime idleg sifrapovlastice cenaa cenap",
    cena: "cenab cenad cenao cenar cenau tiprez",
    vozdata: "datum1 voz razred brojputnika datum2 vozp razredp cenauk",
    voz: `br_slobodnih_mesta bsm_r1 bsm_r2 brvoz praceniauto cenau kusetpostelja datum_dolaska sifra_povlastice relkm
      idrel idvoz ms_slobodnamesta soko nazivdo nazivod nazivvoz ponuda vrsta_cene rang rezervacioni_sistem ettrasavoza
      dosifra odsifra pojedinacna_karta vrsta_saobracaja trajanje_putovanja vremed vremep rangs cenao cenad cenab cenar
      tiprez br_slobodnih_mesta12 napomena napomenae etcvjson cenrez rezervacija_da_ne`,
    pretplatnakarta: "mozevisacena kategorija km_za_ic_ir_rex dtrelacija mogucarezervacija dtcenemes mpresedanjedane",
    dtcenemes: `id_kategorije opis_kategorije promeni_vazi_od sifra_povlastice smer opis cena id_rang_pretplatne_karte
      rang_opis id_tipmesecne opis_rangvoza vaziod vazido id_vazenja_mesecne`,
  }).map(([k, v]) => [k, new Set(v.split(/\s+/))]));
  KNOWN.dtrelacija = KNOWN.voz;

  // ---------- pomocne
  const isObject = v => v !== null && typeof v === "object" && !Array.isArray(v);
  const lowerKeys = v => Array.isArray(v) ? v.map(lowerKeys)
    : isObject(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.toLowerCase(), lowerKeys(x)])) : v;
  const text = v => v == null ? null : String(v).trim().replace(/\s+/g, " ") || null;
  function number(v, field) {
    const n = typeof v === "boolean" ? Number(v) : typeof v === "string" ? (v.trim() ? Number(v) : NaN) : v;
    if (typeof n !== "number" || !Number.isFinite(n)) throw new Error(`${field}: očekivan broj, stiglo "${text(v) ?? ""}"`);
    return n;
  }
  const int = (v, field) => Math.trunc(number(v, field));
  const optInt = (v, field) => text(v) === null ? null : int(v, field);
  const money = (v, field) => text(v) === null ? 0 : number(v, field);
  function time(v, field) {
    v = text(v);
    if (v === null) return null;
    const m = /^(\d{1,2}):(\d{2})$/.exec(v);
    if (!m || m[1] > 23 || m[2] > 59) throw new Error(`${field}: neispravno vreme "${v}"`);
    return m[1].padStart(2, "0") + ":" + m[2];
  }
  function date(v, field) {
    v = text(v);
    if (v === null) return null;
    let s = v.slice(0, 10);
    if (/^\d{2}[-.]/.test(s)) s = s.split(/[-.]/).reverse().join("-");     // 25-11-2002 / 24.12.2026
    const d = new Date(s + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(d) || d.toISOString().slice(0, 10) !== s) throw new Error(`${field}: neispravan datum "${v}"`);
    return s;
  }
  // API salje beogradsko vreme bez zone -> dodaje se +01:00 ili +02:00
  const belgrade = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade", hourCycle: "h23", year: "numeric",
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  function purchasedAt(v) {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?$/.exec(text(v) ?? "");
    if (!m) throw new Error(`datum_kupovine: neispravno vreme "${text(v) ?? ""}"`);
    const local = Date.parse(`${m[1]}T${m[2]}Z`);
    const wall = ms => {
      const p = Object.fromEntries(belgrade.formatToParts(ms).map(x => [x.type, x.value]));
      return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
    };
    const summer = wall(local - 7200000) === local;
    const fraction = (m[3] || "").padEnd(6, "0");
    return `${m[1]}T${m[2]}${Number(fraction) ? "." + fraction : ""}${summer ? "+02:00" : "+01:00"}`;
  }

  // ---------- jedna karta
  function checkKeys(kind, obj, warn) {
    for (const k of Object.keys(obj).filter(k => !KNOWN[kind].has(k)).sort()) {
      const w = `unknown_field: ${kind}.${k}`;
      if (!warn.includes(w)) warn.push(w);
    }
  }
  const station = (id, name) => ({ id: int(id, "šifra stanice"), name: text(name) || "" });
  const relation = v => ({ id: int(v.idrel, "idrel"), from: station(v.odsifra, v.nazivod), to: station(v.dosifra, v.nazivdo), km: optInt(v.relkm, "relkm") });

  function train(v) {
    const stops = (v.ettrasavoza || []).map(s => ({ seq: int(s.rb, "rb"), station: station(s.sifra_stanice, s.naziv_stanice),
      arr: time(s.vreme_dolaska, "vreme_dolaska"), dep: time(s.vreme_polaska, "vreme_polaska") })).sort((a, b) => a.seq - b.seq);
    return { id: int(v.idvoz, "idvoz"), number: int(v.brvoz, "brvoz"), type: text(v.nazivvoz), rank: optInt(v.rang, "rang"),
      soko: !!v.soko, reservation_system: !!v.rezervacioni_sistem, offer: text(v.ponuda), stops };
  }

  function leg(no, o, vd, warn) {
    const x = no === 1 ? "a" : "r", raw = no === 1 ? vd.voz : vd.vozp, v = isObject(raw) ? raw : null;
    if (v) checkKeys("voz", v, warn);
    const departure = time(o["vreme_polaska" + x], "vreme polaska");
    if (v && departure !== time(v.vremep, "vremep")) warn.push(`departure_mismatch: leg ${no}`);
    const seats = v && (v.rezervacioni_sistem || optInt(v.br_slobodnih_mesta, "slobodna mesta"));     // 0 bez sistema mesta != "puno"
    const extra = isObject(vd.voz) ? vd.voz : {};
    const t = v ? train(v) : null;
    return { train: t, leg: {
      leg_no: no, relation_id: int(no === 1 ? o.id_relacije : o.id_relacijer, "relacija"), train_id: t ? t.id : null, route_id: null,
      train_number: int(o["voz" + x], "voz"), travel_date: no === 1 ? date(o.vazi_od, "vazi_od") : date(vd.datum2, "datum2"),
      class: int(o["razred" + x], "razred"), departure, arrival: time(o["vreme_dolaska" + x], "vreme dolaska"),
      full_price: v ? Math.trunc(money(v.cenau, "cenau")) : null,
      free_seats: { first: seats ? optInt(v.bsm_r1, "bsm_r1") : null, second: seats ? optInt(v.bsm_r2, "bsm_r2") : null },
      note: v ? text(v.napomena) : null, note_en: text(extra.napomenae), price_type: extra.vrsta_cene ?? null,
      traffic_type: text(extra.vrsta_saobracaja), single_ticket: extra.pojedinacna_karta ?? null,
      accompanied_car: extra.praceniauto ?? null, couchette: extra.kusetpostelja ?? null, reservation_flag: extra.rezervacija_da_ne ?? null,
    } };
  }

  function passenger(no, p, account, isPass, warn) {
    checkKeys("putnik", p, warn);
    const prices = [];
    for (const key of ["cenaa", "cenap"]) for (const c of p[key] || []) {
      checkKeys("cena", c, warn);
      const [base, supplement, reservation, other, total] = ["cenao", "cenad", "cenar", "cenab", "cenau"].map(k => money(c[k], k));
      if (base + supplement + reservation + other !== total) warn.push(`price_parts_mismatch: passenger ${no}`);
      prices.push({ leg: isPass ? 0 : key === "cenaa" ? 1 : 2, base, supplement, reservation, other, total });
    }
    const name = text(p.imeprezime) || "", code = optInt(p.sifrapovlastice, "sifrapovlastice"), leg = text(p.idleg);
    const birth = date(p.datumrodjenja, "datumrodjenja");
    return { profile_id: `${account}:${leg ? "leg-" + leg : "name-" + name}`, no, name,
      birth_date: isDog(name, code) ? null : birth,      // za psa aplikacija upisuje datum kupovine
      legitimacija: leg, discount_code: code, prices };
  }
  const isDog = (name, code) => code === DOG_DISCOUNT || name.toUpperCase() === "PAS";

  function parseOrder(raw) {
    if (!isObject(raw)) throw new Error("Karta nije JSON objekat");
    const o = lowerKeys(raw), warn = [];
    if (text(o.order_id) === null) throw new Error("Nedostaje broj karte (ordeR_ID)");
    if (o.etkartadata == null) throw new Error("Nedostaje etkartadata");
    checkKeys("order", o, warn);
    const e = lowerKeys(typeof o.etkartadata === "string" ? JSON.parse(o.etkartadata) : o.etkartadata);      // JSON unutar JSON-a
    checkKeys("etkartadata", e, warn);
    const vd = e.vozdata;
    if (!isObject(vd)) throw new Error("Nedostaje vozData");
    if (!Array.isArray(e.putnici)) throw new Error("Nedostaju putnici");
    checkKeys("vozdata", vd, warn);

    const account = int(o.id_user, "iD_USER"), purchased = purchasedAt(o.datum_kupovine), total = money(o.ukupna_cena, "ukupna_cena");
    const pre = e.pretplatnakarta, trainOf = [], legs = [];
    let rel, pass = null, lookups = null;
    if (pre) {
      checkKeys("pretplatnakarta", pre, warn);
      const c = pre.dtcenemes;
      checkKeys("dtcenemes", c, warn);
      pass = { product_code: int(c.sifra_povlastice, "sifra_povlastice"), category_id: int(c.id_kategorije, "id_kategorije"),
        tier_id: int(c.id_tipmesecne, "id_tipmesecne"), ic_km: optInt(pre.km_za_ic_ir_rex, "km_za_ic_ir_rex"),
        has_transfer: !!pre.mpresedanjedane, reservation_possible: !!pre.mogucarezervacija, can_choose_start: !!c.promeni_vazi_od };
      lookups = {
        pass_products: { code: pass.product_code, name: text(c.opis) || "", validity_type_id: int(c.id_vazenja_mesecne, "id_vazenja_mesecne") },
        pass_tiers: { id: pass.tier_id, rank: int(c.id_rang_pretplatne_karte, "rang"), name: text(c.opis_rangvoza) || "", trains: text(c.rang_opis) || "" },
        pass_categories: { id: pass.category_id, name: text(c.opis_kategorije) || "" } };
      if (pre.dtrelacija.length !== 1) warn.push(`relation_count: ${pre.dtrelacija.length}`);
      checkKeys("dtrelacija", pre.dtrelacija[0], warn);
      rel = relation(pre.dtrelacija[0]);
      if (money(c.cena, "cena") !== total) warn.push("pass_price_mismatch");
    } else {
      if (!isObject(vd.voz)) throw new Error("Nedostaju podaci o vozu");
      rel = relation(vd.voz);
      for (const no of o.vozr ? [1, 2] : [1]) { const l = leg(no, o, vd, warn); legs.push(l.leg); trainOf.push(l.train); }
    }
    const from = station(e.sifraod?.sifra, e.sifraod?.naziv), to = station(e.sifrado?.sifra, e.sifrado?.naziv);
    const passengers = e.putnici.map((p, i) => passenger(i + 1, p, account, !!pass, warn));

    if (from.id !== o.od || to.id !== o.do) warn.push("station_mismatch: header != etkartadata");
    if (rel.id !== o.id_relacije) warn.push("relation_id_mismatch");
    if (rel.from.id !== from.id || rel.to.id !== to.id) warn.push(`relation_differs: ${rel.from.name} - ${rel.to.name} (${rel.km} km)`);
    if (passengers.reduce((s, p) => s + p.prices.reduce((a, c) => a + c.total, 0), 0) !== total) warn.push("total_mismatch");
    if (passengers.length !== o.broj_putnika) warn.push("passenger_count_mismatch");
    for (const p of passengers) for (const c of p.prices) for (const k of ["base", "supplement", "reservation", "other", "total"]) c[k] = Math.trunc(c[k]);

    return { account, relation: rel, stations: [from, to, rel.from, rel.to], trains: trainOf, lookups, order: {
      order_id: String(o.order_id), seq_no: int(o.orbr, "orbr"), kind: pass ? "pass" : "single", purchased_at: purchased,
      status: int(o.placena, "placena"), total: Math.trunc(total), is_return: int(o.smer, "smer") === 2, via: int(o.via, "via"),
      class: int(o.razreda, "razreda"), valid_from: date(o.vazi_od, "vazi_od"), valid_to: date(o.vazi_do, "vazi_do"),
      from_station: from.id, to_station: to.id, relation_id: rel.id, relation_km: rel.km, passenger_count: int(o.broj_putnika, "broj_putnika"),
      eur_rate: money(o.kurs_dinara_za_evro, "kurs") || null, with_register: optInt(o.with_register, "with_register"), hash: text(o.hash),
      client_uuid: text(o.uuid), device_id: text(e.device_id), os: text(e.os), app_version: text(e.app_version), source: text(o.izvor),
      warnings: warn, passengers, legs, pass } };
  }

  // Jedna neispravna karta ne obara ostale: zavrsi u errors.
  function parse(input) {
    let data;
    try { data = JSON.parse(input.replace(/^\uFEFF/, "")); }
    catch (ex) { throw new Error("Ovo nije ispravan JSON: " + ex.message); }
    const low = isObject(data) ? lowerKeys({ ...data, orders: undefined }) : {};
    const key = isObject(data) && Object.keys(data).find(k => k.toLowerCase() === "orders");
    if (Array.isArray(data) || "order_id" in low) throw new Error("Dodaje se samo ceo nalog, a ne pojedinačne karte.");
    const raws = key ? data[key] : null;
    if (!Array.isArray(raws) || low.totalorders === undefined) throw new Error('Ovo nije nalog: očekuje se { "totalOrders": …, "orders": […] }.');
    const orders = [], errors = [];
    raws.forEach((raw, i) => {
      try { orders.push(parseOrder(raw)); }
      catch (ex) { errors.push({ index: i, order_id: isObject(raw) ? text(lowerKeys(raw).order_id) : null, error: ex.message }); }
    });
    const ids = [...new Set(orders.map(x => x.account))];
    if (ids.length > 1) throw new Error(`U jednom odgovoru sme da bude samo jedan nalog, a ovde su: ${ids.join(", ")}.`);
    return { account: ids[0] ?? null, raws, orders, errors, total: int(low.totalorders, "totalOrders") };
  }

  // ---------- ubacivanje u podatke aplikacije (isti oblik kao data/app-data.js)
  const accountOf = o => Number(o.passengers[0].profile_id.split(":")[0]);
  function rebuild(D) {
    const profiles = new Map(), accounts = new Map();
    for (const o of D.orders) {
      const id = accountOf(o);
      let a = accounts.get(id);
      if (!a) accounts.set(id, a = { account_id: id, total_orders: null, loaded_orders: 0, profiles: 0, paid_total: 0 });
      a.loaded_orders++;
      if (o.status === 1) a.paid_total += o.total;
      for (const x of o.passengers) {
        let p = profiles.get(x.profile_id);
        if (!p) {
          a.profiles++;
          profiles.set(x.profile_id, p = { id: x.profile_id, account_id: id, kind: isDog(x.name, x.discount_code) ? "dog" : "person", name: x.name,
            legitimacija: x.legitimacija, birth_dates: [], trips: 0, total_spent: 0, first_date: o.valid_from, last_date: o.valid_from, orders: new Set() });
        }
        if (x.birth_date && !p.birth_dates.includes(x.birth_date)) p.birth_dates.push(x.birth_date);
        p.orders.add(o.order_id);
        p.trips += Math.max(1, o.legs.length);
        if (o.status === 1) p.total_spent += x.prices.reduce((s, c) => s + c.total, 0);
        if (o.valid_from < p.first_date) p.first_date = o.valid_from;
        if (o.valid_from > p.last_date) p.last_date = o.valid_from;
      }
    }
    D.profiles = [...profiles.values()].map(p => ({ ...p, orders: p.orders.size }))
      .sort((a, b) => a.account_id - b.account_id || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const old = new Map(D.accounts.map(a => [a.account_id, a.total_orders]));
    D.accounts = [...accounts.values()].map(a => ({ ...a, total_orders: Math.max(old.get(a.account_id) ?? 0, a.loaded_orders) }));
  }

  function merge(D, results) {
    const add = (list, item, key = "id") => { if (!list.some(x => x[key] === item[key])) list.push(item); };
    const position = new Map(D.orders.map((o, i) => [o.order_id, i]));
    let added = 0, updated = 0;
    for (const { order, relation: r, stations, trains, lookups } of results.flatMap(r => r.orders)) {
      if (!order.passengers.length) continue;
      const seen = [...stations];
      trains.forEach((t, i) => {
        if (!t) return;
        const { stops, ...info } = t;
        add(D.trains, info);
        if (!stops.length) return;
        seen.push(...stops.map(s => s.station));
        const flat = stops.map(s => ({ seq: s.seq, station: s.station.id, arr: s.arr, dep: s.dep })), same = JSON.stringify(flat);
        const variants = D.routes.filter(x => x.train_id === t.id);
        let route = variants.find(x => JSON.stringify(x.stops) === same);
        if (!route) D.routes.push(route = { id: `r${t.id}-${variants.length}`, train_id: t.id, hash: null, stops: flat });
        order.legs[i].route_id = route.id;
      });
      for (const s of seen) add(D.stations, { ...s, international: null, sort_order: null, in_catalog: false, lat: null, lon: null, coord_precision: null });
      add(D.relations, { id: r.id, from_station: r.from.id, to_station: r.to.id });
      for (const p of order.passengers) if (p.discount_code !== null) add(D.discounts, { code: p.discount_code, source_id: null,
        name: `Nepoznata povlastica ${p.discount_code}`, percent_1st: null, percent_2nd: null, class_code: null, requires_card: null, for_one_way: null, for_return: null }, "code");
      if (lookups) { add(D.pass_products, lookups.pass_products, "code"); add(D.pass_tiers, lookups.pass_tiers); add(D.pass_categories, lookups.pass_categories); }
      if (position.has(order.order_id)) { D.orders[position.get(order.order_id)] = order; updated++; }
      else { position.set(order.order_id, D.orders.push(order) - 1); added++; }
    }
    rebuild(D);
    const accounts = new Map(D.accounts.map(a => [a.account_id, a]));
    for (const r of results) {
      const a = accounts.get(r.account);
      if (a) a.total_orders = Math.max(a.total_orders, r.total);
    }
    return { added, updated };
  }

  return { parse, merge };
})();
if (typeof module !== "undefined") module.exports = Parser;
