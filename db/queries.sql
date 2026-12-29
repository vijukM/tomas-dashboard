-- Upiti za GET endpointe. $1, $2... su parametri; NULL znaci "bez filtera".
-- Kolonu za sortiranje biraj iz fiksne liste u kodu, nikad direktno iz URL-a.

-- GET /passengers?search=&page=&size=&sort=full_name
-- $1 deo imena, $2 velicina strane, $3 offset = (page - 1) * size
SELECT *, count(*) OVER () AS total_rows
FROM v_passengers
WHERE ($1::text IS NULL OR full_name ILIKE '%' || $1 || '%')
ORDER BY full_name, id              -- id na kraju: stabilna paginacija
LIMIT $2 OFFSET $3;

-- GET /passengers/{id}/trips?dateFrom=&dateTo=&fromStation=&toStation=&kind=&page=&size=
-- $1 putnik, $2-$3 period, $4-$5 stanice, $6 single|pass, $7 velicina, $8 offset
-- Za GET /trips (svi putnici) izostavi uslov passenger_id.
SELECT *, count(*) OVER () AS total_rows
FROM v_passenger_trips
WHERE passenger_id = $1
  AND ($2::date IS NULL OR valid_to   >= $2)
  AND ($3::date IS NULL OR valid_from <= $3)
  AND ($4::int  IS NULL OR from_station_id = $4)
  AND ($5::int  IS NULL OR to_station_id   = $5)
  AND ($6::text IS NULL OR ticket_kind     = $6)
ORDER BY travel_date DESC, order_id DESC, leg_no
LIMIT $7 OFFSET $8;

-- GET /passengers/{id}/routes  (sazetak: svaka relacija jednom, samo placene karte)
SELECT sf.name AS from_station, st.name AS to_station, r.kind AS ticket_kind,
       r.tickets, r.first_date, r.last_date, r.total
FROM v_passenger_relations r
JOIN stations sf ON sf.id = r.from_station_id
JOIN stations st ON st.id = r.to_station_id
WHERE r.passenger_id = $1
ORDER BY r.tickets DESC, from_station, to_station;

-- GET /accounts  (User ID i putnici, prvi je onaj sa najvise karata)
SELECT * FROM v_accounts ORDER BY loaded_orders DESC, user_id;

-- GET /orders/{orderId}/marks  (sta je na karti drugacije)
SELECT * FROM v_order_marks WHERE order_id = $1;

-- GET /orders/{orderId}/stops?leg=1  (stanice kroz koje je voz prosao na toj voznji)
SELECT s.seq, st.id AS station_id, st.name, s.arrival, s.departure
FROM order_legs l
JOIN orders o ON o.order_id = l.order_id
JOIN train_route_stops a ON a.route_id = l.route_id
     AND a.station_id = CASE l.leg_no WHEN 2 THEN o.to_station_id ELSE o.from_station_id END
JOIN train_route_stops b ON b.route_id = l.route_id
     AND b.station_id = CASE l.leg_no WHEN 2 THEN o.from_station_id ELSE o.to_station_id END
JOIN train_route_stops s ON s.route_id = l.route_id AND s.seq BETWEEN a.seq AND b.seq
JOIN stations st ON st.id = s.station_id
WHERE l.order_id = $1 AND l.leg_no = $2
ORDER BY s.seq;

-- GET /stations?search=&international=
SELECT id, name, is_international, in_catalog, latitude, longitude, coord_precision
FROM stations
WHERE ($1::text IS NULL OR name ILIKE '%' || $1 || '%')
  AND ($2::boolean IS NULL OR is_international = $2)
ORDER BY sort_order, name, id;

-- GET /discounts
SELECT * FROM discounts ORDER BY code;
