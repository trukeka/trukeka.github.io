-- Trukeka · supabase/migracion-v0.04.sql · v0.04 · 2026-12-13
-- Explicacion: normaliza el pueblo al guardarlo (espacios, mayusculas y la grafia ya
-- existente aunque cambien las tildes) y da la lista de pueblos para el alta.
create or replace function public._sin_tildes(t text) returns text
language sql immutable set search_path = public as $$
  select translate(lower(coalesce(t, '')), chr(225)||chr(233)||chr(237)||chr(243)||chr(250)||chr(252)||chr(224)||chr(232)||chr(242), 'aeiouuaeo');
$$;

create or replace function public._normalizar_pueblo() returns trigger
language plpgsql security definer set search_path = public as $$
declare v text; v_existente text;
begin
  v := regexp_replace(trim(coalesce(new.pueblo, '')), '\s+', ' ', 'g');
  if v = '' then new.pueblo := ''; return new; end if;
  v := initcap(v);
  v := regexp_replace(v, ' De ', ' de ', 'g');
  v := regexp_replace(v, ' Del ', ' del ', 'g');
  v := regexp_replace(v, ' La ', ' la ', 'g');
  v := regexp_replace(v, ' Las ', ' las ', 'g');
  v := regexp_replace(v, ' Los ', ' los ', 'g');
  v := regexp_replace(v, ' El ', ' el ', 'g');
  v := regexp_replace(v, ' Y ', ' y ', 'g');
  v_existente := (select pueblo from perfiles where id <> new.id and _sin_tildes(pueblo) = _sin_tildes(v)
                   order by creado limit 1);
  new.pueblo := coalesce(v_existente, v);
  return new;
end $$;

drop trigger if exists trukeka_normalizar_pueblo on public.perfiles;
create trigger trukeka_normalizar_pueblo before insert or update of pueblo on public.perfiles
  for each row execute function public._normalizar_pueblo();

update public.perfiles set pueblo = pueblo;

create or replace function public.pueblos() returns setof text
language sql stable security definer set search_path = public as $$
  select distinct pueblo from perfiles where pueblo <> '' order by 1;
$$;

revoke execute on function public._sin_tildes, public._normalizar_pueblo from public, anon, authenticated;
grant execute on function public.pueblos to anon, authenticated;
