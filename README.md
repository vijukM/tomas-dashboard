# srbvoz-karte

Prikaz putnika i njihovih relacija iz istorije železničkih karata.
Statični JSON podaci u `data/`, generisani iz API odgovora u `samples/`.

## Pokretanje

Otvori `index.html` duplim klikom. Ne treba server ni instalacija.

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
