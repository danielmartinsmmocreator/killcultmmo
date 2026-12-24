create or replace function public.player_oracle_sacrifice_equipment(
  p_character_id uuid,
  p_inventory_item_id uuid
)
returns table (
  character_id uuid,
  class_id text,
  level integer,
  xp integer,
  unspent_attribute_points integer,
  sacrificed_item_id uuid
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_character public.characters%rowtype;
  v_item_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Autenticação necessária.';
  end if;

  select c.* into v_character
  from public.characters c
  where c.id = p_character_id and c.user_id = auth.uid()
  for update;

  if not found then
    raise exception 'Personagem não encontrado ou sem permissão.';
  end if;
  if v_character.level >= 999 then
    raise exception 'O personagem já atingiu o nível máximo.';
  end if;
  if not exists (
    select 1
    from public.expeditions e
    join public.expedition_members em on em.expedition_id = e.id and em.user_id = e.user_id
    where e.user_id = auth.uid() and e.status = 'active' and em.character_id = p_character_id
  ) then
    raise exception 'O personagem não está em uma expedição ativa.';
  end if;

  select i.id into v_item_id
  from public.inventory i
  join public.equipped_items ei on ei.inventory_item_id = i.id and ei.user_id = i.user_id
  where i.id = p_inventory_item_id and i.user_id = auth.uid() and ei.character_id = p_character_id
  for update of i, ei;

  if not found then
    raise exception 'Esse item não está equipado nesse personagem.';
  end if;

  delete from public.inventory i where i.id = v_item_id and i.user_id = auth.uid();

  return query
  update public.characters c
  set level = c.level + 1,
      unspent_attribute_points = c.unspent_attribute_points + 3,
      updated_at = now()
  where c.id = p_character_id and c.user_id = auth.uid()
  returning c.id, c.class_id, c.level, c.xp, c.unspent_attribute_points, v_item_id;
end;
$$;

revoke all on function public.player_oracle_sacrifice_equipment(uuid, uuid) from public, anon;
grant execute on function public.player_oracle_sacrifice_equipment(uuid, uuid) to authenticated;