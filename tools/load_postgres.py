"""Upis parsiranih porudzbina u PostgreSQL. Bezbedno za ponovno pokretanje.

    pip install "psycopg[binary]"
    psql "$DATABASE_URL" -f db/schema.sql
    psql "$DATABASE_URL" -f db/seed.sql        # stanice i povlastice
    python load_postgres.py response.json "$DATABASE_URL"
"""
import json
import sys

import psycopg
from psycopg.types.json import Jsonb

from srbvoz_parser import Order, ParseResult, _i, _lower_keys, _s, parse_response


def _upsert(cur, table: str, keys: dict, values: dict | None = None) -> None:
    """Imena tabela/kolona su konstante iz ovog fajla; vrednosti idu kao parametri."""
    row = {**keys, **(values or {})}
    action = ("UPDATE SET " + ", ".join(f"{c} = EXCLUDED.{c}" for c in values)) if values else "NOTHING"
    cur.execute(f"INSERT INTO {table} ({', '.join(row)}) VALUES ({', '.join(['%s'] * len(row))}) "
                f"ON CONFLICT ({', '.join(keys)}) DO {action}", list(row.values()))


def _insert(cur, table: str, row: dict) -> None:
    cur.execute(f"INSERT INTO {table} ({', '.join(row)}) VALUES ({', '.join(['%s'] * len(row))})",
                list(row.values()))


def _route_id(cur, train) -> int | None:
    if not train.stops:
        return None
    cur.execute("INSERT INTO train_routes (train_id, route_hash) VALUES (%s, %s) "
                "ON CONFLICT DO NOTHING RETURNING id", (train.id, train.route_hash))
    if row := cur.fetchone():
        cur.executemany("INSERT INTO train_route_stops VALUES (%s, %s, %s, %s, %s)",
                        [(row[0], s.seq, s.station.id, s.arrival, s.departure) for s in train.stops])
        return row[0]
    cur.execute("SELECT id FROM train_routes WHERE train_id = %s AND route_hash = %s",
                (train.id, train.route_hash))
    return cur.fetchone()[0]


def _passenger_id(cur, account_id: int, p) -> int:
    """Putnik = legitimacija, inace tacno ime (db/schema.sql: passengers_by_document / _by_name)."""
    conflict = ("(account_id, document_no) WHERE document_no IS NOT NULL" if p.document_no
                else "(account_id, full_name) WHERE document_no IS NULL")
    cur.execute("INSERT INTO passengers (account_id, kind, full_name, document_no) VALUES (%s, %s, %s, %s) "
                f"ON CONFLICT {conflict} DO UPDATE SET full_name = EXCLUDED.full_name RETURNING id",
                (account_id, p.kind, p.name, p.document_no))
    return cur.fetchone()[0]


