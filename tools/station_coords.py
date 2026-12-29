"""Trazi koordinate stanica u GeoNames bazi -> reference/station_coords.json. Pokrece se samo kad stignu nove stanice.

    1) sa https://download.geonames.org/export/dump/ skini i raspakuj RS, XK, BA, ME, HU i AT u jedan folder
    2) python tools/station_coords.py FOLDER_SA_GEONAMES

precision:  station  = bas ta zeleznicka stanica
            place    = mesto (grad/selo) u kom je stanica
            estimate = procena po vremenu voznje izmedju susednih stanica na trasi
            manual   = rucno nasao vlasnik (Google mape), provereno prema susednim stanicama
Stanice kojima mesto nije pouzdano nadjeno NISU u fajlu. Podaci: GeoNames, CC BY 4.0.
"""
import json, math, pathlib, re, sys, unicodedata
from collections import Counter, defaultdict

ROOT = pathlib.Path(__file__).resolve().parents[1]
COUNTRY = {1062: "ME", 1155: "HU", 1181: "AT"}      # prefiks medjunarodne sifre
KIND = {0: "station", 1: "place", 2: "place"}

# Naziv u katalogu -> naziv u GeoNames, kad se razlikuju
ALIAS = {
    12022: "Kosovska Mitrovica", 12117: "Donje Jarinje", 12219: "Stalać", 12503: "Trubarevo", 12514: "Supovac",
    12517: "Cerovo", 13204: "Resnik Kragujevački", 13311: "Sikirica-Ratare", 13405: "Lapovo", 13406: "Lapovo",
    13504: "Lozovik", 13506: "Krnjevo", 14003: "Niš", 14304: "Slatina", 14305: "Bor", 14406: "Krivelj",
    14409: "Krivelj", 14411: "Vlaole", 14551: "Ljubicevski Raj", 15112: "Gornje Leskovice", 15151: "Užice",
    15204: "Barajevo", 15406: "Sopot", 16013: "Belgrade", 16014: "Strelište", 16052: "Belgrade Centre",
    16053: "Belgrade", 16054: "Vukov Spomenik", 16319: "Zvornik", 16513: "Kukujevci", 16805: "Karlovački Vinogradi",
    16870: "Novi Sad", 21001: "Pančevo", 21101: "Vojlovica", 22001: "Pančevo", 22508: "Banatsko Miloševo Polje",
    23305: "Vrbas", 23307: "Lovćenac", 23405: "Mali Iđoš", 23706: "Subotica", 24402: "Novi Sad",
    115501024: "Budapest", 115501131: "Tatabánya", 115501289: "Győr", 115510017: "Budapest",
    115516261: "Kiskőrös", 115517673: "Röszke",
}
PICK = {12021: 786745, 21101: 784285}      # rucno izabran GeoNames id: Pridvorica kod Socanice, Vojlovica
# U GeoNames postoji samo istoimeno mesto na drugom kraju zemlje (provereno prema susednim stanicama)
WRONG = {12019, 12116, 14303, 14405, 15103, 15118, 15201, 15722}

# Uneo vlasnik. Nisu prihvacene, jer su daleko od stanica sa susednim siframa:
#   12019 Plandiste (sifra je kod Zvecana; poslato banatsko, pa 43.0297, 20.9069 = 7 km istocno od Ibarske pruge)
#   15118 Raca (sifra je kod Pozege; poslata Kosanicka, pa 43.9406, 19.5311 = Tara, 20 km od najblize stanice)
MANUAL = {
    12116: (43.50125, 20.63066), 13011: (43.85502, 20.10505), 13209: (44.00474, 20.90731), 13602: (44.64522, 20.95266), 14022: (43.89422, 22.29061),
    14303: (44.03362, 22.21364), 14405: (44.18753, 22.01571), 14412: (44.21542, 22.02061), 14413: (44.10129, 22.07975),
    15201: (44.65643, 20.47289), 24405: (46.02563, 19.46754),
}


def norm(s):
    s = s.lower().replace("đ", "dj").replace("ð", "dj").replace("_", " ")
    s = "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.combining(c))
    s = re.sub(r"\(.*?\)|zeleznic\w* stanic\w*|zeleznc\w* stanica|zelenicka stanica|railroad station|railway station"
               r"|stacioni hekurudhor i|stajaliste|stajali\.|\bstanica\b|\bpostaja\b|\bstation\b", " ", s)
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def km(a, b):
    return math.hypot((a["lat"] - b["lat"]) * 111, (a["lon"] - b["lon"]) * 79)


