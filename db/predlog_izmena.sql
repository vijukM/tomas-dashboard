-- PREDLOG, jos nije usvojen. Pokrece se POSLE schema.sql (radi i na praznoj i na punoj bazi).
-- Objasnjenje po tabovima: docs/predlog-baze.html
-- Kad se usvoji: spojiti u schema.sql i prilagoditi tools/load_postgres.py.
BEGIN;

-- 1) Putnik = legitimacija, inace tacno ime (isto pravilo kao u data/).
--    Datum rodjenja prelazi na kartu, jer ista osoba ume da ima razlicite datume.
ALTER TABLE order_passengers
    ADD COLUMN full_name  text,             -- ime tacno kako pise na toj karti
    ADD COLUMN birth_date date;             -- datum rodjenja unet za tu kartu
UPDATE order_passengers op SET full_name = p.full_name, birth_date = p.birth_date
FROM passengers p WHERE p.id = op.passenger_id;
ALTER TABLE order_passengers ALTER COLUMN full_name SET NOT NULL;

CREATE TEMP TABLE passenger_merge ON COMMIT DROP AS
SELECT id, min(id) OVER (PARTITION BY account_id, document_no,
                         CASE WHEN document_no IS NULL THEN full_name END) AS keep_id
FROM passengers;
UPDATE order_passengers op SET passenger_id = m.keep_id
FROM passenger_merge m WHERE m.id = op.passenger_id AND m.id <> m.keep_id;
DELETE FROM passengers p USING passenger_merge m WHERE m.id = p.id AND m.id <> m.keep_id;

DROP INDEX passengers_identity;
ALTER TABLE passengers DROP COLUMN birth_date;
CREATE UNIQUE INDEX passengers_by_document ON passengers (account_id, document_no) WHERE document_no IS NOT NULL;
CREATE UNIQUE INDEX passengers_by_name     ON passengers (account_id, full_name)   WHERE document_no IS NULL;

-- 2) Placeno / nije placeno kao jasna kolona, da se 1 i 9 ne tumace u svakom upitu
ALTER TABLE orders ADD COLUMN is_paid boolean NOT NULL GENERATED ALWAYS AS (status_code = 1) STORED;

-- 3) Polja koja data/ cuva, a baza ih nema
ALTER TABLE orders ADD COLUMN hash text;
ALTER TABLE order_legs
    ADD COLUMN note_en          text,
    ADD COLUMN price_type       smallint,   -- vrsta_cene
    ADD COLUMN traffic_type     text,       -- vrsta_saobracaja
    ADD COLUMN single_ticket    smallint,   -- pojedinacna_karta
    ADD COLUMN accompanied_car  smallint,   -- praceniauto
    ADD COLUMN couchette        smallint,   -- kusetpostelja
    ADD COLUMN reservation_flag smallint;   -- rezervacija_DA_NE
ALTER TABLE order_passes ADD COLUMN can_choose_start boolean;   -- promeni_vazi_od

-- 4) Pogledi: po jedan za svaki ekran aplikacije
DROP VIEW v_passengers;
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

COMMIT;
