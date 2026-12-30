#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
tools/fetch_orders.py — povlacenje naloga (ID_USER) sa API-ja istorije karata.

Jedan zahtev po nalogu: pageNumber=1, pageSize=PAGE_SIZE.
Odgovor je { "totalOrders": N, "orders": [...] }.
Ako je totalOrders veci od broja uzetih karata, nalog NIJE pokupljen do kraja ->
na kraju se ispise koji su nepotpuni i gotov blok koji se kopira u PODESAVANJA za
sledece pustanje (da povuce ostatak).

Bez spoljnih zavisnosti (samo standardna biblioteka). Pokretanje:

    python tools/fetch_orders.py

Podesavanja su dole u sekciji PODESAVANJA. Mogu i preko env promenljivih, zgodno
za probu bez diranja koda (SRBVOZ_API, SRBVOZ_FIRST, SRBVOZ_LAST, SRBVOZ_PAGESIZE,
SRBVOZ_USERS, SRBVOZ_OUT, SRBVOZ_SAVE, SRBVOZ_PAUSE). Token/cookie se upisuju u kod.

Izlazni kod procesa: 0 ako nije bilo crvenih gresaka, inace 1.
"""
import json
import os
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


def _env(name, default):
    v = os.environ.get(name)
    return v if v not in (None, "") else default


# ============================== PODESAVANJA ==============================
# SAMO adresa do GetPagedOrders, BEZ "?" i parametara — ID_USER/pageNumber/pageSize
# dodaje skripta. (Ako ipak nalepis ceo link sa parametrima, skripta ih sama ocisti.)
BASE_URL   = _env("SRBVOZ_API", "https://webapi1.srbvoz.rs/eKarta/api/user/GetPagedOrders")
_u = urllib.parse.urlsplit(BASE_URL)
BASE_URL = urllib.parse.urlunsplit((_u.scheme, _u.netloc, _u.path, "", "")) or BASE_URL
FIRST_USER = int(_env("SRBVOZ_FIRST", "378795"))   # prvi ID_USER u opsegu
LAST_USER  = int(_env("SRBVOZ_LAST",  "378795"))   # poslednji ID_USER u opsegu
PAGE_SIZE  = int(_env("SRBVOZ_PAGESIZE", "100"))    # koliko karata po nalogu (pageSize)

# Ako lista NIJE prazna, povlace se SAMO ovi nalozi (opseg FIRST..LAST se ignorise).
# Ovde nalepi blok koji skripta ispise na kraju, za povlacenje nepotpunih.
USERS = [int(x) for x in _env("SRBVOZ_USERS", "").replace(" ", "").split(",") if x]

OUT_DIR     = _env("SRBVOZ_OUT", "samples")        # gde se snimaju fajlovi
SAVE_MODE   = _env("SRBVOZ_SAVE", "per_user")      # "per_user" (orders_<id>.json) | "single"
SINGLE_FILE = "orders_all.json"                    # samo za SAVE_MODE="single"
# ---- PRIJAVA: nalepi vrednosti OVDE, izmedju navodnika (bez fajlova) ----------
# API se prijavljuje preko kolacica (Cookie) koji ima dva polja: auth_token i
# refresh_token. Nalepi njihove vrednosti ispod.
# PAZI: ovo je deo koda koji git prati. Ako ga komitujes, vrednosti odu u istoriju
# repoa — pa ih vrati na "" pre commit-a ili ne komituj ovaj fajl.
AUTH_TOKEN    = ""   # vrednost polja auth_token,    npr. "7C3z0OG7XTXXz_Ua..."
REFRESH_TOKEN = ""   # vrednost polja refresh_token, npr. "eyJhbGciOi..."
COOKIE        = ""   # (opciono) ceo "Cookie" red iz browsera umesto gornja dva polja
# ------------------------------------------------------------------------------

# --- AUTOMATSKA OBNOVA TOKENA (kad auth_token istekne / server vrati 401) ------
# Ako server sam produzava token (Set-Cookie u odgovoru), skripta to vec hvata i
# nista ne moras. Ovo je za slucaj kad ipak dobijes 401: tada skripta pozove
# refresh adresu sa refresh_token-om, dobije nov auth_token i ponovi taj nalog.
# Popuni iz F12 -> Network (zahtev koji obnavlja token). Prazno = bez auto-obnove.
REFRESH_URL        = _env("SRBVOZ_REFRESH_URL", "https://webapi1.srbvoz.rs/eKarta/api/auth/refresh")
REFRESH_METHOD     = _env("SRBVOZ_REFRESH_METHOD", "POST")   # "POST" ili "GET"
REFRESH_SEND       = _env("SRBVOZ_REFRESH_SEND", "cookie")   # json | form | query | cookie (srbvoz: cookie)
REFRESH_FIELD      = _env("SRBVOZ_REFRESH_FIELD", "refresh_token")   # ime polja koje se salje
REFRESH_TOKEN_PATH = _env("SRBVOZ_REFRESH_TOKEN_PATH", "auth_token") # gde je nov token u odgovoru
# Kad token ne valja i NE MOZE da se obnovi: True = zaustavi (ne trosi ceo niz na
# 401), ispise blok za nastavak; False = preskoci taj nalog i nastavi dalje.
STOP_ON_TOKEN      = _env("SRBVOZ_STOP_ON_TOKEN", "1") not in ("0", "false", "False")
# ------------------------------------------------------------------------------

PAUSE       = float(_env("SRBVOZ_PAUSE", "0.3"))   # pauza (sekunde) izmedju zahteva
PAGE_NUMBER = 1                                     # uvek prva strana
TIMEOUT     = 30                                    # timeout jednog zahteva (s)
NET_RETRIES = 1                                     # koliko puta ponoviti na mreznoj gresci
# ========================================================================

HEADERS = {
    # stari Microsoft Edge (EdgeHTML 18, Windows 10)
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/64.0.3282.140 Safari/537.36 Edge/18.18363",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "sr-RS,sr;q=0.9,en;q=0.8",
    "Connection": "keep-alive",
    "Origin": "https://webapi1.srbvoz.rs",
    "Referer": "https://webapi1.srbvoz.rs/eKarta/app/",
    # Dodatna zaglavlja koja mozes ukljuciti po potrebi (odkomentarisi):
    # "X-Requested-With": "XMLHttpRequest",
    # "Cookie": "...",                 # ako je prijava preko kolacica
    # NAPOMENA: namerno NE saljemo "Accept-Encoding: gzip", da ne moramo rucno da
    # raspakujemo odgovor. Ako ga dodas, moras sam da dekompresujes telo.
}
# Cookie se sklapa od polja auth_token i refresh_token (ili se uzme ceo COOKIE red)
if not COOKIE:
    _parts = []
    if AUTH_TOKEN:
        _parts.append("auth_token=" + AUTH_TOKEN)
    if REFRESH_TOKEN:
        _parts.append("refresh_token=" + REFRESH_TOKEN)
    COOKIE = "; ".join(_parts)
if not COOKIE:
    print("UPOZORENJE: nije postavljen AUTH_TOKEN/REFRESH_TOKEN (ni COOKIE) u kodu. "
          "Ako API trazi prijavu, dobices TOKEN(10).", file=sys.stderr)


def parse_cookie(s):
    jar = {}
    for part in s.split(";"):
        part = part.strip()
        if "=" in part:
            k, v = part.split("=", 1)
            jar[k.strip()] = v.strip()
    return jar


# Tekuci kolacici. Azuriraju se iz Set-Cookie (ako server produzava token) i pri obnovi.
COOKIE_JAR = parse_cookie(COOKIE)


def cookie_header():
    return "; ".join(f"{k}={v}" for k, v in COOKIE_JAR.items())


def update_from_set_cookie(resp):
    """Ako odgovor donese nove kolacice (Set-Cookie), zapamti ih za sledece zahteve."""
    try:
        raws = resp.headers.get_all("Set-Cookie") or []
    except Exception:
        raws = []
    for sc in raws:
        first = sc.split(";", 1)[0]
        if "=" in first:
            k, v = first.split("=", 1)
            k, v = k.strip(), v.strip()
            if v and v.lower() not in ("deleted", "null"):
                COOKIE_JAR[k] = v


def dig(obj, path):
    """Izvuci string iz ugnjezdenog JSON-a po putanji 'a.b.c'."""
    for key in path.split("."):
        if isinstance(obj, dict) and key in obj:
            obj = obj[key]
        else:
            return None
    return obj if isinstance(obj, str) else None


def try_refresh():
    """Obnovi auth_token preko refresh_token. Vraca (uspeh, razlog)."""
    rt = COOKIE_JAR.get("refresh_token") or REFRESH_TOKEN
    if not REFRESH_URL:
        return False, "REFRESH_URL nije postavljen (popuni ga iz F12 → Network)"
    if not rt:
        return False, "nema refresh_token"
    old = COOKIE_JAR.get("auth_token")
    try:
        headers = {k: v for k, v in HEADERS.items()}
        if COOKIE_JAR:
            headers["Cookie"] = cookie_header()
        data, url = None, REFRESH_URL
        if REFRESH_SEND == "json":
            headers["Content-Type"] = "application/json"
            data = json.dumps({REFRESH_FIELD: rt}).encode()
        elif REFRESH_SEND == "form":
            headers["Content-Type"] = "application/x-www-form-urlencoded"
            data = urllib.parse.urlencode({REFRESH_FIELD: rt}).encode()
        elif REFRESH_SEND == "query":
            url += ("&" if "?" in url else "?") + urllib.parse.urlencode({REFRESH_FIELD: rt})
        elif REFRESH_SEND == "cookie":
            # refresh_token ide kao kolacic, telo je prazan JSON {} (kao u browseru)
            headers["Cookie"] = REFRESH_FIELD + "=" + rt
            headers["Content-Type"] = "application/json;charset=UTF-8"
            data = b"{}"
        req = urllib.request.Request(url, data=data, headers=headers, method=REFRESH_METHOD)
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            raw = r.read().decode("utf-8", "replace")
            update_from_set_cookie(r)
    except urllib.error.HTTPError as e:
        return False, f"refresh adresa vratila HTTP {e.code}"
    except Exception as e:
        return False, f"greška pri obnovi: {e}"
    try:
        new = dig(json.loads(raw), REFRESH_TOKEN_PATH)
    except Exception:
        new = None
    if new:
        COOKIE_JAR["auth_token"] = new
    if COOKIE_JAR.get("auth_token") and COOKIE_JAR.get("auth_token") != old:
        return True, "ok"
    return False, f"u odgovoru nema novog tokena na putanji '{REFRESH_TOKEN_PATH}'"

# nas status: (sifra, kod, boja)   boja: g=zeleno, y=zuto, r=crveno
S_ALL   = ("OK_SVE",            0, "g")   # uzete sve karte naloga
S_PART  = ("NEPOTPUNO",         1, "y")   # ima jos karata nego sto smo uzeli
S_EMPTY = ("NEMA_KARATA",       2, "y")   # totalOrders 0 / prazno
S_AUTH  = ("TOKEN",            10, "r")   # 401/403
S_PATH  = ("PUTANJA",          11, "r")   # 404
S_RATE  = ("PREVISE_ZAHTEVA",  12, "r")   # 429
S_HTTP  = ("HTTP_GRESKA",      13, "r")   # ostali HTTP kodovi
S_NET   = ("MREZA",            14, "r")   # nema veze / timeout
S_JSON  = ("JSON",             15, "r")   # odgovor nije JSON
S_SHAPE = ("FORMAT",           16, "r")   # nedostaje totalOrders/orders
GOOD = (S_ALL, S_PART, S_EMPTY)

USE_COLOR = sys.stdout.isatty() and os.environ.get("NO_COLOR") is None


def paint(boja, s):
    if not USE_COLOR:
        return s
    code = {"g": "32", "y": "33", "r": "31"}.get(boja, "0")
    return f"\033[1;{code}m{s}\033[0m"


def fetch_one(user, page_size, allow_refresh=True):
    """Jedan zahtev za jedan nalog. Vraca dict sa 'status' i detaljima."""
    q = urllib.parse.urlencode({"ID_USER": user, "pageNumber": PAGE_NUMBER, "pageSize": page_size})
    url = f"{BASE_URL}?{q}"
    raw = http = None
    for attempt in range(NET_RETRIES + 1):
        headers = {k: v for k, v in HEADERS.items()}
        if COOKIE_JAR:
            headers["Cookie"] = cookie_header()
        req = urllib.request.Request(url, headers=headers, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                raw = r.read().decode("utf-8", "replace")
                http = getattr(r, "status", None) or r.getcode()
                update_from_set_cookie(r)          # server mozda produzava token
            break
        except urllib.error.HTTPError as e:
            http = e.code
            if http in (401, 403):
                # token istekao -> probaj obnovu pa ponovi taj nalog jednom
                if allow_refresh:
                    ok, why = try_refresh()
                    if ok:
                        res = fetch_one(user, page_size, allow_refresh=False)
                        res["refreshed"] = True
                        return res
                    return dict(status=S_AUTH, http=http, note="token istekao; obnova nije uspela — " + why, url=url)
                return dict(status=S_AUTH, http=http, note="i posle obnove 401 (nov token ne prolazi)", url=url)
            if http == 404:
                return dict(status=S_PATH, http=http, note="loša putanja ili URL (404)", url=url)
            if http == 429:
                return dict(status=S_RATE, http=http, note="previše zahteva — povećaj PAUSE", url=url)
            return dict(status=S_HTTP, http=http, note=f"server vratio HTTP {http}", url=url)
        except (urllib.error.URLError, socket.timeout) as e:
            reason = getattr(e, "reason", e)
            if attempt < NET_RETRIES:
                time.sleep(1.5 * (attempt + 1))
                continue
            return dict(status=S_NET, http=0, note=f"nema veze / timeout: {reason}", url=url)

    try:
        data = json.loads(raw)
    except Exception as e:
        return dict(status=S_JSON, http=http, note=f"odgovor nije JSON ({e}); možda login stranica ili pogrešna putanja", url=url)
    if not isinstance(data, dict) or "totalOrders" not in data or "orders" not in data:
        return dict(status=S_SHAPE, http=http, note="u odgovoru nedostaje totalOrders ili orders", url=url)

    try:
        total = int(data["totalOrders"])
    except (TypeError, ValueError):
        total = 0
    orders = data["orders"] if isinstance(data["orders"], list) else []
    got = len(orders)
    if total <= 0 or got == 0:
        st = S_EMPTY
    elif got >= total:
        st = S_ALL
    else:
        st = S_PART
    return dict(status=st, http=http, got=got, total=total, url=url, raw=raw)


def save_per_user(user, raw):
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.join(OUT_DIR, f"orders_{user}.json")
    with open(path, "w", encoding="utf-8") as f:
        f.write(raw)
    return path


def main():
    if SAVE_MODE not in ("per_user", "single"):
        print(paint("r", f"SAVE_MODE mora biti 'per_user' ili 'single', a ne {SAVE_MODE!r}."))
        return 2
    if USERS:
        targets = USERS
        opseg = f"lista ({len(targets)} naloga)"
    else:
        if FIRST_USER > LAST_USER:
            print(paint("r", "FIRST_USER je veci od LAST_USER — nema sta da se povlaci."))
            return 2
        targets = list(range(FIRST_USER, LAST_USER + 1))
        opseg = f"{FIRST_USER}..{LAST_USER} ({len(targets)} naloga)"

    print(f"API:      {BASE_URL}")
    print(f"Nalozi:   {opseg}")
    print(f"pageSize: {PAGE_SIZE} · snimanje: {SAVE_MODE} -> {OUT_DIR}/")
    print("-" * 64)

    tally = {}            # sifra statusa -> broj
    incomplete = []       # (user, got, total)
    remaining = []        # nalozi koje nismo stigli (npr. zaustavljeno zbog tokena)
    single_store = {}
    saved_tickets = saved_files = done = 0

    try:
        for idx, user in enumerate(targets):
            res = fetch_one(user, PAGE_SIZE)
            sif, kod, boja = res["status"]
            tally[sif] = tally.get(sif, 0) + 1
            done += 1

            if res["status"] in GOOD:
                got, total = res.get("got", 0), res.get("total", 0)
                if res["status"] is S_ALL:
                    msg = f"✓ USPESNO — uzeto {got} od {total} karata"
                elif res["status"] is S_PART:
                    msg = f"⚠ NEPOTPUNO — uzeto {got} od {total} · fali {total - got} · treba pageSize ≥ {total}"
                    incomplete.append((user, got, total))
                else:
                    msg = f"⚠ NEMA KARATA — totalOrders {total}"
                extra = f" · HTTP {res['http']} · status {sif}({kod})"
                if res.get("refreshed"):
                    extra += " · token obnovljen"
                if res["status"] in (S_ALL, S_PART):          # EMPTY se ne snima
                    if SAVE_MODE == "per_user":
                        extra += " · " + save_per_user(user, res["raw"])
                        saved_files += 1
                    else:
                        single_store[str(user)] = json.loads(res["raw"])
                    saved_tickets += got
                print(paint(boja, f"[{user}] {msg}") + extra)
            else:
                print(paint(boja, f"[{user}] ✗ GRESKA {sif} — {res['note']}")
                      + f" · HTTP {res['http']} · status {sif}({kod})")
                if res["status"] is S_AUTH and STOP_ON_TOKEN:
                    remaining = list(targets[idx:])     # ovaj nalog + sve posle njega
                    print(paint("r", "Zaustavljam: token ne valja i nije mogao da se obnovi. "
                                      "Ostatak NIJE povučen — stavi svež token (ili REFRESH_URL) pa pokreni blok ispod."))
                    break

            if PAUSE and idx + 1 < len(targets):
                time.sleep(PAUSE)
    except KeyboardInterrupt:
        print("\n" + paint("y", f"Prekinuto rucno. Obradjeno {done}/{len(targets)}. Rezime za dosadasnje:"))

    if SAVE_MODE == "single" and single_store:
        os.makedirs(OUT_DIR, exist_ok=True)
        p = os.path.join(OUT_DIR, SINGLE_FILE)
        with open(p, "w", encoding="utf-8") as f:
            json.dump(single_store, f, ensure_ascii=False, indent=2)
        saved_files = 1
        print(f"\nSvi nalozi u jednom fajlu: {p}")

    greske = sum(n for s, n in tally.items() if s not in (x[0] for x in GOOD))
    print("\n" + "=" * 64)
    print("REZIME")
    print("  " + paint("g", f"potpuno (zeleno):   {tally.get(S_ALL[0], 0)}"))
    print("  " + paint("y", f"nepotpuno (zuto):   {tally.get(S_PART[0], 0)}"))
    print("  " + paint("y", f"bez karata (zuto):  {tally.get(S_EMPTY[0], 0)}"))
    print("  " + paint("r", f"greske (crveno):    {greske}"))
    for s in (S_AUTH, S_PATH, S_RATE, S_HTTP, S_NET, S_JSON, S_SHAPE):
        if tally.get(s[0]):
            print(f"      - {s[0]}({s[1]}): {tally[s[0]]}")
    print(f"  karata sacuvano: {saved_tickets} · fajlova: {saved_files}")

    if incomplete:
        print("\n" + paint("y", f"NEPOTPUNI NALOZI ({len(incomplete)}) — nije uzeto sve:"))
        for user, got, total in incomplete:
            print(paint("y", f"  {user}: uzeto {got} / {total}  → treba pageSize ≥ {total}"))
    if remaining:
        print("\n" + paint("r", f"NEPOVUČENO zbog isteklog tokena: {len(remaining)} naloga "
                                 f"(počev od {remaining[0]})."))

    # jedinstvena lista za nastavak: nepotpuni + oni koje nismo stigli
    retry, _seen = [], set()
    for u in [x[0] for x in incomplete] + remaining:
        if u not in _seen:
            _seen.add(u)
            retry.append(u)
    if retry:
        need = max([PAGE_SIZE] + [t for _, _, t in incomplete])
        ids = ", ".join(str(u) for u in retry)
        snippet = (
            "# ===== kopiraj u PODESAVANJA pa pokreni ponovo (povlaci ostatak) =====\n"
            f"USERS = [{ids}]\n"
            f"PAGE_SIZE = {need}\n"
            "# ====================================================================="
        )
        print("\n" + snippet + "\n")
        try:
            os.makedirs(OUT_DIR, exist_ok=True)
            rp = os.path.join(OUT_DIR, "_retry.py")
            with open(rp, "w", encoding="utf-8") as f:
                f.write(snippet + "\n")
            print(f"(sacuvano i u {rp}, da se ne izgubi)")
        except OSError:
            pass
    elif done:
        print("\n" + paint("g", "Svi obradjeni nalozi su pokupljeni do kraja."))

    return 1 if greske else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except BrokenPipeError:        # npr. kad se izlaz provuce kroz `head` / `less`
        try:
            sys.stdout.close()
        finally:
            os._exit(0)
