-- Ajusta o pulo para liberar somente a faixa imediatamente anterior à faixa mais alta conquistada.
-- Exemplo: chefe do andar 40 derrotado libera início no andar 31 (faixa 4).

create or replace function public.start_player_expedition(
  p_character_ids uuid[],
  p_start_floor integer default 1
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_expedition_id uuid;
  v_count integer;
  v_owned_count integer;
  v_highest_boss_floor integer;
  v_target_range integer;
  v_max_skip_range integer;
  v_cost bigint := 0;
begin
  if v_user_id is null then
    raise exception 'Autenticação necessária.';
  end if;

  if p_character_ids is null
    or cardinality(p_character_ids) < 1
    or cardinality(p_character_ids) > 3
    or array_position(p_character_ids, null) is not null then
    raise exception 'Selecione de 1 a 3 personagens válidos.';
  end if;

  if p_start_floor is null or p_start_floor < 1 or p_start_floor > 90
    or (p_start_floor <> 1 and p_start_floor % 10 <> 1) then
    raise exception 'Andar inicial inválido.';
  end if;

  select coalesce(highest_boss_floor, 0)
    into v_highest_boss_floor
  from public.profiles
  where id = v_user_id
  for update;

  if not found then
    raise exception 'Perfil do jogador não encontrado.';
  end if;

  if p_start_floor > 1 then
    v_target_range := ((p_start_floor - 1) / 10) + 1;
    -- O máximo permitido é a faixa imediatamente anterior à faixa do último chefe derrotado.
    v_max_skip_range := floor(v_highest_boss_floor::numeric / 10)::integer;

    if v_target_range > v_max_skip_range then
      raise exception 'Faixa bloqueada. Derrote o chefe da faixa anterior para liberar esse salto.';
    end if;

    v_cost := case v_target_range
      when 2 then 855
      when 3 then 1725
      when 4 then 2610
      when 5 then 3510
      when 6 then 4380
      when 7 then 5385
      when 8 then 6255
      when 9 then 7125
      else null
    end;

    if v_cost is null then
      raise exception 'Faixa de destino inválida.';
    end if;
  end if;

  select count(distinct selected_id)
    into v_count
  from unnest(p_character_ids) as selected(selected_id);

  if v_count <> cardinality(p_character_ids) then
    raise exception 'Não é permitido repetir personagens na equipe.';
  end if;

  update public.expeditions
  set status = 'defeated',
      result = 'inactive_defeat',
      ended_at = now()
  where user_id = v_user_id
    and status = 'active'
    and last_activity_at <= now() - interval '10 minutes';

  if exists (
    select 1 from public.expeditions
    where user_id = v_user_id and status = 'active'
  ) then
    raise exception 'Você já possui uma expedição ativa.';
  end if;

  select count(*)
    into v_owned_count
  from public.characters
  where user_id = v_user_id
    and id = any(p_character_ids);

  if v_owned_count <> cardinality(p_character_ids) then
    raise exception 'Um ou mais personagens não pertencem à sua conta.';
  end if;

  if v_cost > 0 then
    update public.player_wallet
    set gold = gold - v_cost,
        updated_at = now()
    where user_id = v_user_id and gold >= v_cost;

    if not found then
      raise exception 'Ouro permanente insuficiente para pular para essa faixa.';
    end if;
  end if;

  insert into public.expeditions (user_id, current_floor)
  values (v_user_id, p_start_floor)
  returning id into v_expedition_id;

  insert into public.expedition_members (expedition_id, user_id, character_id)
  select v_expedition_id, v_user_id, selected_id
  from unnest(p_character_ids) as selected(selected_id);

  return v_expedition_id;
end;
$$;

revoke all on function public.start_player_expedition(uuid[], integer) from public, anon;
grant execute on function public.start_player_expedition(uuid[], integer) to authenticated;
