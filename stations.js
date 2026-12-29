"use strict";
// Stranice Stanice (mapa i lista) i Povlastice. Koristi pomocne funkcije iz app.js.

const PRECISION = { station: "Tačna stanica", place: "Mesto (grad/selo)", estimate: "Procena", manual: "Ručno uneto" };
const located = s => s.lat != null;
const dotClass = s => !s.in_catalog ? "extra" : s.tickets ? "used" : "unused";
const stationMarks = s => (s.in_catalog ? "" : badge("warn", "Nije u katalogu")) + (located(s) ? "" : badge("bad", "Nema koordinata"));

// ---------- povlastice
const yesNo = v => v == null ? "–" : v ? "Da" : "Ne";
function showDiscounts() {
  app.innerHTML = `<h1>Povlastice</h1><p class="muted">Ukupno: ${D.discounts.length}</p><div id="list"></div>`;
  const percent = (key, label) => ({ key, label, num: true, desc: true, value: d => d[key] ?? -1, html: d => d[key] == null ? "–" : d[key] + "%" });
  const flag = (key, label) => ({ key, label, desc: true, value: d => Number(d[key]), html: d => yesNo(d[key]) });
  makeTable(app.querySelector("#list"), [
    { key: "name", label: "Naziv", value: d => d.name, html: d => `<strong>${esc(d.name)}</strong>` },
    { key: "code", label: "Šifra", num: true, value: d => d.code, html: d => d.code },
    percent("percent_1st", "Popust 1. razred"), percent("percent_2nd", "Popust 2. razred"),
    { key: "class_code", label: "Važi za", value: d => d.class_code ?? 0, html: d => ({ 2: "Samo 2. razred", 3: "Oba razreda" })[d.class_code] || esc(d.class_code ?? "–") },
    flag("requires_card", "Treba legitimacija"), flag("for_one_way", "U jednom smeru"), flag("for_return", "Povratna"),
    { key: "tickets", label: "Naših karata", num: true, desc: true, value: d => d.tickets, html: d => d.tickets },
  ], { sort: "code", empty: "Nema povlastica." })(D.discounts);
}

// ---------- mapa: SVG, bez interneta. Projekcija: x = duzina * cos(44), y = -sirina
const LON = Math.cos(44 * Math.PI / 180), SCALE = 100;
const project = (lon, lat) => [lon * LON * SCALE, -lat * SCALE];
const HOME = (() => {
  const [x0, y0] = project(18.7, 46.3), [x1, y1] = project(23.1, 41.8);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
})();

