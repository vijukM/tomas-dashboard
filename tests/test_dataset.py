import json, pathlib, shutil, subprocess, sys
import xml.etree.ElementTree as ET
ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import pytest
from srbvoz_parser import parse_response
from build_dataset import build

S = ROOT / "samples"
ORDERS = [S / f"orders_{n}.json" for n in (378790, 378795, 378798)]     # dodati nalozi ne smeju da obore testove


def test_all_orders_parse_and_totals_match():
    for f in ORDERS:
        r = parse_response(f.read_bytes())
        assert not [e for e in r.errors if e["index"] is not None], r.errors
        for o in r.orders:
            assert sum(pr.total for p in o.passengers for pr in p.prices) == o.total, o.order_id


def test_build(tmp_path):
    build(tmp_path, S / "stations.json", S / "povlastice.xml", ORDERS)
    meta = json.loads((tmp_path / "meta.json").read_text(encoding="utf-8"))
    assert meta["counts"]["accounts"] == 3
    assert meta["counts"]["profiles"] == 10
    profiles = json.loads((tmp_path / "profiles.json").read_text(encoding="utf-8"))
    names = {p["name"] for p in profiles}
    assert {"Sofia Kondrateva", "Sofia Kindrateva"} <= names     # tacno ime = poseban profil
    marija = [p for p in profiles if p["name"] == "Marija Škljarska"]
    assert len(marija) == 1 and len(marija[0]["birth_dates"]) == 7
    stations = json.loads((tmp_path / "stations.json").read_text(encoding="utf-8"))
    assert any(s["id"] == 16003 and not s["in_catalog"] for s in stations)


def test_every_reference_resolves(tmp_path):
    build(tmp_path, S / "stations.json", S / "povlastice.xml", ORDERS)
    load = lambda n: {x.get("id", x.get("code")): x for x in json.loads((tmp_path / n).read_text(encoding="utf-8"))}
    st, tr, ro, di = load("stations.json"), load("trains.json"), load("routes.json"), load("discounts.json")
    for f in (tmp_path / "accounts").glob("3*.json"):
        for o in json.loads(f.read_text(encoding="utf-8"))["orders"]:
            assert o["from_station"] in st and o["to_station"] in st
            for l in o["legs"]:
                assert l["train_id"] in tr and l["route_id"] in ro
            for p in o["passengers"]:
                assert p["discount_code"] in di


def test_samples_open_in_browser():
    for f in S.glob("*.xml"):
        ET.parse(f)                        # neispravan XML browser ne moze da prikaze


def test_station_coords(tmp_path):
    build(tmp_path, S / "stations.json", S / "povlastice.xml", ORDERS)
    stations = json.loads((tmp_path / "stations.json").read_text(encoding="utf-8"))
    located = [s for s in stations if s["lat"] is not None]
    assert len(located) == len(stations)
    for s in located:
        assert s["coord_precision"] in ("station", "place", "estimate", "manual")
        if not s["international"]:
            assert 42.2 < s["lat"] < 46.2 and 18.8 < s["lon"] < 23.0, s
    assert next(s for s in stations if s["id"] == 16003)["lat"]         # Novi Beograd


def test_app_data_matches_json(tmp_path):
    build(tmp_path, S / "stations.json", S / "povlastice.xml", ORDERS)
    text = (tmp_path / "app-data.js").read_text(encoding="utf-8")
    app = json.loads(text.removeprefix("window.DATA=").rstrip(";\n"))
    load = lambda n: json.loads((tmp_path / n).read_text(encoding="utf-8"))
    assert app["profiles"] == load("profiles.json")
    assert app["accounts"] == load("accounts/index.json")
    assert app["routes"] == load("routes.json")
    assert len(app["orders"]) == load("meta.json")["counts"]["orders"]


def test_same_order_twice_is_counted_once(tmp_path):
    build(tmp_path, S / "stations.json", S / "povlastice.xml", ORDERS + ORDERS)
    assert json.loads((tmp_path / "meta.json").read_text(encoding="utf-8"))["counts"]["orders"] == 66


@pytest.mark.skipif(not shutil.which("node"), reason="treba node")
def test_browser_parser_matches_python(tmp_path):
    build(tmp_path, S / "stations.json", S / "povlastice.xml", ORDERS)
    app = json.loads((tmp_path / "app-data.js").read_text(encoding="utf-8").removeprefix("window.DATA=").rstrip(";\n"))
    out = json.loads(subprocess.run(["node", ROOT / "tests" / "parser_check.js", tmp_path / "app-data.js", *ORDERS],
                                    capture_output=True, check=True, encoding="utf-8").stdout)
    assert out["errors"] == []
    assert sum(r["added"] for r in out["first"]) == len(app["orders"])
    assert sum(r["added"] for r in out["again"]) == 0
    for k in ("orders", "profiles", "accounts"):
        assert out["D"][k] == app[k], k
    key = lambda x: str(x.get("id", x.get("code")))
    for k in ("trains", "relations", "pass_products", "pass_tiers", "pass_categories", "discounts"):
        assert sorted(out["D"][k], key=key) == sorted(app[k], key=key), k
    no_hash = lambda rs: sorted(({**r, "hash": None} for r in rs), key=key)     # hes trase browser ne racuna
    assert no_hash(out["D"]["routes"]) == no_hash(app["routes"])
    assert {s["id"] for s in out["D"]["stations"]} == {s["id"] for s in app["stations"]}
