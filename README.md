# srbvoz-karte

Prikaz putnika i njihovih relacija iz istorije železničkih karata.
Statični JSON podaci u `data/`, generisani iz API odgovora u `samples/`.

## Pokretanje

Otvori `index.html` duplim klikom. Ne treba server ni instalacija.

## Dodavanje naloga ili karte

U aplikaciji otvori **Dodaj karte**, nalepi odgovor API-ja (ceo nalog ili jednu kartu) i klikni „Parsiraj“.
Dodato se vidi do osvežavanja stranice. Da ostane trajno: „Preuzmi JSON fajl“, stavi ga u `samples/` i
pokreni build ispod. Karta koja se javi u više fajlova računa se jednom, važi iz poslednjeg fajla.

## Ponovno generisanje podataka i testovi (samo kad se promene `samples/`)

```
pip install -r requirements.txt
python tools/build_dataset.py data samples/stations.json samples/povlastice.xml samples/orders_*.json
python -m pytest -q
```

- Format podataka: [docs/FORMAT.md](docs/FORMAT.md)
- Struktura baze (za kasnije): otvori `docs/baza.html` (tabele i izmene) ili `docs/erd.html` (dijagram veza)
- Kontekst i zadaci za Claude Code: [CLAUDE.md](CLAUDE.md)

Repo drži **privatnim**: primeri sadrže imena, datume rođenja i brojeve legitimacija.