function makeMap(box, onPick) {
  const path = rings => rings.map(r => "M" + r.map(p => project(...p).map(v => v.toFixed(2)).join(" ")).join("L") + "Z").join("");
  const cls = name => name === "Serbia" ? "home" : name === "Kosovo" ? "home disputed" : "";
  const names = Object.keys(window.BORDERS).sort((a, b) => cls(a).length - cls(b).length);
  box.innerHTML = `<div class="map"><svg role="group" aria-label="Mapa stanica" preserveAspectRatio="xMidYMid meet">
      ${names.map(n => `<path class="${cls(n)}" d="${path(window.BORDERS[n])}"/>`).join("")}<g id="dots"></g><g id="labels" aria-hidden="true"></g></svg>
    <div class="zoom"><button type="button" class="btn" data-zoom="0.6" aria-label="Uvećaj">+</button>
      <button type="button" class="btn" data-zoom="1.67" aria-label="Umanji">−</button>
      <button type="button" class="btn" data-home aria-label="Cela Srbija">⌂</button></div></div>`;
  const svg = box.querySelector("svg"), dots = box.querySelector("#dots"), labels = box.querySelector("#labels");
  let view = { ...HOME }, groups = [], picked = null;

  // koliko jedinica mape staje u jedan piksel ekrana
  const unit = () => Math.max(view.w / (svg.clientWidth || 1), view.h / (svg.clientHeight || 1));
  function apply() {
    svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
    const u = unit();
    dots.querySelectorAll("circle").forEach((c, i) => c.setAttribute("r", (groups[i].some(s => s.tickets) ? 6 : 4.5) * u));
    // nazivi: prvo izabrana pa najkoriscenije, bez preklapanja
    const taken = [], out = [];
    const order = groups.map((g, i) => ({ g, i })).sort((a, b) => (b.g === picked) - (a.g === picked) || b.g[0].tickets - a.g[0].tickets);
    for (const { g } of order) {
      const [x, y] = g.at, name = g[0].name, w = (name.length * 7.2 + 10) * u, h = 16 * u;
      if (x < view.x - w || x > view.x + view.w || y < view.y || y > view.y + view.h) continue;
      const r = [x + 7 * u, y - h / 2, x + 7 * u + w, y + h / 2];
      if (taken.some(t => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1])) continue;
      taken.push(r);
      out.push(`<text x="${r[0]}" y="${y + 4 * u}" font-size="${12.5 * u}">${esc(name)}</text>`);
    }
    labels.innerHTML = out.join("");
  }
  function zoom(f, cx = view.x + view.w / 2, cy = view.y + view.h / 2) {
    const w = Math.min(HOME.w * 3, Math.max(HOME.w / 60, view.w * f)), k = w / view.w;
    view = { x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k, w, h: view.h * k };
    apply();
  }
  const toMap = e => new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());

  function pick(g) {
    picked = g;
    dots.querySelectorAll("circle").forEach((c, i) => c.classList.toggle("on", groups[i] === g));
    apply();
    onPick(g);
  }

  svg.addEventListener("wheel", e => { e.preventDefault(); const p = toMap(e); zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) / 200), p.x, p.y); }, { passive: false });
  // jedan prst/mis pomera, dva prsta zumiraju
  const pointers = new Map();
  let moved = 0;
  svg.addEventListener("pointerdown", e => { if (!pointers.size) moved = 0; pointers.set(e.pointerId, e); });
  svg.addEventListener("pointermove", e => {
    const old = pointers.get(e.pointerId);
    if (!old) return;
    const u = unit(), dx = e.clientX - old.clientX, dy = e.clientY - old.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    if (moved < 5) return;
    if (!svg.hasPointerCapture(e.pointerId)) { svg.setPointerCapture(e.pointerId); svg.classList.add("drag"); }
    const other = [...pointers.values()].find(p => p.pointerId !== e.pointerId);
    pointers.set(e.pointerId, e);
    if (other) {
      const dist = p => Math.hypot(p.clientX - other.clientX, p.clientY - other.clientY) || 1;
      const mid = toMap({ clientX: (e.clientX + other.clientX) / 2, clientY: (e.clientY + other.clientY) / 2 });
      zoom(dist(old) / dist(e), mid.x, mid.y);
    } else {
      view.x -= dx * u;
      view.y -= dy * u;
      apply();
    }
  });
  const release = e => { pointers.delete(e.pointerId); svg.classList.remove("drag"); };
  svg.addEventListener("pointerup", release);
  svg.addEventListener("pointercancel", release);
  svg.addEventListener("click", e => { const i = e.target.dataset.i; if (i !== undefined && moved < 5) pick(groups[i]); });
  svg.addEventListener("keydown", e => {
    if ((e.key === "Enter" || e.key === " ") && e.target.dataset.i !== undefined) { e.preventDefault(); pick(groups[e.target.dataset.i]); }
  });
  box.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (b?.dataset.zoom) zoom(Number(b.dataset.zoom));
    else if (b) { view = { ...HOME }; apply(); }
  });

  return {
    show(list) {
      // vise stanica ume da ima iste koordinate (npr. sve pancevacke) -> jedna tacka
      const at = new Map();
      for (const s of list.filter(located)) {
        const key = s.lat + "," + s.lon;
        if (!at.has(key)) at.set(key, Object.assign([], { at: project(s.lon, s.lat) }));
        at.get(key).push(s);
      }
      groups = [...at.values()];
      groups.forEach(g => g.sort((a, b) => b.tickets - a.tickets || compare(a.name, b.name)));
      groups.sort((a, b) => a[0].tickets - b[0].tickets);     // koriscene se crtaju preko ostalih
      dots.innerHTML = groups.map((g, i) => `<circle class="dot ${dotClass(g.find(s => !s.in_catalog) || g[0])} ${g[0].coord_precision}" cx="${g.at[0]}" cy="${g.at[1]}"
        data-i="${i}" tabindex="0" role="button" aria-label="${esc(g.map(s => s.name).join(", "))}"><title>${esc(g.map(s => s.name).join(", "))}</title></circle>`).join("");
      picked = null;
      onPick(null);
      apply();
    },
    focus(id) {
      const g = groups.find(x => x.some(s => s.id === id));
      if (!g) return;
      const w = HOME.w / 7, h = HOME.h / 7;
      view = { x: g.at[0] - w / 2, y: g.at[1] - h / 2, w, h };
      pick(g);
    },
    redraw: apply,
  };
}

