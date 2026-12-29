# Format podataka (statični, za GitHub)

Za sada nema baze — svi podaci stoje kao JSON fajlovi u repou. Biće malo upisa
(dataset se generiše par puta), a mnogo čitanja (GET: lista, paginacija, sort,
filter). Zato je **sve izračunato unapred u build-u**, a ne pri svakom zahtevu.
Generiše se komandom:

```
python build_dataset.py data/ stanice.json povlastice.xml odgovor1.json [odgovor2.json ...]
```

## Raspored fajlova

```
data/
  meta.json            # verzija šeme, enum rečnici, brojači
  stations.json        # ŠIFARNICI — deljeni i deduplikovani, porudžbine ih
  discounts.json       #   referišu po id-u (ne ponavljaju se)
  trains.json
  routes.json          # varijante trase sa stanicama (ista varijanta se čuva jednom)
  relations.json
  pass_products.json  pass_tiers.json  pass_categories.json
  profiles.json        # RAVAN INDEKS svih profila -> lista putnika bez otvaranja naloga
  accounts/
    index.json         # lista naloga sa sažetkom (za prvi ekran)
    <iD_USER>.json     # jedan nalog: profili + porudžbine (referišu šifarnike)
  app-data.js          # sve gore navedeno (bez meta i raw) kao window.DATA, za index.html
  raw/
    <iD_USER>.json     # ORIGINAL odgovora -> ništa se ne gubi, može reparsiranje
```

## Kako aplikacija čita (GET, bez logike)

- **Lista putnika** (paginacija/sort/filter): učitaj `profiles.json` jednom i radi
  sve u memoriji. Mali je (jedan red po profilu).
- **Lista naloga**: `accounts/index.json`.
- **Detalji naloga / profila i sve relacije**: `accounts/<id>.json`.
- **Nazivi stanica, vozova, povlastica**: učitaj šifarnike jednom i keširaj; porudžbine
  nose samo id-eve.

## Profil

- Ključ profila = **legitimacija** ako je ima, inače **tačno ime** (u okviru naloga).
- Imena se NE "čiste" (samo višak razmaka se skida): `Elena` ≠ `Jelena`, velika ≠ mala
  slova, `Kondrateva` ≠ `Kindrateva` → to su različiti profili.
- Isto ime sa raznim datumima rođenja je **jedan** profil; svi viđeni datumi stoje u
  `birth_dates` (niz), pa se vidi da je ista osoba menjala datum.
- Legitimacija je kartica za popust; ovde je koristimo i kao stabilan identitet kad postoji.

## Stanice

- `lat`, `lon`: koordinate iz GeoNames baze (CC BY 4.0), `null` ako mesto nije pouzdano nađeno.
- `coord_precision`: `station` (baš ta stanica), `place` (grad/selo), `estimate` (procena između
  susednih stanica na trasi), `manual` (ručno našao vlasnik).
- Izvor je `reference/station_coords.json`; pravi ga `tools/station_coords.py`.

## Vrednosti

- **Novac**: ceo broj u RSD (`base + supplement + reservation + other = total`).
- **Vreme**: `"HH:MM"`. **Datum**: `"YYYY-MM-DD"`. **Vreme kupovine**: ISO sa zonom.
- JSON je kompaktan (bez razmaka) radi veličine; `meta.json` i `index.json` su
  formatirani jer se čitaju očima.

## Polja koja su sad uvek prazna/0

Zadržana su u šemi jer ih drugi korisnici mogu imati:

- Porudžbina: `eur_rate`, `with_register`, `hash`, `device_id`, `os`, `app_version`
  (stariji odgovori ih nemaju → `null`).
- Vožnja (`legs[]`): `note` (napomena o danima nevoženja — ume da bude popunjena),
  `note_en`, `price_type`, `traffic_type`, `single_ticket`, `accompanied_car`,
  `couchette`, `reservation_flag`.
- Pretplatna (`pass`): `can_choose_start` (da li kupac bira početak važenja).

Šta god da fali u normalizovanim fajlovima, **`raw/<id>.json` čuva 100% originala**,
pa se dataset uvek može ponovo izgenerisati sa više polja.

## Izbačeno (nikad se ne gubi informacija)

Samo čisti duplikati i izračunljive vrednosti: `ukupnacena`/`cenauk` (= `total`),
`trajanje_putovanja` (iz vremena), `br_slobodnih_mesta12` (iz `free_seats`),
`brojputnika`/`razred` kopije, `datum1`/`datum2`, `mS_SlobodnaMesta`, `uneseneleg`.
Sve to ionako stoji u `raw/`.

## Prelazak na bazu kasnije

Struktura odgovara relacionoj šemi (`accounts`, `passengers` (= profili), `orders`,
`order_legs`, `order_passengers`, `order_prices`, `stations`, `discounts`, `trains`,
`routes`/`train_route_stops`, `relations`, `pass_*`). `profiles.json` + `accounts/*`
se učitavaju direktno u tabele; `raw/` ide u `order_raw`.
