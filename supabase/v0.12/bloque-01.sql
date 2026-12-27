-- Trukeka · supabase/v0.12/bloque-01.sql · v0.01 · 2026-12-27
-- Explicación: formulario de contacto. Guarda los mensajes que la gente envía desde la app,
-- avisa a la administración y los muestra en el panel. Se puede repetir.
create table if not exists public.contactos (
  id bigint generated always as identity primary key,
  creado timestamptz not null default now(),
  usuario uuid not null references public.perfiles(id) on delete cascade,
  motivo text not null check (motivo in ('duda','fallo','sugerencia','otro')),
  texto text not null check (char_length(texto) between 3 and 2000),
  version text not null default '' check (char_length(version) <= 20),
  atendido_en timestamptz
);
create index if not exists contactos_usuario on public.contactos (usuario, creado desc);
alter table public.contactos enable row level security;
revoke all on public.contactos from public, anon, authenticated;

-- Enviar desde la app. También pueden las cuentas suspendidas.
create or replace function public.contactar(p_motivo text, p_texto text, p_version text default '') returns void
language plpgsql security definer set search_path = public as $$
declare v_yo uuid := auth.uid(); v_adm record;
begin
  if v_yo is null then raise exception 'No has iniciado sesión'; end if;
  if p_motivo is null or p_motivo not in ('duda','fallo','sugerencia','otro') then raise exception 'Elige un asunto'; end if;
  if char_length(trim(coalesce(p_texto, ''))) < 3 then raise exception 'Escribe tu mensaje'; end if;
  if (select count(*) from contactos where usuario = v_yo and creado > now() - interval '1 day') >= 5 then
    raise exception 'Has enviado muchos mensajes hoy. Prueba mañana o escribe al email de contacto';
  end if;
  insert into contactos(usuario, motivo, texto, version)
    values (v_yo, p_motivo, left(trim(p_texto), 2000), left(coalesce(p_version, ''), 20));
  for v_adm in select usuario from admins loop
    perform _avisar(v_adm.usuario, 'Nuevo mensaje de contacto de ' || (select nombre from perfiles where id = v_yo), 'admin/#mensajes');
  end loop;
end $$;

-- Panel: leer los mensajes y marcarlos como atendidos
create or replace function public.admin_contactos() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return (select coalesce(jsonb_agg(x order by x.creado desc), '[]') from (
    select c.id, c.creado, c.motivo, c.texto, c.version, c.atendido_en, p.nombre, u.email
    from contactos c join perfiles p on p.id = c.usuario left join auth.users u on u.id = c.usuario
    order by (c.atendido_en is null) desc, c.creado desc limit 300) x);
end $$;

create or replace function public.admin_contacto_atendido(p_id bigint, p_atendido boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _solo_admin();
  update contactos set atendido_en = case when p_atendido then now() end where id = p_id;
end $$;

revoke execute on function public.contactar(text, text, text), public.admin_contactos(),
  public.admin_contacto_atendido(bigint, boolean) from public, anon;
grant execute on function public.contactar(text, text, text), public.admin_contactos(),
  public.admin_contacto_atendido(bigint, boolean) to authenticated;

-- Limpieza diaria: un año después de atenderlos (lo dice la privacidad)
select cron.unschedule('trukeka-limpiar-contactos') where exists(select 1 from cron.job where jobname = 'trukeka-limpiar-contactos');
select cron.schedule('trukeka-limpiar-contactos', '37 4 * * *', $$
  delete from public.contactos where atendido_en < now() - interval '1 year';
$$);
