-- Trukeka · supabase/migracion-v0.07.sql · v0.01 · 2026-12-21
-- Explicación: validación en el servidor (revisión de mínimos de diciembre). La app ya
-- limita estos campos, pero alguien podría saltarse la app y llamar a la base de datos
-- directamente. Topes iguales a los de la app:
--   - fotos: como mucho 4 y solo del almacén de Trukeka (nada de enlaces externos)
--   - piezas entre 1 y 100.000; textos con longitud máxima
-- "not valid": no revisa lo que ya existe, solo lo nuevo o lo que se edite.
-- Se pega entera en el SQL Editor de Supabase y se ejecuta una vez (se puede repetir).

create or replace function public._fotos_validas(p text[]) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(cardinality(p), 0) <= 4 and coalesce(bool_and(
    f like 'https://uctiwxuaejmolxliimem.supabase.co/storage/v1/object/public/fotos/%'), true)
  from unnest(p) f;
$$;
revoke execute on function public._fotos_validas from public, anon;
grant execute on function public._fotos_validas to authenticated;

alter table public.articulos drop constraint if exists articulos_limites;
alter table public.articulos add constraint articulos_limites check (
  _fotos_validas(fotos)
  and char_length(descripcion) <= 1000
  and (piezas is null or piezas between 1 and 100000)
  and char_length(coalesce(marca, '')) <= 120 and char_length(coalesce(autor, '')) <= 120
  and char_length(coalesce(editorial, '')) <= 120 and char_length(coalesce(idioma, '')) <= 60
  and char_length(coalesce(estado_puzzle, '')) <= 60 and char_length(coalesce(estado_caja, '')) <= 60
  and char_length(coalesce(estado_libro, '')) <= 60
) not valid;

alter table public.perfiles drop constraint if exists perfiles_limites;
alter table public.perfiles add constraint perfiles_limites check (char_length(pueblo) <= 60) not valid;

alter table public.operaciones drop constraint if exists operaciones_limites;
alter table public.operaciones add constraint operaciones_limites check (char_length(coalesce(nota_devolucion, '')) <= 200) not valid;

alter table public.val_usuarios drop constraint if exists val_usuarios_limites;
alter table public.val_usuarios add constraint val_usuarios_limites check (char_length(comentario) <= 300) not valid;
alter table public.val_articulos drop constraint if exists val_articulos_limites;
alter table public.val_articulos add constraint val_articulos_limites check (char_length(comentario) <= 300) not valid;
