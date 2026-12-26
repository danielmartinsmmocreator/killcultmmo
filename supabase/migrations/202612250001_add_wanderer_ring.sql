-- Catálogo do Anel do Peregrino, recompensa exclusiva do encontro raro.
insert into public.item_catalog (definition_id, slot, min_level, allowed_classes)
values ('wanderer-ring', 'ring', 1, null)
on conflict (definition_id) do update
set slot = excluded.slot,
    min_level = excluded.min_level,
    allowed_classes = excluded.allowed_classes;
