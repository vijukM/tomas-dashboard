-- PostgreSQL 14+. Iznosi su u RSD.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;     -- brza pretraga putnika po delu imena

-- ============ SIFARNICI (ponavljaju se kroz porudzbine) ============
CREATE TABLE stations (
    id                integer PRIMARY KEY,  -- sifra; naziv NIJE jedinstven (dve stanice "Raca")
    name              text NOT NULL,
    is_international  boolean NOT NULL DEFAULT false,   -- medjunarodna
    sort_order        integer NOT NULL DEFAULT 50,      -- manji broj = vise u listi
    in_catalog        boolean NOT NULL DEFAULT false,   -- false: vidjena samo u porudzbinama
    latitude          double precision,     -- iz reference/station_coords.json (GeoNames)
    longitude         double precision,
    coord_precision   text CHECK (coord_precision IN ('station', 'place', 'estimate')),
    CHECK ((latitude IS NULL) = (longitude IS NULL) AND (latitude IS NULL) = (coord_precision IS NULL))
);
CREATE INDEX ON stations (sort_order, name);

CREATE TABLE relations (
    id               integer PRIMARY KEY,   -- idrel; usmereno: A->B i B->A su dve relacije
    from_station_id  integer NOT NULL REFERENCES stations,
    to_station_id    integer NOT NULL REFERENCES stations
    -- km NIJE ovde: relacija 300975 ima 21 km pa 28 km. Cuva se na porudzbini.
);

CREATE TABLE trains (
    id               integer PRIMARY KEY,   -- idvoz
    number           integer NOT NULL,      -- brvoz, broj koji vidi putnik
    type             text,                  -- Re / REx / IR / IC; moze biti nepoznat
    rank_id          integer,
    is_soko          boolean NOT NULL,
    has_reservation  boolean NOT NULL,
    offer            text
);
CREATE INDEX ON trains (number);

-- Voz 2201 ima dve varijante trase (sa i bez stanice Novi Beograd)
CREATE TABLE train_routes (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    train_id    integer NOT NULL REFERENCES trains,
    route_hash  char(64) NOT NULL,
    UNIQUE (train_id, route_hash),
    UNIQUE (id, train_id)
);

CREATE TABLE train_route_stops (
    route_id    bigint   NOT NULL REFERENCES train_routes ON DELETE CASCADE,
    seq         smallint NOT NULL,
    station_id  integer  NOT NULL REFERENCES stations,
    arrival     time     NOT NULL,
    departure   time     NOT NULL,
    PRIMARY KEY (route_id, seq)
);

CREATE TABLE pass_categories (
    id    integer PRIMARY KEY,              -- 1 = djacka
    name  text NOT NULL
);

CREATE TABLE pass_products (
    code              integer PRIMARY KEY,  -- 96 mesecna, 97 = 15 dana, 98 = 7 dana
    name              text NOT NULL,
    validity_type_id  integer NOT NULL
);

CREATE TABLE pass_tiers (
    id       integer PRIMARY KEY,           -- 1 = samo Re, 3 = IC/IR/REx/Re
    rank_id  integer NOT NULL,
    name     text NOT NULL,
    trains   text NOT NULL
);

-- Spojeni odgovori povlastice?smer=1 i povlastice?smer=2
CREATE TABLE discounts (
    code            integer PRIMARY KEY,    -- SIFRA_POVLASTICE; na nju pokazuje putnik u porudzbini
    source_id       integer UNIQUE,         -- ID_POVLASTICE
    name            text NOT NULL,
    percent_1st     smallint NOT NULL DEFAULT 0 CHECK (percent_1st BETWEEN 0 AND 100),
    percent_2nd     smallint NOT NULL DEFAULT 0 CHECK (percent_2nd BETWEEN 0 AND 100),
    class_code      smallint,               -- RAZRED: 3 = oba razreda, 2 = samo drugi (tumacenje)
    requires_card   boolean NOT NULL DEFAULT false,     -- LEGITIMACIJA
    for_one_way     boolean NOT NULL DEFAULT false,     -- vraca je smer=1
    for_return      boolean NOT NULL DEFAULT false      -- vraca je smer=2
);

-- ============ KORISNICI ============
CREATE TABLE accounts (
    id            integer PRIMARY KEY,       -- iD_USER
    total_orders  integer                    -- totalOrders iz odgovora: ukupan broj porudzbina na nalogu
                                             -- (moze biti veci od upisanih redova kad odgovor stigne po stranama)
);