def load_geonames(folder):
    out = defaultdict(dict)
    for cc in ("RS", "XK", "BA", "ME", "HU", "AT"):
        for line in open(pathlib.Path(folder) / f"{cc}.txt", encoding="utf-8"):
            r = line.rstrip("\n").split("\t")
            if r[7] in ("RSTN", "RSTP"): rank = 0
            elif r[6] == "P": rank = 1
            elif r[6] in "LTVS" and cc in ("RS", "XK"): rank = 2
            else: continue
            for name in {norm(x) for x in [r[1], r[2], *r[3].split(",")]} - {""}:
                out[name][r[0]] = {"rank": rank, "lat": float(r[4]), "lon": float(r[5]), "name": r[1],
                                   "pop": int(r[14] or 0), "id": int(r[0]), "cc": cc}
    return out


def neighbours(ids, routes):
    """Susedi: uzastopne stanice na trasi, i bliske sifre (sifre idu redom duz pruge)."""
    adj = defaultdict(set)
    for a in ids:
        for b in ids:
            if a != b and a // 100 == b // 100 and abs(a - b) <= 4 and max(a % 100, b % 100) < 50:
                adj[a].add(b)
    for r in routes:
        s = [x["station"] for x in r["stops"]]
        for a, b in zip(s, s[1:]):
            adj[a].add(b); adj[b].add(a)
    return adj


def choose(cands, adj):
    """Kad isto ime postoji na vise mesta, bira se ono najblize susednim stanicama."""
    best = {}
    for i, c in cands.items():
        top = [x for x in c if x["rank"] == min(y["rank"] for y in c)]
        if len(top) == 1: best[i] = top[0]
    for _ in range(12):
        def score(i, x):
            d = sorted(km(x, best[j]) for j in adj[i] if j in best)[:3]
            size = min(5, math.log10(x["pop"] + 1)) if x["rank"] == 1 else 0
            return (sum(d) / len(d) if d else 0) + 7 * x["rank"] - size
        new = {i: min(c, key=lambda x: score(i, x)) for i, c in cands.items() if c}
        if new == best: break
        best = new
    return best


def estimates(coords, routes):
    minutes = lambda t: int(t[:2]) * 60 + int(t[3:])
    out = {}
    for r in routes:
        stops = r["stops"]
        for k, s in enumerate(stops):
            if s["station"] in coords or s["station"] in out: continue
            prev = next((x for x in reversed(stops[:k]) if x["station"] in coords), None)
            nxt = next((x for x in stops[k + 1:] if x["station"] in coords), None)
            if not prev or not nxt: continue
            total = (minutes(nxt["arr"]) - minutes(prev["dep"])) % 1440
            f = ((minutes(s["arr"]) - minutes(prev["dep"])) % 1440) / total if total else .5
            a, b = coords[prev["station"]], coords[nxt["station"]]
            out[s["station"]] = {"lat": round(a["lat"] + f * (b["lat"] - a["lat"]), 5),
                                 "lon": round(a["lon"] + f * (b["lon"] - a["lon"]), 5),
                                 "precision": "estimate", "geonames_id": None, "geonames_name": None}
    return out


def main(folder):
    load = lambda n: json.loads((ROOT / "data" / n).read_text(encoding="utf-8"))
    stations, routes, geo = load("stations.json"), load("routes.json"), load_geonames(folder)
    cands = {}
    for s in stations:
        i = s["id"]
        ok = lambda x: x["cc"] == COUNTRY[i // 100000] if i > 99999 else x["cc"] in ("RS", "XK", "BA")
        c = [x for x in geo[norm(s["name"])].values() if ok(x)]
        if i in ALIAS and not any(x["rank"] == 0 for x in c):
            c = [x for x in geo[norm(ALIAS[i])].values() if ok(x)]
        if i in PICK:
            c = [x for g in geo.values() for x in g.values() if x["id"] == PICK[i]][:1]
        cands[i] = [] if i in WRONG else c
    best = choose(cands, neighbours([i for i in cands if i < 100000], routes))
    coords = {i: {"lat": x["lat"], "lon": x["lon"], "precision": KIND[x["rank"]],
                  "geonames_id": x["id"], "geonames_name": x["name"]} for i, x in best.items()}
    coords.update({i: {"lat": lat, "lon": lon, "precision": "manual", "geonames_id": None, "geonames_name": None}
                   for i, (lat, lon) in MANUAL.items()})
    coords.update(estimates(coords, routes))
    lines = [f'  "{i}": {json.dumps(coords[i], ensure_ascii=False)}' for i in sorted(coords)]
    (ROOT / "reference" / "station_coords.json").write_text("{\n" + ",\n".join(lines) + "\n}\n", encoding="utf-8")
    print(Counter(c["precision"] for c in coords.values()))
    print("Bez koordinata:", ", ".join(f"{s['name']} ({s['id']})" for s in stations if s["id"] not in coords))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
