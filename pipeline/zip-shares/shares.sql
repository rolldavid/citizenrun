-- Every ZIP code's area over every district: the part of its land in each, on an equal-area projection.
-- Reads `kind, id, outline, shape` rows from standard input and writes one JSON object a line.
set client_min_messages = warning;
set jit = off;

create table raw (kind text not null, id text not null, outline text, shape geometry not null);
\copy raw from pstdin

-- The parts of a ZIP code's area come as rings, a hole beside the ring around it.
create table area as
select kind, id, outline,
       st_multi(st_collectionextract(st_makevalid(
         case kind when 'zip' then st_buildarea(shape) else shape end), 3)) as shape
from raw;
drop table raw;
create index on area using gist (shape) where kind = 'district';
analyze area;

create table share as
select z.id as zip, d.id as district, d.outline,
       case when st_coveredby(z.shape, d.shape) then 1
            else least(1, st_area(st_transform(st_setsrid(st_intersection(z.shape, d.shape), 4326), 5070)) / z.land)
       end as share
from (select id, shape, st_area(st_transform(st_setsrid(shape, 4326), 5070)) as land
      from area where kind = 'zip') z
join area d on d.kind = 'district' and st_intersects(z.shape, d.shape)
where z.land > 0;

\copy (select json_build_object('zip', zip, 'district', district, 'outline', outline, 'share', round(share::numeric, 4)) from share where share >= 0.001 order by zip, district collate "C") to pstdout
