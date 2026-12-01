create or replace function freshsave_private.inventory_command(action text, input jsonb, actor uuid) returns void
language plpgsql set search_path = '' as $$
declare
  item public.inventory;
  qty integer := (input->>'qty')::integer;
  use_type text := input->>'type';
  history jsonb;
  previous jsonb;
begin
  select * into item from public.inventory where id = (input->>'id')::uuid and owner = actor for update;
  if not found then perform freshsave_private.fail('This item is unavailable for your account.', 'FS002'); end if;
  history := coalesce(item.details->'log', '[]');
  if action = 'deleteFood' then
    delete from public.inventory where id = item.id;
  elsif action = 'undoFood' then
    previous := history->-1;
    if previous->>'type' = 'discarded' then
      perform freshsave_private.fail('A confirmed discard can’t be undone.');
    end if;
    if previous is not null then
      update public.inventory set quantity = quantity + (previous->>'n')::integer,
        details = (details - 'closedAt') || jsonb_build_object('log', history - (jsonb_array_length(history) - 1), 'status', 'active') where id = item.id;
      perform freshsave_private.activity(actor, 'undo', 'Restored ' || (item.details->>'name'));
    end if;
  elsif action = 'useFood' then
    if qty is null or qty < 1 or qty > item.quantity or use_type is null or use_type not in ('consumed','discarded') then
      perform freshsave_private.fail('Choose a quantity that is still available.');
    end if;
    update public.inventory set quantity = quantity - qty,
      details = details || jsonb_build_object('log', history || jsonb_build_array(
        jsonb_build_object('n',qty,'type',use_type,'at',freshsave_private.epoch(now()))))
        || case when quantity = qty then jsonb_build_object('status',use_type,'closedAt',freshsave_private.epoch(now())) else '{}'::jsonb end
      where id = item.id;
    perform freshsave_private.activity(actor, 'check', 'Marked ' || qty || ' × ' || (item.details->>'name') || ' as ' || use_type);
  end if;
end;
$$;
