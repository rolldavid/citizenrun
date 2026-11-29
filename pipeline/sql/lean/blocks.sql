-- District lean, blocks (PIPE-lean; D-323): each 2020 block goes to the
-- VEST precinct with the largest area of overlap, and each precinct's votes are split across its
-- blocks by voting-age population (P3), never by area. Run by psql in the pipeline's scratch
-- database. The precincts and the blocks arrive on psql's standard input, each block of rows
-- ended by a line holding \. ; every \copy stays on one line.
create temp table precincts (pid text, dem float8, rep float8, wkb text);
create temp table blocks (geoid text, p1 int, p3 int, lng float8, lat float8, wkb text);
\copy precincts from pstdin with (format csv)
\copy blocks from pstdin with (format csv)
alter table precincts add column geom geometry(MultiPolygon, 4326);
update precincts set geom = st_multi(st_collectionextract(st_makevalid(st_setsrid(st_geomfromwkb(decode(wkb, 'hex')), 4326)), 3)) where wkb <> '';
alter table blocks add column geom geometry(MultiPolygon, 4326), add column county text;
update blocks set geom = st_multi(st_collectionextract(st_makevalid(st_setsrid(st_geomfromwkb(decode(wkb, 'hex')), 4326)), 3)), county = left(geoid, 5);
create index on precincts using gist (geom);
create index on blocks using gist (geom);
-- Each block to the precinct with the largest area of overlap; a block one precinct covers
-- whole is assigned without an intersection.
create temp table bp (geoid text primary key, pid text);
insert into bp select distinct on (b.geoid) b.geoid, p.pid from blocks b join precincts p on p.geom && b.geom and st_covers(p.geom, b.geom) order by b.geoid, p.pid;
insert into bp select distinct on (b.geoid) b.geoid, p.pid from blocks b join precincts p on p.geom && b.geom and st_intersects(p.geom, b.geom) where not exists (select 1 from bp where bp.geoid = b.geoid) order by b.geoid, st_area(st_intersection(p.geom, b.geom)) desc, p.pid;
create temp table pp3 as select bp.pid, sum(b.p3)::float8 as p3 from bp join blocks b on b.geoid = bp.geoid group by bp.pid;
-- The county of a precinct whose blocks have no P3: the county of the block with the largest
-- overlap with it, assigned to it or not (P8-27). Only those precincts are spread by county, so
-- only theirs is computed.
create temp table pcounty as select distinct on (p.pid) p.pid, b.county from precincts p join blocks b on p.geom && b.geom and st_intersects(p.geom, b.geom) where not exists (select 1 from pp3 where pp3.pid = p.pid and pp3.p3 > 0) order by p.pid, st_area(st_intersection(p.geom, b.geom)) desc, b.geoid;
create temp table cp3 as select county, sum(p3)::float8 as p3 from blocks group by county;
-- Votes by P3, never by area; a precinct whose blocks have no P3 spreads over its county by
-- P3 (P8-27).
create temp table alloc as select geoid, sum(dem) as dem, sum(rep) as rep from (select b.geoid, p.dem * b.p3 / pp3.p3 as dem, p.rep * b.p3 / pp3.p3 as rep from bp join blocks b on b.geoid = bp.geoid join precincts p on p.pid = bp.pid join pp3 on pp3.pid = bp.pid where pp3.p3 > 0 union all select b.geoid, p.dem * b.p3 / cp3.p3, p.rep * b.p3 / cp3.p3 from precincts p join pcounty pc on pc.pid = p.pid join cp3 on cp3.county = pc.county join blocks b on b.county = pc.county where coalesce((select pp3.p3 from pp3 where pp3.pid = p.pid), 0) = 0 and cp3.p3 > 0) x group by geoid;
\copy (select 'TOTALS', (select sum(dem) from precincts), (select sum(rep) from precincts), coalesce((select sum(dem) from alloc), 0), coalesce((select sum(rep) from alloc), 0), (select count(*) from precincts p where not exists (select 1 from pp3 where pp3.pid = p.pid and pp3.p3 > 0))) to stdout with (format csv)
\copy (select 'BLOCK', b.geoid, b.p1, b.p3, b.county, coalesce(a.dem, 0), coalesce(a.rep, 0), b.lng, b.lat from blocks b left join alloc a on a.geoid = b.geoid order by b.geoid) to stdout with (format csv)
