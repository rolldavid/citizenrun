-- The past districts of each election year that match a current district: each overlaps the
-- other by at least 99% of its area, measured on the geography. Run by psql in the pipeline's
-- scratch database. The past and the current districts arrive on psql's standard input, each
-- block of rows ended by a line holding \. ; every \copy stays on one line.
create temp table past (year int, layer text, key text, wkb text);
create temp table cur (layer text, key text, wkb text);
\copy past from pstdin with (format csv)
\copy cur from pstdin with (format csv)
alter table past add column geom geometry(MultiPolygon, 4326), add column area float8;
alter table cur add column geom geometry(MultiPolygon, 4326), add column area float8;
update past set geom = st_multi(st_collectionextract(st_makevalid(st_setsrid(st_geomfromwkb(decode(wkb, 'hex')), 4326)), 3));
update cur set geom = st_multi(st_collectionextract(st_makevalid(st_setsrid(st_geomfromwkb(decode(wkb, 'hex')), 4326)), 3));
update past set area = st_area(geom::geography);
update cur set area = st_area(geom::geography);
create index on past using gist (geom);
create index on cur using gist (geom);
\copy (select p.year, p.layer, p.key, c.key from past p join cur c on c.layer = p.layer and p.geom && c.geom cross join lateral (select st_area(st_intersection(p.geom, c.geom)::geography) as a) i where p.area > 0 and c.area > 0 and i.a >= 0.99 * p.area and i.a >= 0.99 * c.area order by 1, 2, 3) to stdout with (format csv)
