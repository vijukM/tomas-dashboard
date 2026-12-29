"""Pravi staticni dataset (JSON za GitHub repo) iz odgovora API-ja.

    python build_dataset.py OUT_DIR stanice.json povlastice.xml response1.json [response2.json ...]

Namena: malo upisa, staticni podaci, puno citanja (GET: paginacija/sort/filter).
Zato se sve racuna u build-u, a ne pri svakom zahtevu.

Raspored:
  OUT_DIR/
    meta.json              sema, enum recnici, brojaci
    stations.json          svi sifarnici su deljeni i deduplikovani
    discounts.json         (povlastice spojene iz smer=1 i smer=2)
    trains.json  routes.json  relations.json
    pass_products.json  pass_tiers.json  pass_categories.json
    profiles.json          ravan indeks SVIH profila -> brza lista putnika
    accounts/index.json    lista naloga sa sazetkom
    accounts/<id>.json     jedan nalog: profili + porudzbine (referisu sifarnike po id-u)
    app-data.js            sve za index.html u jednom fajlu (bez raw)
    raw/<id>.json          original odgovora -> nista se ne gubi, moze reparsiranje

Profil = (nalog, legitimacija) ako ima legitimaciju, inace (nalog, TACNO ime).
Imena se NE "ciste" (samo visak razmaka): Elena != Jelena, mala != velika slova.
Novac je ceo broj (RSD). Vreme "HH:MM", datum "YYYY-MM-DD".
"""
import json, os, pathlib, sys
import xml.etree.ElementTree as ET
from collections import OrderedDict
from datetime import datetime, timezone

from srbvoz_parser import parse_response, _s


def money(v): return None if v is None else int(v)
def iso(d):   return d.isoformat() if d else None
def hm(t):    return t.strftime("%H:%M") if t else None


def load_stations(path):
    out = {}
    for r in json.load(open(path, encoding="utf-8-sig")):
        out[r["sifra"]] = {"id": r["sifra"], "name": _s(r["naziv"]),
                           "international": bool(r["medjunarodna"]),
                           "sort_order": r["sort_order"], "in_catalog": True}
    return out


COORDS = pathlib.Path(__file__).resolve().parents[1] / "reference" / "station_coords.json"   # pravi ga station_coords.py


def add_coords(stations):
    coords = json.loads(COORDS.read_text(encoding="utf-8"))
    for s in stations.values():
        c = coords.get(str(s["id"]), {})
        s.update(lat=c.get("lat"), lon=c.get("lon"), coord_precision=c.get("precision"))


def load_discounts(path):
    out = {}
    for response in ET.parse(path).getroot().iter("odgovor"):
        smer = response.get("smer")
        for row in response.iter("dtpovlastice"):
            r = {x.tag: x.text for x in row}
            code = int(r["SIFRA_POVLASTICE"])
            d = out.setdefault(code, {
                "code": code, "source_id": int(r["ID_POVLASTICE"]), "name": _s(r["NAZIV"]),
                "percent_1st": int(r["PROCENAT_RAZ_1"]), "percent_2nd": int(r["PROCENAT_RAZ_2"]),
                "class_code": int(r["RAZRED"]), "requires_card": r["LEGITIMACIJA"] == "1",
                "for_one_way": False, "for_return": False})
            d["for_one_way"] |= smer == "1"
            d["for_return"] |= smer == "2"
    return out


