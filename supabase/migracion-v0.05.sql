-- Trukeka · supabase/migracion-v0.05.sql · v0.01 · 2026-12-19
-- Explicación: mínimos para la prueba.
--   1. Borrar la cuenta desde la app (función borrar_cuenta).
--   2. Quien invitó a alguien puede borrar su cuenta (la invitación queda sin aval).
--   3. Cada usuario puede ver sus propias fotos en el almacén, para poder borrarlas.
--   4. Avisos del asesor de seguridad de Supabase: search_path fijo y funciones
--      internas que no deben poder llamarse desde la app.
-- Se pega entera en el SQL Editor de Supabase y se ejecuta una vez.

-- 1 y 2. Borrar cuenta ------------------------------------------------------------
alter table public.perfiles drop constraint if exists perfiles_invitado_por_fkey;
alter table public.perfiles add constraint perfiles_invitado_por_fkey
  foreign key (invitado_por) references public.perfiles(id) on delete set null;

-- p_comprobar = true: solo comprueba si se puede borrar (la app lo usa antes de
-- borrar las fotos). p_comprobar = false: borra la cuenta y todo lo suyo.
create or replace function public.borrar_cuenta(p_comprobar boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare v_yo uuid := auth.uid();
begin
  if v_yo is null then raise exception 'No has iniciado sesión'; end if;
  if exists (select 1 from operaciones
             where (dueno = v_yo or receptor = v_yo)
               and estado in ('pedida', 'reservada', 'en_curso')) then
    raise exception 'Antes de borrar la cuenta, cierra los préstamos en curso y cancela o responde las peticiones pendientes (en Préstamos).';
  end if;
  if p_comprobar then return; end if;
  -- Operaciones ya cerradas en las que participó (las de sus artículos caen solas).
  delete from operaciones where dueno = v_yo or receptor = v_yo;
  -- Al borrar el usuario de Auth se borra en cascada su perfil y todo lo demás.
  delete from auth.users where id = v_yo;
end $$;

revoke execute on function public.borrar_cuenta(boolean) from public, anon;
grant execute on function public.borrar_cuenta(boolean) to authenticated;

-- 3. Ver las fotos propias (para listarlas y borrarlas) ---------------------------
drop policy if exists "fotos_ver_propias" on storage.objects;
create policy "fotos_ver_propias" on storage.objects for select to authenticated
  using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);

-- 4. Avisos del asesor ------------------------------------------------------------
alter function public.ping() set search_path = public;
alter function public._yo() set search_path = public;
-- Funciones de disparador: solo las usa la base de datos, nunca la app.
revoke execute on function public._nuevo_usuario() from public, anon, authenticated;
revoke execute on function public._tras_mensaje() from public, anon, authenticated;
