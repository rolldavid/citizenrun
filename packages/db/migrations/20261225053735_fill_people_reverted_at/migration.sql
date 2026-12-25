-- T-people: the previous code's bundle revert left no mark on the people it retired. Someone a filing
-- made is in no edition, so no load retires them: retired, not merged away and under no takedown means
-- a revert did it, and the next filing that names them may bring them back. One pass over the table
-- that locks only the rows it writes; the previous code, which names no such column, goes on beside it.
set lock_timeout = '5s';

update people p set reverted_at = p.retired_at
 where p.retired_at is not null and p.reverted_at is null and p.merged_into is null
   and p.origin ->> 'created_by' = 'filing'
   and not exists (select 1 from suppressions x
                   where x.target_table = 'people' and x.target_key = p.source_key and x.field = '*');
