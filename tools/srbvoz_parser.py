"""Parser za odgovor API-ja sa istorijom kupljenih karata (Srbija Voz).

Nema spoljnih zavisnosti (na Windows-u: pip install tzdata).

    from srbvoz_parser import parse_response
    result = parse_response(response_text)      # str, bytes ili dict
    result.orders, result.errors, result.to_dict()

    python srbvoz_parser.py response.json           # citljiv prikaz
    python srbvoz_parser.py response.json --json    # normalizovan JSON
"""
from __future__ import annotations

import argparse
import dataclasses
import hashlib
import json
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, time
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Europe/Belgrade")

STATUS_PAID = 1  # placena=1; placena=9 je verovatno neuspelo placanje (nepotvrdjeno)
DOG_DISCOUNT = 54  # povlastica PAS


# ---------------------------------------------------------------- modeli
@dataclass
class Station:
    id: int
    name: str


@dataclass
class Relation:
    """Tarifna relacija. Kod pretplatnih NIJE nuzno isto sto i od/do porudzbine."""
    id: int
    from_station: Station
    to_station: Station
    km: int | None


@dataclass
class Stop:
    seq: int
    station: Station
    arrival: time
    departure: time


@dataclass
class Train:
    id: int
    number: int
    type: str | None  # Re, REx, IR, IC; nekad prazno
    rank_id: int | None
    is_soko: bool
    has_reservation: bool
    offer: str | None  # npr. ABvIRW
    stops: list[Stop]

    @property
    def route_hash(self) -> str:
        """Isti voz moze imati vise varijanti trase; hash razlikuje varijante."""
        s = "|".join(f"{x.seq},{x.station.id},{x.arrival:%H:%M},{x.departure:%H:%M}"
                     for x in self.stops)
        return hashlib.sha256(s.encode()).hexdigest()


@dataclass
class Leg:
    """Jedna voznja: 1 = odlazak, 2 = povratak."""
    leg_no: int
    relation_id: int
    travel_date: date | None
    train_number: int
    travel_class: int
    departure: time | None
    arrival: time | None
    train: Train | None
    full_price: Decimal | None  # cena bez povlastice
    free_seats_1st: int | None
    free_seats_2nd: int | None
    note: str | None            # napomena o vozu, npr. dani nevoženja


@dataclass
class Price:
    leg_no: int  # 0 = pretplatna (cena vazi za oba smera)
    base: Decimal  # cenao
    supplement: Decimal  # cenad
    reservation: Decimal  # cenar
    other: Decimal  # cenab - znacenje nepoznato, u uzorku uvek 0
    total: Decimal  # cenau


@dataclass
class Passenger:
    no: int
    kind: str  # person | dog
    name: str
    birth_date: date | None
    document_no: str | None
    discount_code: int | None
    prices: list[Price]


@dataclass
class PassInfo:
    product_code: int  # 96 mesecna, 97 = 15 dana, 98 = 7 dana
    product_name: str
    validity_type_id: int
    category_id: int
    category_name: str
    tier_id: int  # 1 = samo Re, 3 = IC/IR/REx/Re
    tier_rank: int
    tier_name: str
    tier_trains: str
    price: Decimal
    ic_km: int | None
    has_transfer: bool
    reservation_possible: bool


@dataclass
class Order:
    order_id: str
    seq_no: int
    user_id: int
    kind: str  # single | pass
    purchased_at: datetime
    status_code: int
    is_paid: bool
    total: Decimal
    is_return: bool
    via: int
    travel_class: int
    valid_from: date
    valid_to: date
    from_station: Station
    to_station: Station
    relation: Relation
    passenger_count: int
    passengers: list[Passenger]
    legs: list[Leg]
    pass_info: PassInfo | None
    eur_rate: Decimal | None
    with_register: int | None
    client_uuid: str | None
    device_id: str | None
    os: str | None
    app_version: str | None
    source: str | None
    warnings: list[str] = field(default_factory=list)
    raw: dict = field(default_factory=dict, repr=False)


