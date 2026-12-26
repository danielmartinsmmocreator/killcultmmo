drop function if exists public.extract_player_expedition(uuid, bigint, jsonb);

create function public.extract_player_expedition(
  p_expedition_id uuid,
  p_gold bigint,
  p_items jsonb,
  p_special_boss_victory boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_floor integer;
  v_status text;
  v_item_count integer;
  v_wallet_gold bigint;
begin
  if v_user_id is null then
    raise exception 'Autenticação necessária.';
  end if;
  if p_expedition_id is null
    or p_gold is null or p_gold < 0 or p_gold > 1000000000
    or p_items is null or jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) > 500 then
    raise exception 'Recompensas da extração inválidas.';
  end if;

  select e.current_floor, e.status
    into v_floor, v_status
  from public.expeditions e
  where e.id = p_expedition_id and e.user_id = v_user_id
  for update;

  if not found then
    raise exception 'Expedição não encontrada.';
  end if;

  if exists (
    select 1 from public.expedition_reward_claims c
    where c.expedition_id = p_expedition_id and c.user_id = v_user_id
  ) then
    select w.gold into v_wallet_gold
    from public.player_wallet w where w.user_id = v_user_id;
    return jsonb_build_object('already_processed', true, 'gold', coalesce(v_wallet_gold, 0));
  end if;

  if v_status <> 'active' then
    raise exception 'Esta expedição já foi encerrada.';
  end if;

  if coalesce(p_special_boss_victory, false) then
    if v_floor < 11 or v_floor > 100 then
      raise exception 'A extração especial exige uma expedição a partir do andar 11.';
    end if;
  elsif v_floor < 5 or (v_floor % 5 <> 0 and v_floor <> 100) then
    raise exception 'A extração só pode ocorrer em marcos de 5 andares.';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_items) as item(definition_id text, obtained_at_floor integer)
    left join public.item_catalog catalog
      on catalog.definition_id = item.definition_id
    where item.definition_id is null
       or catalog.definition_id is null
       or item.obtained_at_floor is null
       or item.obtained_at_floor < 1
       or item.obtained_at_floor > v_floor
  ) then
    raise exception 'A lista contém um item ou andar inválido.';
  end if;

  select count(*) into v_item_count
  from jsonb_to_recordset(p_items) as item(definition_id text, obtained_at_floor integer);

  update public.player_wallet
  set gold = gold + p_gold, updated_at = now()
  where user_id = v_user_id;

  if not found then
    raise exception 'Carteira do jogador não encontrada.';
  end if;

  insert into public.inventory (user_id, item_definition_id, obtained_at_floor)
  select v_user_id, item.definition_id, item.obtained_at_floor
  from jsonb_to_recordset(p_items) as item(definition_id text, obtained_at_floor integer);

  update public.expeditions
  set status = 'extracted',
      result = 'extraction',
      ended_at = now(),
      last_activity_at = now()
  where id = p_expedition_id and user_id = v_user_id and status = 'active';

  if not found then
    raise exception 'Não foi possível finalizar a expedição.';
  end if;

  insert into public.expedition_reward_claims
    (expedition_id, user_id, gold_credited, items_credited)
  values
    (p_expedition_id, v_user_id, p_gold, v_item_count);

  select w.gold into v_wallet_gold
  from public.player_wallet w where w.user_id = v_user_id;

  return jsonb_build_object(
    'already_processed', false,
    'gold_credited', p_gold,
    'items_credited', v_item_count,
    'wallet_gold', v_wallet_gold
  );
end;
$$;

revoke all on function public.extract_player_expedition(uuid, bigint, jsonb, boolean) from public;
revoke all on function public.extract_player_expedition(uuid, bigint, jsonb, boolean) from anon;
grant execute on function public.extract_player_expedition(uuid, bigint, jsonb, boolean) to authenticated;
