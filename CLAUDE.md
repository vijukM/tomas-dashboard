# srbvoz-karte — kontekst za Claude Code

Lični projekat (Miloš). Aplikacija **samo prikazuje** putnike i sve njihove relacije
(kako su putovali) iz istorije kupljenih železničkih karata. Nema upisa iz aplikacije,
nema poslovne logike: samo GET (lista, paginacija, sortiranje, filtriranje, detalji).

Za sada **nema baze**: podaci su statični JSON fajlovi u repou (`data/`), generisani
skriptom. Kasnije se verovatno prelazi na PostgreSQL (šema je već spremna u `db/`).
Podaci su test/izmišljeni, ali sadrže imena, datume rođenja i brojeve legitimacija —
**repo drži privatnim**.

## Struktura repoa

```
tools/srbvoz_parser.py   parser jednog API odgovora -> Python objekti (bez zavisnosti)
tools/build_dataset.py   API odgovori + stanice + povlastice -> data/ (statični JSON)
tools/load_postgres.py   isti parser -> PostgreSQL (za kasnije)
db/schema.sql seed.sql queries.sql   relaciona šema, šifarnici, SQL za GET endpointe
docs/FORMAT.md           opis statičnog formata u data/ (OBAVEZNO pročitaj)
docs/erd.html            interaktivni ER dijagram baze (otvori u browseru)
docs/baza.html           struktura baze po tabovima: poslednje izmene, tabele, pogledi
reference/station_coords.json   koordinate stanica (GeoNames + ručno uneto), pravi ih tools/station_coords.py
reference/borders.js     granice država za mapu (Natural Earth)
parser.js import.js      isti parser u browseru i stranica „Dodaj nalog" (dodato važi do osvežavanja);
                         dodaje se SAMO ceo nalog, nikad pojedinačna karta; za postojeći nalog samo razlika;
                         test proverava da parser.js i Python daju isti rezultat, menjaju se zajedno
index.html app.js stations.js style.css   aplikacija: čist HTML/JS, otvara se duplim klikom, čita data/app-data.js
samples/                 pravi primeri ulaza: 3 naloga, stanice, povlastice (XML)
tests/                   pytest
data/                    GENERISANO — ne menjaj ručno, pokreni build
```

Komande:
```
python tools/build_dataset.py data samples/stations.json samples/povlastice.xml samples/orders_*.json
python -m pytest -q
```

## Izvor podataka (API)

- Odgovor istorije: `{ "totalOrders": N, "orders": [...] }`, jedan odgovor = jedan nalog.
  `totalOrders` je ukupan broj na nalogu; odgovor stiže po stranama (npr. 18 ukupno, 10 u fajlu).
- Glavni sadržaj je u `etkartadata`: **JSON zapisan kao string unutar JSON-a** → parsira se dvaput.
- Ključevi imaju čudan casing (`iD_USER`, `vremE_POLASKAA`) → parser sve spušta na mala slova.
- Postoje **dva formata** `etkartadata`: noviji (sa `APP_VERSION`, `DEVICE_ID`, `OS`) i stariji
  (počinje sa `vozData`, nema uređaja, ima `rangs`, `napomena`, `br_slobodnih_mesta12`). Oba moraju da rade.
- Stanice: `GET .../stanice` → niz `{sifra, naziv, sort_order, medjunarodna}` (427 komada).
- Povlastice: `GET .../povlastice?smer=1` i `?smer=2` → .NET DataTable **XML**.
  U `samples/povlastice.xml` svaki odgovor stoji u svom `<odgovor smer="…">`, da fajl bude ispravan XML. Spajaju se u jednu
  tabelu; kolone `for_one_way`/`for_return` kažu u kom odgovoru se povlastica pojavljuje.

## Domenski model

- **Nalog** = `iD_USER`. Na nalog se uloguješ i kupuješ karte za razne ljude.
- **Profil** = osoba na nalogu. Ključ: `(nalog, legitimacija)` ako postoji legitimacija,
  inače `(nalog, TAČNO ime)`.
  - Imena se NE normalizuju (samo višak razmaka): `Elena` ≠ `Jelena`, velika ≠ mala slova,
    `Kondrateva` ≠ `Kindrateva` → različiti profili. Ovo je svesna odluka vlasnika.
  - Isto ime sa raznim datumima rođenja = jedan profil, datumi u nizu `birth_dates`.
  - Legitimacija (`idleg`) je kartica za popust; služi i kao stabilan identitet kad postoji.
  - Pas je putnik sa povlasticom 54 i imenom „PAS"; datum rođenja mu je zapravo datum kupovine → ignorisati.