@dataclass
class ParseResult:
    total_reported: int
    orders: list[Order]
    errors: list[dict]

    def to_dict(self, include_raw: bool = False) -> dict:
        d = dataclasses.asdict(self)
        if not include_raw:
            for o in d["orders"]:
                o.pop("raw")
        return d

    def to_json(self, include_raw: bool = False) -> str:
        return json.dumps(self.to_dict(include_raw), ensure_ascii=False,
                          indent=2, default=_json_default)


# ---------------------------------------------------------------- pomocne
def _json_default(v: Any) -> Any:
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, time):
        return v.strftime("%H:%M")
    if isinstance(v, Decimal):
        return int(v) if v == v.to_integral_value() else float(v)
    raise TypeError(type(v))


def _lower_keys(v: Any) -> Any:
    """iD_USER, vremE_POLASKAA... -> mala slova, da nas ne zanima cudan casing."""
    if isinstance(v, dict):
        return {k.lower(): _lower_keys(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_lower_keys(x) for x in v]
    return v


def _s(v: Any) -> str | None:
    """Trim + sabijanje razmaka; prazan string -> None."""
    return (" ".join(str(v).split()) or None) if v is not None else None


def _i(v: Any) -> int | None:
    v = _s(v)
    return int(float(v)) if v is not None else None


def _money(v: Any) -> Decimal:
    return Decimal(_s(v) or "0")


def _time(v: Any) -> time | None:
    v = _s(v)
    return datetime.strptime(v, "%H:%M").time() if v else None


def _date(v: Any) -> date | None:
    v = _s(v)
    if not v:
        return None
    if v[2:3] in "-.":  # 25-11-2002 / 24.12.2026
        return datetime.strptime(v[:10].replace(".", "-"), "%d-%m-%Y").date()
    return date.fromisoformat(v[:10])


# Kljucevi koje poznajemo. Sve van ovoga -> upozorenje, da se primeti promena API-ja.
_KNOWN = {
    "order": """id_user order_id orbr hash datum_kupovine id_relacije od do smer via vazi_od
        vazi_do voza razreda vreme_polaskaa vreme_dolaskaa id_relacijer vozr razredr
        vreme_polaskar vreme_dolaskar broj_putnika kurs_dinara_za_evro ukupna_cena placena
        etkartadata with_register uuid izvor rownum""",
    "etkartadata": """app_version mozevisacena device_id smer uneseneleg os putnici cenasmer1
        cenasmer2 mogucarezervacija sifraod sifrado pretplatnakarta ukupnacena vozdata""",
    "putnik": "datumrodjenja imeprezime idleg sifrapovlastice cenaa cenap",
    "cena": "cenab cenad cenao cenar cenau tiprez",
    "vozdata": "datum1 voz razred brojputnika datum2 vozp razredp cenauk",
    "voz": """br_slobodnih_mesta bsm_r1 bsm_r2 brvoz praceniauto cenau kusetpostelja
        datum_dolaska sifra_povlastice relkm idrel idvoz ms_slobodnamesta soko nazivdo nazivod
        nazivvoz ponuda vrsta_cene rang rezervacioni_sistem ettrasavoza dosifra odsifra
        pojedinacna_karta vrsta_saobracaja trajanje_putovanja vremed vremep rangs cenao cenad
        cenab cenar tiprez br_slobodnih_mesta12 napomena napomenae etcvjson cenrez
        rezervacija_da_ne""",
    "pretplatnakarta": """mozevisacena kategorija km_za_ic_ir_rex dtrelacija mogucarezervacija
        dtcenemes mpresedanjedane""",
    "dtcenemes": """id_kategorije opis_kategorije promeni_vazi_od sifra_povlastice smer opis cena
        id_rang_pretplatne_karte rang_opis id_tipmesecne opis_rangvoza vaziod vazido
        id_vazenja_mesecne""",
}
_KNOWN = {k: frozenset(v.split()) for k, v in _KNOWN.items()}
_KNOWN["dtrelacija"] = _KNOWN["voz"]


def _check_keys(kind: str, obj: dict, warnings: list[str]) -> None:
    for k in sorted(obj.keys() - _KNOWN[kind]):
        w = f"unknown_field: {kind}.{k}"
        if w not in warnings:
            warnings.append(w)


# ---------------------------------------------------------------- parsiranje
def _train(v: dict) -> Train:
    stops = [Stop(int(s["rb"]), Station(int(s["sifra_stanice"]), _s(s["naziv_stanice"]) or ""),
                  _time(s["vreme_dolaska"]), _time(s["vreme_polaska"]))
             for s in v.get("ettrasavoza") or []]
    stops.sort(key=lambda s: s.seq)
    return Train(int(v["idvoz"]), int(v["brvoz"]), _s(v.get("nazivvoz")), _i(v.get("rang")),
                 bool(v.get("soko")), bool(v.get("rezervacioni_sistem")), _s(v.get("ponuda")), stops)


def _relation(v: dict) -> Relation:
    return Relation(int(v["idrel"]), Station(int(v["odsifra"]), _s(v["nazivod"]) or ""),
                    Station(int(v["dosifra"]), _s(v["nazivdo"]) or ""), _i(v.get("relkm")))


def _leg(no: int, o: dict, vd: dict, warn: list[str]) -> Leg:
    """Povratak (no=2) se u uzorku nikad ne javlja; podrzan je prema zaglavlju."""
    sfx = "a" if no == 1 else "r"
    voz = vd.get("voz" if no == 1 else "vozp")
    voz = voz if isinstance(voz, dict) else None
    if voz:
        _check_keys("voz", voz, warn)
    dep = _time(o["vreme_polaska" + sfx])
    if voz and dep != _time(voz.get("vremep")):
        warn.append(f"departure_mismatch: leg {no}")
    travel_date = _date(o["vazi_od"]) if no == 1 else _date(vd.get("datum2"))
    has_seats = bool(voz and voz.get("rezervacioni_sistem")) or bool(voz and _i(voz.get("br_slobodnih_mesta")))
    return Leg(
        no, int(o["id_relacije" if no == 1 else "id_relacijer"]), travel_date,
        int(o["voz" + sfx]), int(o["razred" + sfx]), dep, _time(o["vreme_dolaska" + sfx]),
        _train(voz) if voz else None, _money(voz["cenau"]) if voz else None,
        _i(voz.get("bsm_r1")) if has_seats else None,  # 0 bez sistema mesta != "puno"
        _i(voz.get("bsm_r2")) if has_seats else None,
        _s(voz.get("napomena")) if voz else None)


def _passenger(no: int, p: dict, purchased: date, warn: list[str]) -> Passenger:
    _check_keys("putnik", p, warn)
    prices = []
    # cenaa = pojedinacna, cenap = pretplatna (ili povratni smer kad nije pretplatna)
    for key in ("cenaa", "cenap"):
        for c in p.get(key) or []:
            _check_keys("cena", c, warn)
            pr = Price(1 if key == "cenaa" else 2, _money(c.get("cenao")), _money(c.get("cenad")),
                       _money(c.get("cenar")), _money(c.get("cenab")), _money(c.get("cenau")))
            if pr.base + pr.supplement + pr.reservation + pr.other != pr.total:
                warn.append(f"price_parts_mismatch: passenger {no}")
            prices.append(pr)
    name, birth, code = _s(p.get("imeprezime")) or "", _date(p.get("datumrodjenja")), _i(p.get("sifrapovlastice"))
    dog = code == DOG_DISCOUNT or name.upper() == "PAS"
    # za psa aplikacija upisuje datum kupovine kao "datum rodjenja"
    return Passenger(no, "dog" if dog else "person", name, None if dog else birth,
                     _s(p.get("idleg")), code, prices)


def _pass(p: dict, warn: list[str]) -> PassInfo:
    _check_keys("pretplatnakarta", p, warn)
    c = p["dtcenemes"]
    _check_keys("dtcenemes", c, warn)
    return PassInfo(
        int(c["sifra_povlastice"]), _s(c["opis"]) or "", int(c["id_vazenja_mesecne"]),
        int(c["id_kategorije"]), _s(c["opis_kategorije"]) or "",
        int(c["id_tipmesecne"]), int(c["id_rang_pretplatne_karte"]),
        _s(c["opis_rangvoza"]) or "", _s(c["rang_opis"]) or "", _money(c["cena"]),
        _i(p.get("km_za_ic_ir_rex")), bool(p.get("mpresedanjedane")), bool(p.get("mogucarezervacija")))


def parse_order(raw: dict) -> Order:
    o, warn = _lower_keys(raw), []
    _check_keys("order", o, warn)
    e = o["etkartadata"]
    e = _lower_keys(json.loads(e) if isinstance(e, str) else e)  # JSON unutar JSON-a
    _check_keys("etkartadata", e, warn)
    vd = e["vozdata"]
    _check_keys("vozdata", vd, warn)

    # Vremena su lokalna (Beograd), bez oznake zone
    purchased = datetime.fromisoformat(o["datum_kupovine"]).replace(tzinfo=TZ)
    pretplatna = e.get("pretplatnakarta")
    total = _money(o["ukupna_cena"])
    legs: list[Leg] = []
    if pretplatna:
        pass_info = _pass(pretplatna, warn)
        rels = pretplatna["dtrelacija"]
        if len(rels) != 1:
            warn.append(f"relation_count: {len(rels)}")
        _check_keys("dtrelacija", rels[0], warn)
        relation = _relation(rels[0])
        if pass_info.price != total:
            warn.append("pass_price_mismatch")
    else:
        pass_info = None
        relation = _relation(vd["voz"])
        legs.append(_leg(1, o, vd, warn))
        if o["vozr"]:
            legs.append(_leg(2, o, vd, warn))

    frm = Station(int(e["sifraod"]["sifra"]), _s(e["sifraod"]["naziv"]) or "")
    to = Station(int(e["sifrado"]["sifra"]), _s(e["sifrado"]["naziv"]) or "")
    passengers = [_passenger(n, p, purchased.date(), warn) for n, p in enumerate(e["putnici"], 1)]
    if pass_info:
        for p in passengers:
            for pr in p.prices:
                pr.leg_no = 0

    # --- provere doslednosti
    if (frm.id, to.id) != (o["od"], o["do"]):
        warn.append("station_mismatch: header != etkartadata")
    if relation.id != o["id_relacije"]:
        warn.append("relation_id_mismatch")
    if (relation.from_station.id, relation.to_station.id) != (frm.id, to.id):
        warn.append(f"relation_differs: {relation.from_station.name} - {relation.to_station.name}"
                    f" ({relation.km} km)")
    if sum(pr.total for p in passengers for pr in p.prices) != total:
        warn.append("total_mismatch")
    if len(passengers) != o["broj_putnika"]:
        warn.append("passenger_count_mismatch")

    return Order(
        order_id=o["order_id"], seq_no=int(o["orbr"]), user_id=int(o["id_user"]),
        kind="pass" if pass_info else "single", purchased_at=purchased,
        status_code=int(o["placena"]), is_paid=o["placena"] == STATUS_PAID, total=total,
        is_return=int(o["smer"]) == 2, via=int(o["via"]), travel_class=int(o["razreda"]),
        # zaglavlje je merodavno; dtCeneMes.vaziod ume da ostane na datumu kupovine
        valid_from=_date(o["vazi_od"]), valid_to=_date(o["vazi_do"]),
        from_station=frm, to_station=to, relation=relation,
        passenger_count=int(o["broj_putnika"]), passengers=passengers, legs=legs,
        pass_info=pass_info, eur_rate=_money(o["kurs_dinara_za_evro"]) or None,
        with_register=_i(o.get("with_register")), client_uuid=_s(o.get("uuid")),
        device_id=_s(e.get("device_id")), os=_s(e.get("os")), app_version=_s(e.get("app_version")),
        source=_s(o.get("izvor")), warnings=warn, raw=raw)


def parse_response(payload: str | bytes | dict) -> ParseResult:
    """Jedna neispravna porudzbina ne obara ceo odgovor - zavrsi u result.errors."""
    if isinstance(payload, bytes):
        payload = payload.decode("utf-8-sig")
    data = json.loads(payload.lstrip("\ufeff")) if isinstance(payload, str) else payload
    orders, errors = [], []
    for i, raw in enumerate(data["orders"]):
        try:
            orders.append(parse_order(raw))
        except (KeyError, ValueError, TypeError, IndexError, AttributeError, ArithmeticError) as ex:
            oid = raw.get("ordeR_ID") if isinstance(raw, dict) else None
            errors.append({"index": i, "order_id": oid, "error": f"{type(ex).__name__}: {ex}"})
    total = int(data.get("totalOrders", len(data["orders"])))
    if total != len(data["orders"]):
        errors.append({"index": None, "order_id": None,
                       "error": f"totalOrders={total}, stiglo {len(data['orders'])} (paginacija?)"})
    return ParseResult(total, orders, errors)


# ---------------------------------------------------------------- prikaz
def _rsd(v: Decimal) -> str:
    return f"{v:,.0f}".replace(",", ".") + " RSD"


def format_order(o: Order) -> str:
    status = "PLAĆENO" if o.is_paid else f"NIJE PLAĆENO (status {o.status_code})"
    arrow = "⇄" if o.is_return else "→"
    out = [f"{o.order_id}  |  {o.purchased_at:%d.%m.%Y. %H:%M}  |  {_rsd(o.total)}  |  {status}",
           f"  {o.from_station.name} {arrow} {o.to_station.name}, {o.travel_class}. razred"]
    if o.pass_info:
        p = o.pass_info
        out.append(f"  {p.category_name}, {p.product_name}  |  važi {o.valid_from:%d.%m.%Y.} – {o.valid_to:%d.%m.%Y.}")
        out.append(f"  Vozovi: {p.tier_trains}")
        out.append(f"  Tarifna relacija: {o.relation.from_station.name} – {o.relation.to_station.name}, {o.relation.km} km")
    for l in o.legs:
        t = l.train
        when = f"{l.travel_date:%d.%m.%Y.} " if l.travel_date else ""
        times = f"{l.departure:%H:%M}–{l.arrival:%H:%M}" if l.departure and l.arrival else ""
        out.append(f"  Voz {(t.type or '') + ' ' if t and t.type else ''}{l.train_number}  |  {when}{times}"
                   + (f"  |  {o.relation.km} km" if l.leg_no == 1 else "")
                   + (f"  |  puna cena {_rsd(l.full_price)}" if l.full_price is not None else ""))
        if l.note:
            out.append(f"    Napomena: {l.note}")
    for p in o.passengers:
        who = "Pas" if p.kind == "dog" else p.name
        out.append(f"  Putnik: {who}, povlastica {p.discount_code}"
                   + (f", legitimacija {p.document_no}" if p.document_no else ""))
        for c in p.prices:
            parts = [(c.supplement, "dodatak"), (c.reservation, "rezervacija"), (c.other, "ostalo")]
            if any(v for v, _ in parts):
                out.append("    Cena: osnovna " + " + ".join(
                    [_rsd(c.base)] + [f"{n} {_rsd(v)}" for v, n in parts if v]))
    out += [f"  ! {w}" for w in o.warnings if not w.startswith("relation_differs")]
    return "\n".join(out)


def format_summary(r: ParseResult) -> str:
    paid = [o for o in r.orders if o.is_paid]
    months: dict[str, list[Order]] = defaultdict(list)
    for o in paid:
        months[f"{o.purchased_at:%Y-%m}"].append(o)
    out = [f"Porudžbina: {len(r.orders)}, plaćeno: {len(paid)}, ukupno: {_rsd(sum((o.total for o in paid), Decimal(0)))}"]
    for kind, label in (("pass", "Pretplatne"), ("single", "Pojedinačne")):
        x = [o for o in paid if o.kind == kind]
        out.append(f"  {label}: {len(x)}, {_rsd(sum((o.total for o in x), Decimal(0)))}")
    out.append("Po mesecima:")
    out += [f"  {m}: {len(x):>2} kom, {_rsd(sum((o.total for o in x), Decimal(0)))}" for m, x in sorted(months.items())]
    out += [f"GREŠKA [{e['index']}] {e['order_id']}: {e['error']}" for e in r.errors]
    return "\n".join(out)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("file")
    ap.add_argument("--json", action="store_true", help="normalizovan JSON umesto teksta")
    a = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    with open(a.file, "rb") as f:
        r = parse_response(f.read())
    print(r.to_json() if a.json else "\n\n".join([format_order(o) for o in r.orders] + [format_summary(r)]))


if __name__ == "__main__":
    main()
