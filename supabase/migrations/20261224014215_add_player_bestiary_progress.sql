create table if not exists public.player_bestiary (
  user_id uuid not null references auth.users(id) on delete cascade,
  monster_id text not null check (char_length(monster_id) between 1 and 80),
  first_seen_floor integer not null check (first_seen_floor between 1 and 100),
  kill_count integer not null default 0 check (kill_count >= 0),
  discovered_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, monster_id)
);

create table if not exists public.player_bestiary_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

alter table public.player_bestiary enable row level security;
alter table public.player_bestiary_events enable row level security;

revoke all on public.player_bestiary from anon, authenticated;
revoke all on public.player_bestiary_events from anon, authenticated;
grant select on public.player_bestiary to authenticated;

drop policy if exists "Players can read their own bestiary" on public.player_bestiary;
create policy "Players can read their own bestiary"
  on public.player_bestiary for select to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.record_player_bestiary_event(
  p_event_id uuid,
  p_monster_id text,
  p_event_kind text,
  p_floor integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception 'Autenticação necessária.';
  end if;
  if p_event_id is null
    or p_monster_id is null
    or char_length(p_monster_id) < 1
    or char_length(p_monster_id) > 80
    or p_event_kind not in ('discover', 'kill')
    or p_floor < 1
    or p_floor > 100 then
    raise exception 'Evento de bestiário inválido.';
  end if;

  insert into public.player_bestiary_events (user_id, event_id)
  values (v_user_id, p_event_id)
  on conflict (user_id, event_id) do nothing;

  if not found then
    return;
  end if;

  insert into public.player_bestiary (
    user_id, monster_id, first_seen_floor, kill_count, discovered_at, updated_at
  )
  values (
    v_user_id, p_monster_id, p_floor,
    case when p_event_kind = 'kill' then 1 else 0 end,
    now(), now()
  )
  on conflict (user_id, monster_id) do update
  set first_seen_floor = least(public.player_bestiary.first_seen_floor, excluded.first_seen_floor),
      kill_count = public.player_bestiary.kill_count
        + case when p_event_kind = 'kill' then 1 else 0 end,
      updated_at = now();
end;
$$;

revoke all on function public.record_player_bestiary_event(uuid, text, text, integer) from public, anon;
grant execute on function public.record_player_bestiary_event(uuid, text, text, integer) to authenticated;