- **Porudžbina** (karta): `kind = single` (pojedinačna, ima voz i vremena) ili `pass` (pretplatna:
  samo relacija i period važenja, **nema voza ni vremena** — prikazati kao „važi od–do").
- **Vožnja** (`legs[]`): samo kod pojedinačne; `leg_no` 1 = odlazak, 2 = povratak.
- Jedna porudžbina može imati više putnika (viđeno do 5); cena je po putniku.

## Zamke u podacima (ne „popravljati" bez razloga)

- `placena`: 1 = plaćeno, 9 = verovatno neuspelo plaćanje (tumačenje; javlja se kao duplikat pokušaja).
- `orbr` NIJE hronološki; ključ je `ordeR_ID`.
- Isti voz (`idvoz`) ima više varijanti trase (npr. sa/bez Novog Beograda) → trase se
  identifikuju hešom stanica+vremena.
- Ista relacija (`idrel`) ume da ima različitu kilometražu → km se čuva na porudžbini.
- Kod pretplatnih, tarifna relacija često NE odgovara stanicama na karti (npr. karta
  Novi Sad–Tošin Bunar, tarifna relacija Novi Sad–Beška). Čuvaju se oba para.
- Datum važenja: merodavno je zaglavlje (`vazI_OD/DO`); `dtCeneMes.vaziod` ume da odstupa.
- Stanica 16003 (Novi Beograd) se pojavljuje u porudžbinama, a NEMA je u katalogu stanica.
- Dve stanice imaju isti naziv „Raca" (15118, 15720) → uvek prikazuj i šifru/kontekst.
- `0` slobodnih mesta bez sistema rezervacija ≠ „puno" → čuva se `null`.

## Konvencije

- Novac: ceo broj, RSD. Vreme `"HH:MM"`, datum `"YYYY-MM-DD"`, vreme kupovine ISO sa zonom
  Europe/Belgrade (API vraća lokalno vreme bez zone).
- Šifarnici su deduplikovani; porudžbine ih referišu po id-u.
- Čuvaju se SVA polja koja mogu nositi informaciju, i ona koja su u uzorku uvek 0/prazna
  (drugi korisnici ih mogu imati). Izbacuju se samo duplikati i izračunljive vrednosti.
  `data/raw/` čuva 100% originala.
- Parser ne sme da padne na jednoj lošoj porudžbini: greška ide u `result.errors`,
  nepoznato polje u `warnings` (signal da se API promenio).

## Sledeći zadaci

1. **Repo osnova**: `.gitignore`, `requirements.txt`, CI (GitHub Actions) koji pokreće testove
   i proverava da je `data/` u skladu sa `samples/` (build + `git diff --exit-code data/`).
2. **Frontend aplikacija** (statična, čita `data/*.json`, može na GitHub Pages):
   - Lista putnika (`profiles.json`): pretraga po imenu, filter po nalogu/tipu, sort
     (ime, broj karata, potrošeno, poslednje putovanje), paginacija.
   - Lista naloga (`accounts/index.json`).
   - Detalji profila: sve njegove karte hronološki; pojedinačne sa vozom, vremenima i
     trasom (stanice između polaska i dolaska iz `routes.json`), pretplatne kao period važenja.
   - Sažetak relacija profila (svaka relacija jednom, broj karata, period, iznos).
   - Filteri: period, stanica od/do, tip karte, povlastica.
   - Uz svaku kartu („Detalji") i relaciju („Mapa") stoji mala mapa: `relationMap` u stations.js.
     Pretplatna nema voz, pa se usputne stanice uzimaju sa najduže poznate trase između te dve stanice.
   - Izgled: čist, čitljiv, radi na telefonu, svetla i tamna tema.
   - Tehnologija: **odlučeno** — čist HTML/CSS/JS, bez instalacije, build-a i servera.
   - Prva verzija je urađena (`index.html`).
3. **Generator lažnih podataka** (npr. 200 naloga) za testiranje paginacije i performansi,
   bez stvarnih imena.
4. Kasnije: učitavanje u PostgreSQL (`tools/load_postgres.py`, `db/`), pa API umesto JSON fajlova.

## Otvorena pitanja za vlasnika

- `generated_at` u `data/meta.json` menja se pri svakom build-u (šum u diff-u) — zadržati ili izbaciti?
- Da li `samples/` i `data/raw/` ostaju u repou (repo mora biti privatan) ili idu u `.gitignore`?
