-- D-827 item 3, D-1003: the office rescore queue keeps one queued and one active job. A queue that
-- exists keeps the policy it was created with, so it is moved here; on a database where pg-boss has
-- not yet created its schema there is nothing to move, and the worker creates the queue stately.
do $$
begin
  if to_regclass('pgboss.queue') is not null then
    update pgboss.queue set policy = 'stately' where name = 'score.offices';
  end if;
end
$$;
