create or replace function public.player_oracle_sacrifice_equipment(p_character_id uuid, p_inventory_item_id uuid)
returns table(character_id uuid, class_id text, level integer, xp integer, unspent_attribute_points integer, sacrificed_item_id uuid)
language plpgsql security definer set search_path to ''
as $function$
declare v_character public.characters%rowtype; v_item_id uuid; v_expedition_id uuid;
begin
  if auth.uid() is null then raise exception 'Autenticação necessária.'; end if;
  select c.* into v_character from public.characters c where c.id=p_character_id and c.user_id=auth.uid() for update;
  if not found then raise exception 'Personagem não encontrado ou sem permissão.'; end if;
  if v_character.level>=999 then raise exception 'O personagem já atingiu o nível máximo.'; end if;
  select e.id into v_expedition_id from public.expeditions e
  join public.expedition_members em on em.expedition_id=e.id and em.user_id=e.user_id
  where e.user_id=auth.uid() and e.status='active' and em.character_id=p_character_id
    and e.state_snapshot ->> 'oraclePending'='true' for update of e;
  if not found then raise exception 'O encontro do Oráculo não está ativo para esse personagem.'; end if;
  select i.id into v_item_id from public.inventory i
  join public.equipped_items ei on ei.inventory_item_id=i.id and ei.user_id=i.user_id
  where i.id=p_inventory_item_id and i.user_id=auth.uid() and ei.character_id=p_character_id
  for update of i,ei;
  if not found then raise exception 'Esse item não está equipado nesse personagem.'; end if;
  if exists(select 1 from public.inventory i where i.id=v_item_id and i.user_id=auth.uid()
    and i.item_definition_id='wanderer-ring') then
    raise exception 'O Anel do Peregrino é uma relíquia indestrutível e não pode ser sacrificado ao Oráculo.';
  end if;
  delete from public.inventory i where i.id=v_item_id and i.user_id=auth.uid();
  return query update public.characters c set level=c.level+1,
    unspent_attribute_points=c.unspent_attribute_points+3, updated_at=now()
    where c.id=p_character_id and c.user_id=auth.uid()
    returning c.id,c.class_id,c.level,c.xp,c.unspent_attribute_points,v_item_id;
  update public.expeditions e set state_snapshot=jsonb_set(coalesce(e.state_snapshot,'{}'::jsonb),
    '{oraclePending}','false'::jsonb,true), last_activity_at=now()
    where e.id=v_expedition_id and e.user_id=auth.uid();
end;
$function$;
revoke all on function public.player_oracle_sacrifice_equipment(uuid,uuid) from public;
grant execute on function public.player_oracle_sacrifice_equipment(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