def build(out_dir, stations_path, discounts_path, response_paths):
    stations = load_stations(stations_path)
    discounts = load_discounts(discounts_path)
    trains, routes, route_key = {}, {}, {}
    pass_products, pass_tiers, pass_cats, relations = {}, {}, {}, {}
    accounts = OrderedDict()
    profiles = OrderedDict()                 # (acct, key) -> profil
    raw_by_acct = OrderedDict()

    def route_ref(tr):
        if not tr.stops:
            return None
        k = (tr.id, tr.route_hash)
        if k not in route_key:
            rid = f"r{tr.id}-{sum(1 for x in route_key if x[0] == tr.id)}"
            route_key[k] = rid
            routes[rid] = {"id": rid, "train_id": tr.id, "hash": tr.route_hash,
                           "stops": [{"seq": s.seq, "station": s.station.id,
                                      "arr": hm(s.arrival), "dep": hm(s.departure)} for s in tr.stops]}
            for s in tr.stops:
                stations.setdefault(s.station.id, {"id": s.station.id, "name": s.station.name,
                                                   "international": None, "sort_order": None, "in_catalog": False})
        return route_key[k]

    def see_station(st):
        stations.setdefault(st.id, {"id": st.id, "name": st.name, "international": None,
                                    "sort_order": None, "in_catalog": False})

    for path in response_paths:
        res = parse_response(open(path, "rb").read())
        for o in res.orders:
            acct = o.user_id
            a = accounts.setdefault(acct, {"account_id": acct, "total_orders": None,
                                           "loaded_orders": 0, "orders": []})
            a["total_orders"] = res.total_reported     # vazi za ceo odgovor = jedan nalog
            a["loaded_orders"] += 1
            raw_by_acct.setdefault(acct, []).append(o.raw)

            for st in (o.from_station, o.to_station, o.relation.from_station, o.relation.to_station):
                see_station(st)
            relations.setdefault(o.relation.id, {"id": o.relation.id,
                                                 "from_station": o.relation.from_station.id,
                                                 "to_station": o.relation.to_station.id})
            rawo = json.loads(o.raw["etkartadata"])
            voz = (rawo.get("vozData") or {}).get("voz") or {}

            pax = []
            for p in o.passengers:
                leg = p.document_no or ""
                key = ("L", leg) if leg else ("N", p.name)
                pid = f"{acct}:{'leg-' + leg if leg else 'name-' + p.name}"
                prof = profiles.get((acct, key))
                if not prof:
                    prof = profiles[(acct, key)] = {
                        "id": pid, "account_id": acct, "kind": p.kind, "name": p.name,
                        "legitimacija": leg or None, "birth_dates": [],
                        "orders": set(), "trips": 0, "total_spent": 0,
                        "first_date": None, "last_date": None}
                bd = iso(p.birth_date)
                if bd and bd not in prof["birth_dates"]:
                    prof["birth_dates"].append(bd)
                prof["orders"].add(o.order_id)
                prof["trips"] += max(1, len(o.legs))
                if o.status_code == 1:
                    prof["total_spent"] += sum(money(pr.total) for pr in p.prices)
                d = iso(o.valid_from)
                prof["first_date"] = min(x for x in (prof["first_date"], d) if x)
                prof["last_date"] = max(x for x in (prof["last_date"], d) if x)
                if p.discount_code is not None:
                    discounts.setdefault(p.discount_code, {"code": p.discount_code,
                        "source_id": None, "name": f"Nepoznata povlastica {p.discount_code}",
                        "percent_1st": None, "percent_2nd": None, "class_code": None,
                        "requires_card": None, "for_one_way": None, "for_return": None})
                pax.append({"profile_id": pid, "no": p.no, "name": p.name, "birth_date": bd,
                            "legitimacija": leg or None, "discount_code": p.discount_code,
                            "prices": [{"leg": pr.leg_no, "base": money(pr.base),
                                        "supplement": money(pr.supplement),
                                        "reservation": money(pr.reservation),
                                        "other": money(pr.other), "total": money(pr.total)}
                                       for pr in p.prices]})

            legs = []
            for l in o.legs:
                t = l.train
                if t:
                    trains.setdefault(t.id, {"id": t.id, "number": t.number, "type": t.type,
                                             "rank": t.rank_id, "soko": t.is_soko,
                                             "reservation_system": t.has_reservation, "offer": t.offer})
                legs.append({
                    "leg_no": l.leg_no, "relation_id": l.relation_id,
                    "train_id": t.id if t else None, "route_id": route_ref(t) if t else None,
                    "train_number": l.train_number, "travel_date": iso(l.travel_date),
                    "class": l.travel_class, "departure": hm(l.departure), "arrival": hm(l.arrival),
                    "full_price": money(l.full_price),
                    "free_seats": {"first": l.free_seats_1st, "second": l.free_seats_2nd},
                    "note": l.note, "note_en": _s(voz.get("napomenaE")),
                    # za ova 3 korisnika uvek 0/prazno, ali cuvamo za buduce korisnike
                    "price_type": voz.get("vrsta_cene"), "traffic_type": _s(voz.get("vrsta_saobracaja")),
                    "single_ticket": voz.get("pojedinacna_karta"),
                    "accompanied_car": voz.get("praceniauto"), "couchette": voz.get("kusetpostelja"),
                    "reservation_flag": voz.get("rezervacija_DA_NE")})

            pass_obj = None
            if o.pass_info:
                pi = o.pass_info
                pass_products.setdefault(pi.product_code, {"code": pi.product_code, "name": pi.product_name,
                                                           "validity_type_id": pi.validity_type_id})
                pass_tiers.setdefault(pi.tier_id, {"id": pi.tier_id, "rank": pi.tier_rank,
                                                   "name": pi.tier_name, "trains": pi.tier_trains})
                pass_cats.setdefault(pi.category_id, {"id": pi.category_id, "name": pi.category_name})
                pre = rawo.get("pretplatnakarta") or {}
                pass_obj = {"product_code": pi.product_code, "category_id": pi.category_id,
                            "tier_id": pi.tier_id, "ic_km": pi.ic_km, "has_transfer": pi.has_transfer,
                            "reservation_possible": pi.reservation_possible,
                            "can_choose_start": bool(pre.get("dtCeneMes", {}).get("promeni_vazi_od"))}

            a["orders"].append({
                "order_id": o.order_id, "seq_no": o.seq_no, "kind": o.kind,
                "purchased_at": o.purchased_at.isoformat(), "status": o.status_code,
                "total": money(o.total), "is_return": o.is_return, "via": o.via, "class": o.travel_class,
                "valid_from": iso(o.valid_from), "valid_to": iso(o.valid_to),
                "from_station": o.from_station.id, "to_station": o.to_station.id,
                "relation_id": o.relation.id, "relation_km": o.relation.km,
                "passenger_count": o.passenger_count, "eur_rate": float(o.eur_rate) if o.eur_rate else None,
                "with_register": o.with_register, "hash": _s(o.raw.get("hash")),
                "client_uuid": o.client_uuid, "device_id": o.device_id, "os": o.os,
                "app_version": o.app_version, "source": o.source, "warnings": o.warnings,
                "passengers": pax, "legs": legs, "pass": pass_obj})

    add_coords(stations)

    # ---- profil -> izlazni oblik (set -> broj), ravan indeks i sazetak po nalogu
    acct_profiles = {}
    flat = []
    for prof in profiles.values():
        row = {k: prof[k] for k in ("id", "account_id", "kind", "name", "legitimacija",
                                    "birth_dates", "trips", "total_spent", "first_date", "last_date")}
        row["orders"] = len(prof["orders"])
        flat.append(row)
        acct_profiles.setdefault(prof["account_id"], []).append(row)
    flat.sort(key=lambda r: (r["account_id"], r["name"]))

    acc_index = []
    for a in accounts.values():
        a["profiles"] = sorted(acct_profiles.get(a["account_id"], []), key=lambda r: r["name"])
        paid = sum(o["total"] for o in a["orders"] if o["status"] == 1)
        acc_index.append({"account_id": a["account_id"], "total_orders": a["total_orders"],
                          "loaded_orders": a["loaded_orders"], "profiles": len(a["profiles"]),
                          "paid_total": paid})

    # ---- upis
    def w(name, obj, compact=True):
        os.makedirs(os.path.join(out_dir, os.path.dirname(name)), exist_ok=True)
        with open(os.path.join(out_dir, name), "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False,
                      separators=(",", ":") if compact else None, indent=None if compact else 2)

    srt = lambda d: [d[k] for k in sorted(d)]
    w("meta.json", {
        "schema_version": SCHEMA_VERSION, "generated_at": datetime.now(timezone.utc).isoformat(),
        "money": "RSD, ceo broj", "profile_rule": "legitimacija, inace tacno ime (po nalogu)",
        "enums": {
            "status": {"1": "placeno", "9": "nije placeno (neuspeo/otkazan pokusaj) — tumacenje"},
            "class": {"1": "prvi razred", "2": "drugi razred"},
            "kind": {"single": "pojedinacna", "pass": "pretplatna"},
            "leg_no": {"1": "odlazak", "2": "povratak"}},
        "counts": {"accounts": len(accounts), "profiles": len(flat), "stations": len(stations),
                   "trains": len(trains), "routes": len(routes), "relations": len(relations),
                   "discounts": len(discounts), "orders": sum(len(a["orders"]) for a in accounts.values())}},
        compact=False)
    w("stations.json", srt(stations)); w("discounts.json", srt(discounts))
    w("trains.json", srt(trains)); w("routes.json", srt(routes)); w("relations.json", srt(relations))
    w("pass_products.json", srt(pass_products)); w("pass_tiers.json", srt(pass_tiers))
    w("pass_categories.json", srt(pass_cats))
    w("profiles.json", flat)
    w("accounts/index.json", acc_index, compact=False)
    for a in accounts.values():
        w(f"accounts/{a['account_id']}.json",
          {"account_id": a["account_id"], "total_orders": a["total_orders"],
           "loaded_orders": a["loaded_orders"], "profiles": a["profiles"], "orders": a["orders"]})
    # isti podaci kao <script>, da index.html radi i duplim klikom (file:// ne dozvoljava fetch)
    app = {"stations": srt(stations), "discounts": srt(discounts), "trains": srt(trains),
           "routes": srt(routes), "relations": srt(relations), "pass_products": srt(pass_products),
           "pass_tiers": srt(pass_tiers), "pass_categories": srt(pass_cats), "profiles": flat,
           "accounts": acc_index, "orders": [o for a in accounts.values() for o in a["orders"]]}
    with open(os.path.join(out_dir, "app-data.js"), "w", encoding="utf-8") as f:
        f.write("window.DATA=" + json.dumps(app, ensure_ascii=False, separators=(",", ":")) + ";\n")
    for acct, raws in raw_by_acct.items():
        w(f"raw/{acct}.json", {"totalOrders": accounts[acct]["total_orders"], "orders": raws})
    return acc_index


SCHEMA_VERSION = 1

if __name__ == "__main__":
    if len(sys.argv) < 5:
        sys.exit(__doc__)
    build(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:])
    print("gotovo:", sys.argv[1])