CREATE TABLE passengers (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id   integer NOT NULL REFERENCES accounts,
    kind         text NOT NULL CHECK (kind IN ('person', 'dog')),
    full_name    text NOT NULL,
    document_no  text                       -- broj legitimacije: licni podatak
);
-- Putnik = legitimacija, inace TACNO ime (isto pravilo kao u data/). Datum rodjenja je na karti
-- (order_passengers), jer ista osoba ume da ima razlicite datume.
CREATE UNIQUE INDEX passengers_by_document ON passengers (account_id, document_no) WHERE document_no IS NOT NULL;
CREATE UNIQUE INDEX passengers_by_name     ON passengers (account_id, full_name)   WHERE document_no IS NULL;
CREATE INDEX ON passengers USING gin (full_name gin_trgm_ops);

-- ============ PORUDZBINE ============
CREATE TABLE orders (
    order_id         text PRIMARY KEY,      -- SVPKID... / SVMOID... / SVOID...
    seq_no           bigint NOT NULL,       -- orbr; NIJE hronoloski
    account_id       integer NOT NULL REFERENCES accounts,
    kind             text NOT NULL CHECK (kind IN ('single', 'pass')),
    purchased_at     timestamptz NOT NULL,
    status_code      smallint NOT NULL,     -- 1 = placeno, 9 = verovatno neuspelo
    is_paid          boolean NOT NULL GENERATED ALWAYS AS (status_code = 1) STORED,
    total            numeric(12,2) NOT NULL CHECK (total >= 0),
    is_return        boolean NOT NULL,
    via              integer NOT NULL,
    travel_class     smallint NOT NULL,
    valid_from       date NOT NULL,
    valid_to         date NOT NULL,
    from_station_id  integer NOT NULL REFERENCES stations,   -- sta pise na karti
    to_station_id    integer NOT NULL REFERENCES stations,
    relation_id      integer NOT NULL REFERENCES relations,  -- tarifna relacija
    relation_km      integer,               -- vrednost u trenutku kupovine
    passenger_count  smallint NOT NULL,
    eur_rate         numeric(12,4),
    with_register    smallint,
    hash             text,
    client_uuid      text,
    device_id        text,
    os               text,
    app_version      text,
    source           text,
    warnings         text[] NOT NULL DEFAULT '{}',
    CHECK (valid_to >= valid_from),
    UNIQUE (order_id, kind)
);
CREATE INDEX ON orders (account_id, purchased_at DESC);
CREATE INDEX ON orders (account_id, valid_from, valid_to);
CREATE INDEX ON orders (from_station_id, to_station_id);
CREATE INDEX ON orders (to_station_id);

-- samo pojedinacne: 1 red = 1 voznja (leg 2 = povratak)
CREATE TABLE order_legs (
    order_id        text NOT NULL,
    kind            text NOT NULL DEFAULT 'single' CHECK (kind = 'single'),
    leg_no          smallint NOT NULL CHECK (leg_no IN (1, 2)),
    relation_id     integer NOT NULL,       -- bez FK: povratna relacija nema detalje u JSON-u
    train_id        integer REFERENCES trains,
    route_id        bigint,
    train_number    integer NOT NULL,
    travel_date     date,
    travel_class    smallint NOT NULL,
    departure       time,
    arrival         time,
    full_price      numeric(12,2),          -- bez povlastice
    free_seats_1st  integer,
    free_seats_2nd  integer,
    note            text,                   -- napomena o vozu (npr. dani nevoženja); cesto prazno
    note_en         text,
    price_type      smallint,               -- vrsta_cene
    traffic_type    text,                   -- vrsta_saobracaja
    single_ticket   smallint,               -- pojedinacna_karta
    accompanied_car smallint,               -- praceniauto
    couchette       smallint,               -- kusetpostelja
    reservation_flag smallint,              -- rezervacija_DA_NE
    PRIMARY KEY (order_id, leg_no),
    FOREIGN KEY (order_id, kind) REFERENCES orders (order_id, kind) ON DELETE CASCADE,
    FOREIGN KEY (route_id, train_id) REFERENCES train_routes (id, train_id)
);
CREATE INDEX ON order_legs (train_id, travel_date);