def save_order(cur, o: Order) -> None:
    # polja koja parser ne izdvaja, a cuvamo ih (u uzorku su uglavnom ista ili prazna)
    etk = o.raw["etkartadata"]
    etk = _lower_keys(json.loads(etk) if isinstance(etk, str) else etk)

    # 1) sifarnici
    stations = [o.from_station, o.to_station, o.relation.from_station, o.relation.to_station]
    stations += [s.station for l in o.legs if l.train for s in l.train.stops]
    for sid, name in sorted({s.id: s.name for s in stations}.items()):
        # DO NOTHING: katalog iz seed.sql je merodavan, ovde se dodaju samo stanice kojih u njemu nema
        cur.execute("INSERT INTO stations (id, name) VALUES (%s, %s) ON CONFLICT DO NOTHING", (sid, name))
    _upsert(cur, "relations", {"id": o.relation.id}, {
        "from_station_id": o.relation.from_station.id, "to_station_id": o.relation.to_station.id})
    _upsert(cur, "accounts", {"id": o.user_id})

    # 2) porudzbina; detalji se brisu pa upisuju ponovo, pa je ponovni uvoz bezbedan
    _upsert(cur, "orders", {"order_id": o.order_id}, {
        "seq_no": o.seq_no, "account_id": o.user_id, "kind": o.kind, "purchased_at": o.purchased_at,
        "status_code": o.status_code, "total": o.total, "is_return": o.is_return, "via": o.via,
        "travel_class": o.travel_class, "valid_from": o.valid_from, "valid_to": o.valid_to,
        "from_station_id": o.from_station.id, "to_station_id": o.to_station.id,
        "relation_id": o.relation.id, "relation_km": o.relation.km,
        "passenger_count": o.passenger_count, "eur_rate": o.eur_rate,
        "with_register": o.with_register, "hash": _s(o.raw.get("hash")), "client_uuid": o.client_uuid, "device_id": o.device_id,
        "os": o.os, "app_version": o.app_version, "source": o.source, "warnings": o.warnings})
    for t in ("order_legs", "order_passes", "order_passengers"):
        cur.execute(f"DELETE FROM {t} WHERE order_id = %s", (o.order_id,))

    # 3) voznje ili pretplatna
    for l in o.legs:
        voz = etk["vozdata"].get("voz" if l.leg_no == 1 else "vozp")
        voz = voz if isinstance(voz, dict) else {}
        route_id = None
        if t := l.train:
            _upsert(cur, "trains", {"id": t.id}, {
                "number": t.number, "type": t.type, "rank_id": t.rank_id, "is_soko": t.is_soko,
                "has_reservation": t.has_reservation, "offer": t.offer})
            route_id = _route_id(cur, t)
        _insert(cur, "order_legs", {
            "order_id": o.order_id, "leg_no": l.leg_no, "relation_id": l.relation_id,
            "train_id": t.id if t else None, "route_id": route_id, "train_number": l.train_number,
            "travel_date": l.travel_date, "travel_class": l.travel_class, "departure": l.departure,
            "arrival": l.arrival, "full_price": l.full_price, "note": l.note,
            "free_seats_1st": l.free_seats_1st, "free_seats_2nd": l.free_seats_2nd,
            "note_en": _s(voz.get("napomenae")), "price_type": _i(voz.get("vrsta_cene")),
            "traffic_type": _s(voz.get("vrsta_saobracaja")), "single_ticket": _i(voz.get("pojedinacna_karta")),
            "accompanied_car": _i(voz.get("praceniauto")), "couchette": _i(voz.get("kusetpostelja")),
            "reservation_flag": _i(voz.get("rezervacija_da_ne"))})
    if p := o.pass_info:
        _upsert(cur, "pass_categories", {"id": p.category_id}, {"name": p.category_name})
        _upsert(cur, "pass_products", {"code": p.product_code},
                {"name": p.product_name, "validity_type_id": p.validity_type_id})
        _upsert(cur, "pass_tiers", {"id": p.tier_id},
                {"rank_id": p.tier_rank, "name": p.tier_name, "trains": p.tier_trains})
        _insert(cur, "order_passes", {
            "order_id": o.order_id, "product_code": p.product_code, "category_id": p.category_id,
            "tier_id": p.tier_id, "ic_km": p.ic_km, "has_transfer": p.has_transfer,
            "reservation_possible": p.reservation_possible,
            "can_choose_start": bool(etk["pretplatnakarta"]["dtcenemes"].get("promeni_vazi_od"))})

    # 4) putnici i cene
    for p in o.passengers:
        if p.discount_code is not None:
            cur.execute("INSERT INTO discounts (code, name) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                        (p.discount_code, f"Nepoznata povlastica {p.discount_code}"))
        _insert(cur, "order_passengers", {
            "order_id": o.order_id, "passenger_no": p.no,
            "passenger_id": _passenger_id(cur, o.user_id, p), "discount_code": p.discount_code,
            "full_name": p.name, "birth_date": p.birth_date})
        for n, c in enumerate(p.prices, 1):
            _insert(cur, "order_prices", {
                "order_id": o.order_id, "passenger_no": p.no, "item_no": n, "leg_no": c.leg_no,
                "base": c.base, "supplement": c.supplement, "reservation": c.reservation,
                "other": c.other, "total": c.total})

    # 5) original, sa raspakovanim etkartadata da moze da se pretrazuje
    raw = dict(o.raw)
    if isinstance(raw.get("etkartadata"), str):
        raw["etkartadata"] = json.loads(raw["etkartadata"])
    cur.execute("INSERT INTO order_raw (order_id, payload) VALUES (%s, %s) ON CONFLICT (order_id) "
                "DO UPDATE SET payload = EXCLUDED.payload, fetched_at = now()", (o.order_id, Jsonb(raw)))


def save(conn, result: ParseResult) -> None:
    """Sve ili nista. Od najstarije ka najnovijoj, da sifarnici zadrze najsvezije vrednosti."""
    with conn.transaction(), conn.cursor() as cur:
        for o in sorted(result.orders, key=lambda x: x.purchased_at):
            save_order(cur, o)
        # totalOrders vazi za ceo odgovor = jedan nalog po pozivu
        for aid in {o.user_id for o in result.orders}:
            cur.execute("UPDATE accounts SET total_orders = %s WHERE id = %s",
                        (result.total_reported, aid))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    with open(sys.argv[1], "rb") as f:
        res = parse_response(f.read())
    with psycopg.connect(sys.argv[2]) as c:
        save(c, res)
    print(f"Upisano: {len(res.orders)}, gresaka: {len(res.errors)}")
    for err in res.errors:
        print(err)
