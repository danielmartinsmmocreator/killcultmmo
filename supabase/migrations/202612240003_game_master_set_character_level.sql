-- Permite que o Game Master defina o nível permanente de um personagem.
-- Os pontos concedidos são atualizados na mesma operação usada pela distribuição de atributos.
create or replace function public.game_master_set_character_level(
  p_character_id uuid,
  p_level integer
)
returns table (
  id uuid,
  class_id text,
  level integer,
  xp integer,
  unspent_attribute_points integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_character public.characters%rowtype;
  v_gained_levels integer;
begin
  if auth.uid() is null then
    raise exception 'Autenticação necessária.';
  end if;

  if not exists (
    select 1 from public.game_master_accounts gm where gm.user_id = auth.uid()
  ) then
    raise exception 'Permissão de Game Master necessária.';
  end if;

  if p_level is null or p_level < 1 or p_level > 999 then
    raise exception 'Nível inválido.';
  end if;

  select character.* into v_character
  from public.characters as character
  where character.id = p_character_id
  for update;

  if not found then
    raise exception 'Personagem não encontrado.';
  end if;

  v_gained_levels := greatest(0, p_level - v_character.level);

  return query
  update public.characters as character
  set level = p_level,
      xp = 0,
      unspent_attribute_points = character.unspent_attribute_points + (v_gained_levels * 3),
      updated_at = now()
  where character.id = p_character_id
  returning character.id, character.class_id, character.level,
    character.xp, character.unspent_attribute_points;
end;
$$;

revoke all on function public.game_master_set_character_level(uuid, integer) from public, anon;
grant execute on function public.game_master_set_character_level(uuid, integer) to authenticated;
