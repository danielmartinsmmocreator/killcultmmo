-- KillCult MMO: expedições cooperativas independentes de guildas.
-- Salas e convites passam a funcionar entre quaisquer jogadores.

drop index if exists public.coop_expedition_rooms_guild_status_idx;
alter table public.coop_expedition_rooms drop constraint if exists coop_expedition_rooms_guild_id_fkey;
alter table public.coop_expedition_rooms alter column guild_id drop not null;

create or replace function public.get_my_coop_lobby()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_room_id uuid;
  v_result jsonb;
begin
  if v_user_id is null then raise exception 'Autenticação necessária.'; end if;

  select r.id into v_room_id
  from public.coop_expedition_room_members mine
  join public.coop_expedition_rooms r on r.id = mine.room_id
  where mine.user_id = v_user_id and r.status in ('lobby', 'prepared')
  order by r.created_at desc
  limit 1;

  select jsonb_build_object(
    'room', case when v_room_id is null then null else (
      select jsonb_build_object(
        'id', r.id,
        'leader_user_id', r.leader_user_id,
        'status', r.status,
        'max_players', r.max_players,
        'created_at', r.created_at,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'user_id', m.user_id,
            'nickname', p.nickname,
            'character_id', m.character_id,
            'class_id', c.class_id,
            'character_level', c.level,
            'is_ready', m.is_ready,
            'joined_at', m.joined_at
          ) order by case when m.user_id = r.leader_user_id then 0 else 1 end, lower(p.nickname))
          from public.coop_expedition_room_members m
          join public.profiles p on p.id = m.user_id
          left join public.characters c on c.id = m.character_id
          where m.room_id = r.id
        ), '[]'::jsonb)
      )
      from public.coop_expedition_rooms r
      where r.id = v_room_id
    ) end,
    'invites', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'room_id', i.room_id,
        'inviter_nickname', inviter.nickname,
        'created_at', i.created_at
      ) order by i.created_at desc)
      from public.coop_expedition_invites i
      join public.profiles inviter on inviter.id = i.invited_by
      join public.coop_expedition_rooms r on r.id = i.room_id
      where i.invited_user_id = v_user_id and i.status = 'pending' and r.status = 'lobby'
    ), '[]'::jsonb),
    'characters', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'class_id', c.class_id,
        'level', c.level
      ) order by case c.class_id
        when 'warrior' then 1 when 'mage' then 2 when 'cleric' then 3
        when 'assassin' then 4 when 'archer' then 5 else 6 end)
      from public.characters c where c.user_id = v_user_id
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

create or replace function public.create_coop_expedition_room()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_room_id uuid;
begin
  if v_user_id is null then raise exception 'Autenticação necessária.'; end if;
  perform pg_advisory_xact_lock(hashtext(v_user_id::text));

  if exists (
    select 1 from public.coop_expedition_room_members m
    join public.coop_expedition_rooms r on r.id = m.room_id
    where m.user_id = v_user_id and r.status in ('lobby', 'prepared')
  ) then raise exception 'Você já participa de uma sala cooperativa.'; end if;

  insert into public.coop_expedition_rooms (leader_user_id)
  values (v_user_id)
  returning id into v_room_id;

  insert into public.coop_expedition_room_members (room_id, user_id)
  values (v_room_id, v_user_id);

  return v_room_id;
end;
$$;

create or replace function public.invite_coop_expedition_player(p_nickname text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_room_id uuid;
  v_target_id uuid;
  v_invite_id uuid;
  v_count integer;
begin
  if v_user_id is null then raise exception 'Autenticação necessária.'; end if;

  select r.id into v_room_id
  from public.coop_expedition_rooms r
  where r.leader_user_id = v_user_id and r.status = 'lobby'
  order by r.created_at desc limit 1
  for update of r;
  if v_room_id is null then raise exception 'Somente o líder de uma sala em preparação pode convidar jogadores.'; end if;

  select p.id into v_target_id from public.profiles p
  where lower(p.nickname) = lower(trim(coalesce(p_nickname, '')));
  if v_target_id is null then raise exception 'Jogador não encontrado.'; end if;
  if v_target_id = v_user_id then raise exception 'Você já está nessa sala.'; end if;

  if exists (
    select 1 from public.coop_expedition_room_members m
    join public.coop_expedition_rooms r on r.id = m.room_id
    where m.user_id = v_target_id and r.status in ('lobby', 'prepared')
  ) then raise exception 'Esse jogador já participa de uma sala cooperativa.'; end if;

  select
    (select count(*) from public.coop_expedition_room_members m where m.room_id = v_room_id)
    + (select count(*) from public.coop_expedition_invites i where i.room_id = v_room_id and i.status = 'pending')
    into v_count;
  if v_count >= 3 then raise exception 'A sala já está cheia ou possui convites pendentes para todas as vagas.'; end if;

  insert into public.coop_expedition_invites (room_id, invited_user_id, invited_by, status)
  values (v_room_id, v_target_id, v_user_id, 'pending')
  on conflict (room_id, invited_user_id) do update
    set invited_by = excluded.invited_by, status = 'pending', created_at = now(), responded_at = null
  returning id into v_invite_id;

  return v_invite_id;
end;
$$;

create or replace function public.respond_coop_expedition_invite(p_invite_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_room_id uuid;
  v_status text;
  v_count integer;
begin
  if v_user_id is null then raise exception 'Autenticação necessária.'; end if;
  perform pg_advisory_xact_lock(hashtext(v_user_id::text));

  select i.room_id, r.status
    into v_room_id, v_status
  from public.coop_expedition_invites i
  join public.coop_expedition_rooms r on r.id = i.room_id
  where i.id = p_invite_id and i.invited_user_id = v_user_id and i.status = 'pending'
  for update of i, r;

  if v_room_id is null then raise exception 'Convite não encontrado ou expirado.'; end if;

  if not p_accept then
    update public.coop_expedition_invites set status = 'declined', responded_at = now() where id = p_invite_id;
    return;
  end if;

  if v_status <> 'lobby' then raise exception 'Essa sala não está mais aceitando participantes.'; end if;
  if exists (
    select 1 from public.coop_expedition_room_members m
    join public.coop_expedition_rooms r on r.id = m.room_id
    where m.user_id = v_user_id and r.status in ('lobby', 'prepared')
  ) then raise exception 'Você já participa de uma sala cooperativa.'; end if;

  select count(*) into v_count from public.coop_expedition_room_members m where m.room_id = v_room_id;
  if v_count >= 3 then raise exception 'A sala já está cheia.'; end if;

  insert into public.coop_expedition_room_members (room_id, user_id)
  values (v_room_id, v_user_id);
  update public.coop_expedition_invites set status = 'accepted', responded_at = now() where id = p_invite_id;
  update public.coop_expedition_invites set status = 'cancelled', responded_at = now()
  where invited_user_id = v_user_id and status = 'pending' and id <> p_invite_id;
end;
$$;

revoke all on function public.get_my_coop_lobby() from public, anon;
revoke all on function public.create_coop_expedition_room() from public, anon;
revoke all on function public.invite_coop_expedition_player(text) from public, anon;
revoke all on function public.respond_coop_expedition_invite(uuid, boolean) from public, anon;
grant execute on function public.get_my_coop_lobby() to authenticated;
grant execute on function public.create_coop_expedition_room() to authenticated;
grant execute on function public.invite_coop_expedition_player(text) to authenticated;
grant execute on function public.respond_coop_expedition_invite(uuid, boolean) to authenticated;