-- samo pretplatne: 1:1 sa orders
CREATE TABLE order_passes (
    order_id              text PRIMARY KEY,
    kind                  text NOT NULL DEFAULT 'pass' CHECK (kind = 'pass'),
    product_code          integer NOT NULL REFERENCES pass_products,
    category_id           integer NOT NULL REFERENCES pass_categories,
    tier_id               integer NOT NULL REFERENCES pass_tiers,
    ic_km                 integer,          -- km_za_IC_IR_Rex
    has_transfer          boolean NOT NULL,
    reservation_possible  boolean NOT NULL,
    can_choose_start      boolean,          -- promeni_vazi_od: da li kupac bira pocetak vazenja
    FOREIGN KEY (order_id, kind) REFERENCES orders (order_id, kind) ON DELETE CASCADE
);

CREATE TABLE order_passengers (
    order_id       text NOT NULL REFERENCES orders ON DELETE CASCADE,
    passenger_no   smallint NOT NULL,
    passenger_id   bigint NOT NULL REFERENCES passengers,
    full_name      text NOT NULL,           -- ime tacno kako pise na toj karti
    birth_date     date,                    -- datum rodjenja unet za tu kartu
    discount_code  integer REFERENCES discounts,
    PRIMARY KEY (order_id, passenger_no)
);
CREATE INDEX ON order_passengers (passenger_id);

CREATE TABLE order_prices (
    order_id      text NOT NULL,
    passenger_no  smallint NOT NULL,
    item_no       smallint NOT NULL,
    leg_no        smallint NOT NULL,        -- 0 = pretplatna
    base          numeric(12,2) NOT NULL,   -- cenao
    supplement    numeric(12,2) NOT NULL,   -- cenad
    reservation   numeric(12,2) NOT NULL,   -- cenar
    other         numeric(12,2) NOT NULL,   -- cenab
    total         numeric(12,2) NOT NULL,   -- cenau
    PRIMARY KEY (order_id, passenger_no, item_no),
    FOREIGN KEY (order_id, passenger_no) REFERENCES order_passengers ON DELETE CASCADE
);

-- original odgovora: za ponovno parsiranje kad se parser ili API promeni
CREATE TABLE order_raw (
    order_id    text PRIMARY KEY REFERENCES orders ON DELETE CASCADE,
    payload     jsonb NOT NULL,
    fetched_at  timestamptz NOT NULL DEFAULT now()
);

-- ============ POGLEDI ============
CREATE VIEW v_orders AS
SELECT o.order_id, o.account_id, o.kind, o.purchased_at, o.is_paid, o.total,
       sf.name AS from_station, st.name AS to_station,
       rf.name || ' - ' || rt.name AS tariff_relation, o.relation_km,
       o.valid_from, o.valid_to, o.travel_class,
       l.train_number, t.type AS train_type, l.departure, l.arrival, l.full_price,
       pp.name AS pass_product, pt.trains AS pass_trains
FROM orders o
JOIN stations sf ON sf.id = o.from_station_id
JOIN stations st ON st.id = o.to_station_id
JOIN relations r ON r.id = o.relation_id
JOIN stations rf ON rf.id = r.from_station_id
JOIN stations rt ON rt.id = r.to_station_id
LEFT JOIN order_legs l ON l.order_id = o.order_id AND l.leg_no = 1
LEFT JOIN trains t ON t.id = l.train_id
LEFT JOIN order_passes p ON p.order_id = o.order_id
LEFT JOIN pass_products pp ON pp.code = p.product_code
LEFT JOIN pass_tiers pt ON pt.id = p.tier_id;

-- Jedan red = jedan putnik na jednoj voznji ili jednoj pretplatnoj karti.
-- Pretplatna govori relaciju i period, NE pojedinacna putovanja (nema voza ni vremena).
CREATE VIEW v_passenger_trips AS
SELECT op.passenger_id, p.full_name, p.kind AS passenger_kind,
       o.order_id, o.kind AS ticket_kind, l.leg_no,
       CASE WHEN l.leg_no = 2 THEN st.id   ELSE sf.id   END AS from_station_id,
       CASE WHEN l.leg_no = 2 THEN st.name ELSE sf.name END AS from_station,
       CASE WHEN l.leg_no = 2 THEN sf.id   ELSE st.id   END AS to_station_id,
       CASE WHEN l.leg_no = 2 THEN sf.name ELSE st.name END AS to_station,
       COALESCE(l.travel_date, o.valid_from) AS travel_date,
       o.valid_from, o.valid_to, o.is_return,
       l.train_number, t.type AS train_type, l.route_id, l.departure, l.arrival,
       COALESCE(NULLIF(l.travel_class, 0), o.travel_class) AS travel_class,
       pp.name AS pass_product, d.name AS discount,
       pr.total AS price, o.is_paid, o.purchased_at