// ---------- mala mapa jedne relacije, priblizena na nju: krajnje stanice velike, usputne male, spojene pravim linijama
let bordersPath = "";
function relationMap(o) {
  const { ids, source } = relationPath(o), W = innerWidth < 700 ? 330 : 480, H = W * .75, PAD = 48;   // na telefonu manja, da slova ostanu citljiva
  const all = ids.map(id => stations.get(id)), ends = [all[0], all[all.length - 1]];
  const lost = ends.filter(s => !located(s));
  if (lost.length) return `<p class="muted">Nema mape, jer nemamo koordinate za: ${esc(lost.map(s => station(s.id)).join(", "))}.</p>`;
  const list = all.filter(located), raw = list.map(s => project(s.lon, s.lat));
  const range = i => [Math.min(...raw.map(p => p[i])), Math.max(...raw.map(p => p[i]))];
  const [x0, x1] = range(0), [y0, y1] = range(1);
  const k = Math.min((W - 2 * PAD) / Math.max(x1 - x0, 5), (H - 2 * PAD) / Math.max(y1 - y0, 5));   // 5 jedinica = oko 5,5 km
  const tx = W / 2 - k * (x0 + x1) / 2, ty = H / 2 - k * (y0 + y1) / 2;
  const points = raw.map(([x, y]) => [x * k + tx, y * k + ty]);
  const last = list.length - 1, isEnd = i => i === 0 || i === last;

  // nazivi: krajnje stanice uvek, usputne samo gde ima mesta; ne idu preko tacaka ni linije
  const around = ([x, y], r) => [x - r, y - r, x + r, y + r];
  const taken = points.map((p, i) => around(p, isEnd(i) ? 10 : 4));
  points.slice(1).forEach(([x, y], i) => {
    const [px, py] = points[i], n = Math.ceil(Math.hypot(x - px, y - py) / 5);
    for (let j = 1; j < n; j++) taken.push(around([px + (x - px) * j / n, py + (y - py) * j / n], 2));
  });
  const labels = [0, last, ...list.keys()].filter((i, n) => n < 2 || !isEnd(i)).map(i => {
    const [x, y] = points[i], end = isEnd(i), name = station(list[i].id), size = end ? 16 : 11;
    const w = name.length * size * .58 + 4, gap = end ? 13 : 6, h = size * 1.2;
    const spots = [[x + gap, y - h / 2], [x - gap - w, y - h / 2], [x - w / 2, y - gap - h], [x - w / 2, y + gap],
      [x + gap * .7, y - gap * .7 - h], [x + gap * .7, y + gap * .7], [x - gap * .7 - w, y - gap * .7 - h], [x - gap * .7 - w, y + gap * .7]].map(([a, b]) => [a, b, a + w, b + h]);
    const inside = r => r[0] > 2 && r[2] < W - 2 && r[1] > 2 && r[3] < H - 2;
    const free = r => inside(r) && !taken.some(t => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1]);
    const r = spots.find(free) || (end && (spots.find(inside) || spots[0]));
    if (!r) return "";
    taken.push(r);
    return `<text class="${end ? "end" : ""}" x="${(r[0] + 2).toFixed(1)}" y="${(r[1] + size * .95).toFixed(1)}" font-size="${size}">${esc(name)}</text>`;
  });
  const dot = i => `<circle class="${isEnd(i) ? "end" : "stop"}" cx="${points[i][0].toFixed(1)}" cy="${points[i][1].toFixed(1)}" r="${isEnd(i) ? 9 : 3.5}"><title>${esc(station(list[i].id))}</title></circle>`;
  bordersPath ||= Object.values(window.BORDERS).flat().map(r => "M" + r.map(p => project(...p).map(v => v.toFixed(2)).join(" ")).join("L") + "Z").join("");
  const note = { own: "", known: "Pretplatna karta nema svoj voz, pa su usputne stanice sa poznate trase između ove dve stanice. ",
    none: "Trasa nije poznata, pa su spojene samo krajnje stanice. " }[source];
  return `<figure class="relation ${o.kind}-map"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Mapa relacije ${station(ends[0].id)} – ${station(ends[1].id)}`)}">
      <path class="border" d="${bordersPath}" transform="translate(${tx} ${ty}) scale(${k})"/>
      <polyline class="${source === "none" ? "guess" : ""}" points="${points.map(p => p.map(v => v.toFixed(1)).join(",")).join(" ")}"/>
      ${list.map((_, i) => isEnd(i) ? "" : dot(i)).join("")}${dot(0)}${dot(last)}${labels.join("")}</svg>
    <figcaption class="muted">${note}Linija spaja stanice pravo i ne prati prugu.</figcaption></figure>`;
}

// ---------- stanice
function pickedHtml(g) {
  if (!g) return `<p class="muted">Klikni na tačku za podatke o stanici. Točkić ili dva prsta zumiraju, prevlačenje pomera mapu.</p>`;
  const s = g[0];
  return `<div class="card">${g.map(x => `<div><strong>${esc(x.name)}</strong> <span class="muted">šifra ${x.id} · naših karata: ${x.tickets}</span> ${stationMarks(x)}</div>`).join("")}
    <div class="muted">Položaj: ${PRECISION[s.coord_precision]} · ${s.lat.toFixed(5)}, ${s.lon.toFixed(5)} ·
      <a href="https://www.openstreetmap.org/?mlat=${s.lat}&mlon=${s.lon}#map=15/${s.lat}/${s.lon}" target="_blank" rel="noopener noreferrer">Otvori na OpenStreetMap</a></div></div>`;
}

function showStations() {
  const legend = (cls, text) => `<span><svg viewBox="0 0 14 14" aria-hidden="true"><circle class="dot ${cls}" cx="7" cy="7" r="5.5"/></svg>${text}</span>`;
  const count = p => D.stations.filter(s => s.coord_precision === p).length;
  app.innerHTML = `<h1>Stanice</h1>
    <form class="filters">
      <label>Naziv ili šifra<input type="search" name="q" autocomplete="off"></label>
      <label>Vrsta<select name="kind">${options([["home", "Domaće"], ["int", "Međunarodne"]], "Sve")}</select></label>
      <label>Prikaži<select name="only">${options([["used", "Samo sa naših karata"], ["missing", "Bez koordinata"], ["extra", "Nisu u katalogu"]], "Sve stanice")}</select></label>
    </form>
    <p class="muted" id="count" aria-live="polite"></p>
    <div class="tabs" role="tablist" aria-label="Prikaz stanica">
      <button type="button" role="tab" id="tab-map" aria-controls="map">Mapa</button>
      <button type="button" role="tab" id="tab-list" aria-controls="list">Lista</button></div>
    <div id="map" role="tabpanel" aria-labelledby="tab-map"><div id="canvas"></div><div id="picked" aria-live="polite"></div>
      <div class="legend">${legend("used station", "Na našim kartama")}${legend("unused station", "Ostale")}${legend("extra station", "Nije u katalogu (Novi Beograd)")}</div>
      <div class="legend">${legend("used station", `Tačna stanica (${count("station")})`)}${legend("used place", `Samo mesto (${count("place")})`)}${legend("used manual", `Ručno uneto (${count("manual")})`)}${legend("used estimate", `Procena (${count("estimate")})`)}</div>
      <p class="muted">Koordinate: <a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">GeoNames</a> (CC BY 4.0). Granice: Natural Earth.</p></div>
    <div id="list" role="tabpanel" aria-labelledby="tab-list"></div>`;
  const $ = s => app.querySelector(s), form = $("form");
  const map = makeMap($("#canvas"), g => { $("#picked").innerHTML = pickedHtml(g); });
  const showList = makeTable($("#list"), [
    { key: "name", label: "Naziv", value: s => s.name, html: s => `<strong>${esc(s.name)}</strong>` },
    { key: "id", label: "Šifra", num: true, value: s => s.id, html: s => s.id },
    { key: "int", label: "Vrsta", value: s => Number(!!s.international), html: s => s.international ? "Međunarodna" : "Domaća" },
    { key: "tickets", label: "Naših karata", num: true, desc: true, value: s => s.tickets, html: s => s.tickets },
    { key: "precision", label: "Položaj", value: s => PRECISION[s.coord_precision] || "", html: s => PRECISION[s.coord_precision] || "–" },
    { key: "marks", label: "Oznake", html: stationMarks },
    { key: "more", label: "", html: s => located(s) ? `<button type="button" class="btn" data-station="${s.id}">Na mapi</button>` : "" },
  ], { sort: "tickets", desc: true, empty: "Nema stanica za ove filtere." });
  const draw = () => {
    const f = readForm(form), q = plain(f.q.trim());
    const rows = D.stations.filter(s => (plain(s.name).includes(q) || String(s.id).startsWith(q)) &&
      (!f.kind || !!s.international === (f.kind === "int")) &&
      (!f.only || { used: s.tickets > 0, missing: !located(s), extra: !s.in_catalog }[f.only]));
    const off = rows.filter(s => !located(s)).length;
    $("#count").textContent = `Pronađeno stanica: ${rows.length}` + (off ? `, od toga bez koordinata: ${off}` : "");
    map.show(rows);
    showList(rows);
  };
  const openTab = makeTabs(name => { if (name === "map") map.redraw(); });
  $("#list").addEventListener("click", e => {
    const b = e.target.closest("[data-station]");
    if (!b) return;
    openTab("map");
    map.focus(Number(b.dataset.station));
    $("#tab-map").focus();
  });
  onFilter(form, draw);
  draw();
  openTab("map");
}
