-- A conversation that has a protected chat takes no readable message, whoever writes it. The previous
-- version refuses the same while protected chats are on, and writes into no such conversation.
create function refuse_readable_message() returns trigger
language plpgsql
as $$
begin
  if exists (select 1 from chat_queues where conversation_id = new.conversation_id) then
    raise exception 'a protected chat takes no readable message'
      using errcode = 'check_violation', constraint = 'messages_not_protected', table = 'messages';
  end if;
  return new;
end
$$;--> statement-breakpoint
create trigger messages_not_protected
  before insert or update of conversation_id on messages
  for each row execute function refuse_readable_message();
