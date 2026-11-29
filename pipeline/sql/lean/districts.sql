-- District lean, districts (PIPE-lean; D-323): the block table
-- summed per exact district, and each district's P1 per county. Counties and states join on the
-- block's GEOID; a district of a layer with a Census block assignment file joins on its rows;
-- every other district takes the blocks whose internal point lies in its lookup geometry. Run by
-- psql in the pipeline's scratch database; the inputs arrive on psql's standard input, each block
-- of rows ended by a line holding \. ; every \copy stays on one line.
create temp table bt (geoid text, p1 int, p3 int, county text, dem float8, rep float8, lng float8, lat float8);
create temp table d (key text, method text, code text, wkb text);
create temp table baf (geoid text, key text);
\copy bt from pstdin with (format csv)
\copy d from pstdin with (format csv)
\copy baf from pstdin with (format csv)
alter table bt add column pt geometry(Point, 4326);
update bt set pt = st_setsrid(st_makepoint(lng, lat), 4326);
create index on bt using gist (pt);
create temp table parts as select key, (st_dump(st_subdivide(st_multi(st_collectionextract(st_makevalid(st_setsrid(st_geomfromwkb(decode(wkb, 'hex')), 4326)), 3)), 128))).geom as geom from d where method = 'point';
create index on parts using gist (geom);
-- A block whose point lies on a cut line between two subdivided parts is counted once.
create temp table assign as select d.key, bt.geoid from d join bt on d.method = 'state' and left(bt.geoid, 2) = d.code union all select d.key, bt.geoid from d join bt on d.method = 'county' and bt.county = d.code union all select baf.key, baf.geoid from baf join d on d.key = baf.key and d.method = 'baf' union all select distinct p.key, bt.geoid from parts p join bt on st_covers(p.geom, bt.pt);
\copy (select 'DISTRICT', a.key, sum(bt.dem), sum(bt.rep) from assign a join bt on bt.geoid = a.geoid group by a.key order by a.key) to stdout with (format csv)
\copy (select 'WEIGHT', a.key, bt.county, sum(bt.p1) from assign a join bt on bt.geoid = a.geoid group by a.key, bt.county order by 2, 3) to stdout with (format csv)