FROM order_passengers op
JOIN passengers p ON p.id = op.passenger_id
JOIN orders o ON o.order_id = op.order_id
JOIN stations sf ON sf.id = o.from_station_id
JOIN stations st ON st.id = o.to_station_id
LEFT JOIN discounts d ON d.code = op.discount_code
LEFT JOIN order_legs l ON l.order_id = o.order_id
LEFT JOIN trains t ON t.id = l.train_id
LEFT JOIN order_passes ps ON ps.order_id = o.order_id
LEFT JOIN pass_products pp ON pp.code = ps.product_code
LEFT JOIN LATERAL (SELECT sum(x.total) AS total FROM order_prices x
                   WHERE x.order_id = op.order_id AND x.passenger_no = op.passenger_no
                     AND x.leg_no = COALESCE(l.leg_no, 0)) pr ON true;

CREATE VIEW v_passengers AS                 -- ekran Putnici i brojke na detaljima putnika
SELECT p.id, p.account_id, p.full_name, p.kind,
       count(o.order_id)                                  AS orders,
       count(o.order_id) FILTER (WHERE o.kind = 'single') AS single_orders,
       count(o.order_id) FILTER (WHERE o.kind = 'pass')   AS pass_orders,
       count(o.order_id) FILTER (WHERE NOT o.is_paid)     AS unpaid_orders,
       COALESCE(sum(t.price) FILTER (WHERE o.is_paid), 0) AS total_spent,
       max(o.valid_from)                                  AS last_travel_date
FROM passengers p
LEFT JOIN (SELECT op.passenger_id, op.order_id, sum(pr.total) AS price
           FROM order_passengers op LEFT JOIN order_prices pr USING (order_id, passenger_no)
           GROUP BY 1, 2) t ON t.passenger_id = p.id
LEFT JOIN orders o ON o.order_id = t.order_id
GROUP BY p.id;

CREATE VIEW v_accounts AS                   -- ekran Nalozi; prvi je putnik sa najvise karata
SELECT a.id AS user_id, a.total_orders, o.loaded_orders, o.single_orders, o.pass_orders, o.paid_total,
       COALESCE(o.loaded_orders < a.total_orders, false) AS is_incomplete, p.passenger_names
FROM accounts a
LEFT JOIN LATERAL (SELECT count(*) AS loaded_orders,
                          count(*) FILTER (WHERE kind = 'single') AS single_orders,
                          count(*) FILTER (WHERE kind = 'pass')   AS pass_orders,
                          COALESCE(sum(total) FILTER (WHERE is_paid), 0) AS paid_total
                   FROM orders WHERE account_id = a.id) o ON true
LEFT JOIN LATERAL (SELECT array_agg(full_name ORDER BY orders DESC, full_name) AS passenger_names
                   FROM v_passengers WHERE account_id = a.id) p ON true;

CREATE VIEW v_passenger_relations AS        -- tab "Po relacijama"; samo placene karte
SELECT op.passenger_id, o.from_station_id, o.to_station_id, o.kind,
       count(DISTINCT o.order_id) AS tickets, min(o.valid_from) AS first_date,
       max(o.valid_to) AS last_date, sum(pr.total) AS total
FROM order_passengers op
JOIN orders o USING (order_id)
JOIN order_prices pr USING (order_id, passenger_no)
WHERE o.is_paid
GROUP BY 1, 2, 3, 4;

CREATE VIEW v_order_marks AS                -- kolona "Oznake": sta je na karti drugacije
SELECT o.order_id, NOT o.is_paid AS is_unpaid,
       (r.from_station_id, r.to_station_id) <> (o.from_station_id, o.to_station_id) AS tariff_differs,
       o.passenger_count > 1 AS has_more_passengers,
       NOT (sf.in_catalog AND st.in_catalog) AS station_not_in_catalog
FROM orders o
JOIN relations r ON r.id = o.relation_id
JOIN stations sf ON sf.id = o.from_station_id
JOIN stations st ON st.id = o.to_station_id;

CREATE VIEW v_monthly_spend AS
SELECT account_id, date_trunc('month', purchased_at AT TIME ZONE 'Europe/Belgrade')::date AS month,
       kind, count(*) AS orders, sum(total) AS total
FROM orders WHERE is_paid
GROUP BY 1, 2, 3;

COMMIT;
