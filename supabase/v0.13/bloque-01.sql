-- Trukeka · supabase/v0.13/bloque-01.sql · v0.01 · 2026-12-28
-- Explicación: los mensajes de contacto se responden desde el panel. La respuesta se guarda
-- con el mensaje, la persona recibe un aviso y ve todo en Contacto. Se puede repetir.
alter table public.contactos add column if not exists respuesta text
  check (char_length(respuesta) between 3 and 2000);

-- App: mis mensajes con su respuesta
create or replace function public.mis_contactos() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x.creado desc), '[]') from (
    select id, creado, motivo, texto, respuesta, atendido_en from contactos
    where usuario = auth.uid() order by creado desc limit 50) x;
$$;

-- Panel: responder (una sola respuesta por mensaje; queda atendido)
create or replace function public.admin_contacto_responder(p_id bigint, p_respuesta text) returns void
language plpgsql security definer set search_path = public as $$
declare v_usu uuid;
begin
  perform _solo_admin();
  if char_length(trim(coalesce(p_respuesta, ''))) < 3 then raise exception 'Escribe la respuesta'; end if;
  if char_length(trim(p_respuesta)) > 2000 then raise exception 'La respuesta es demasiado larga'; end if;
  v_usu := (select usuario from contactos where id = p_id and respuesta is null);
  if v_usu is null then raise exception 'Ese mensaje ya está respondido o no existe'; end if;
  update contactos set respuesta = trim(p_respuesta), atendido_en = now() where id = p_id and respuesta is null;
  if not found then raise exception 'Ese mensaje ya está respondido'; end if;
  perform _avisar(v_usu, 'Hemos respondido a tu mensaje de contacto', '#/contacto/mensajes');
end $$;

-- Cerrar sin responder o volver a pendientes. Lo ya respondido no se reabre.
create or replace function public.admin_contacto_atendido(p_id bigint, p_atendido boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _solo_admin();
  update contactos set atendido_en = case when p_atendido then now() end where id = p_id and respuesta is null;
end $$;

-- Ya no hace falta el email de la persona para responder
create or replace function public.admin_contactos() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return (select coalesce(jsonb_agg(x order by x.creado desc), '[]') from (
    select c.id, c.creado, c.motivo, c.texto, c.version, c.respuesta, c.atendido_en, p.nombre
    from contactos c join perfiles p on p.id = c.usuario
    order by (c.atendido_en is null) desc, c.creado desc limit 300) x);
end $$;

revoke execute on function public.mis_contactos(), public.admin_contacto_responder(bigint, text),
  public.admin_contacto_atendido(bigint, boolean), public.admin_contactos() from public, anon;
grant execute on function public.mis_contactos(), public.admin_contacto_responder(bigint, text),
  public.admin_contacto_atendido(bigint, boolean), public.admin_contactos() to authenticated;
