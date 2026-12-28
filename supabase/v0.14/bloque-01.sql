-- Trukeka · supabase/v0.14/bloque-01.sql · v0.01 · 2026-12-28
-- Explicación: cada consulta de contacto es una conversación. Las dos partes pueden escribir
-- las veces que haga falta y las respuestas ya enviadas se conservan. Se puede repetir.
create table if not exists public.contacto_mensajes (
  id bigint generated always as identity primary key,
  contacto bigint not null references public.contactos(id) on delete cascade,
  creado timestamptz not null default now(),
  de_admin boolean not null,
  texto text not null check (char_length(texto) between 3 and 2000)
);
create index if not exists contacto_mensajes_contacto on public.contacto_mensajes (contacto, id);
alter table public.contacto_mensajes enable row level security;
revoke all on public.contacto_mensajes from public, anon, authenticated;

-- Fecha del último mensaje; atendido_en pasa a ser la fecha de cierre
alter table public.contactos add column if not exists ultimo timestamptz;
update public.contactos set ultimo = coalesce(atendido_en, creado) where ultimo is null;
alter table public.contactos alter column ultimo set default now(), alter column ultimo set not null;

-- Las respuestas de la v0.27 pasan a la conversación
insert into public.contacto_mensajes(contacto, creado, de_admin, texto)
  select id, coalesce(atendido_en, now()), true, respuesta from public.contactos where respuesta is not null;
update public.contactos set respuesta = null where respuesta is not null;

-- 5 mensajes al día por persona, entre consultas nuevas y contestaciones
create or replace function public._contacto_limite(p_usuario uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if (select count(*) from contactos where usuario = p_usuario and creado > now() - interval '1 day')
   + (select count(*) from contacto_mensajes m join contactos c on c.id = m.contacto
      where c.usuario = p_usuario and not m.de_admin and m.creado > now() - interval '1 day') >= 5 then
    raise exception 'Has enviado muchos mensajes hoy. Prueba mañana o escribe al email de contacto';
  end if;
end $$;

create or replace function public.contactar(p_motivo text, p_texto text, p_version text default '') returns void
language plpgsql security definer set search_path = public as $$
declare v_yo uuid := auth.uid(); v_adm record;
begin
  if v_yo is null then raise exception 'No has iniciado sesión'; end if;
  if p_motivo is null or p_motivo not in ('duda','fallo','sugerencia','otro') then raise exception 'Elige un asunto'; end if;
  if char_length(trim(coalesce(p_texto, ''))) < 3 then raise exception 'Escribe tu mensaje'; end if;
  perform _contacto_limite(v_yo);
  insert into contactos(usuario, motivo, texto, version)
    values (v_yo, p_motivo, left(trim(p_texto), 2000), left(coalesce(p_version, ''), 20));
  for v_adm in select usuario from admins loop
    perform _avisar(v_adm.usuario, 'Nuevo mensaje de contacto de ' || (select nombre from perfiles where id = v_yo), 'admin/#mensajes');
  end loop;
end $$;

-- App: seguir una consulta mía. Si estaba cerrada, se reabre.
create or replace function public.contacto_escribir(p_id bigint, p_texto text) returns void
language plpgsql security definer set search_path = public as $$
declare v_yo uuid := auth.uid(); v_adm record;
begin
  if v_yo is null then raise exception 'No has iniciado sesión'; end if;
  if char_length(trim(coalesce(p_texto, ''))) < 3 then raise exception 'Escribe tu mensaje'; end if;
  if not exists(select 1 from contactos where id = p_id and usuario = v_yo) then raise exception 'Consulta no encontrada'; end if;
  perform _contacto_limite(v_yo);
  insert into contacto_mensajes(contacto, de_admin, texto) values (p_id, false, left(trim(p_texto), 2000));
  update contactos set ultimo = now(), atendido_en = null where id = p_id;
  for v_adm in select usuario from admins loop
    perform _avisar(v_adm.usuario, (select nombre from perfiles where id = v_yo) || ' ha contestado en su consulta', 'admin/#mensajes');
  end loop;
end $$;

-- Panel: responder las veces que haga falta. Si estaba cerrada, se reabre.
create or replace function public.admin_contacto_responder(p_id bigint, p_respuesta text) returns void
language plpgsql security definer set search_path = public as $$
declare v_usu uuid := (select usuario from contactos where id = p_id);
begin
  perform _solo_admin();
  if char_length(trim(coalesce(p_respuesta, ''))) < 3 then raise exception 'Escribe la respuesta'; end if;
  if char_length(trim(p_respuesta)) > 2000 then raise exception 'La respuesta es demasiado larga'; end if;
  if v_usu is null then raise exception 'Esa consulta ya no existe'; end if;
  insert into contacto_mensajes(contacto, de_admin, texto) values (p_id, true, trim(p_respuesta));
  update contactos set ultimo = now(), atendido_en = null where id = p_id;
  perform _avisar(v_usu, 'Hemos respondido a tu consulta', '#/contacto/' || p_id);
end $$;

-- Panel: cerrar o reabrir
create or replace function public.admin_contacto_atendido(p_id bigint, p_atendido boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _solo_admin();
  update contactos set atendido_en = case when p_atendido then now() end where id = p_id;
end $$;

-- Una consulta con su conversación. «respuesta» la usan las versiones anteriores de la app.
create or replace function public._contacto_json(c public.contactos) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'creado', c.creado, 'motivo', c.motivo, 'texto', c.texto,
    'version', c.version, 'atendido_en', c.atendido_en, 'ultimo', c.ultimo,
    'respuesta', (select m.texto from contacto_mensajes m where m.contacto = c.id and m.de_admin order by m.id desc limit 1),
    'respondida', coalesce((select m.de_admin from contacto_mensajes m where m.contacto = c.id order by m.id desc limit 1), false),
    'mensajes', (select coalesce(jsonb_agg(jsonb_build_object('creado', m.creado, 'de_admin', m.de_admin, 'texto', m.texto) order by m.id), '[]')
      from contacto_mensajes m where m.contacto = c.id));
$$;

create or replace function public.mis_contactos() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(_contacto_json(x) order by x.ultimo desc), '[]') from (
    select * from contactos where usuario = auth.uid() order by ultimo desc limit 50) x;
$$;

create or replace function public.admin_contactos() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return (select coalesce(jsonb_agg(_contacto_json(c) || jsonb_build_object('nombre', p.nombre) order by c.ultimo desc), '[]')
    from contactos c join perfiles p on p.id = c.usuario
    where c.id in (select id from contactos order by (atendido_en is null) desc, ultimo desc limit 300));
end $$;

revoke execute on function public._contacto_limite(uuid), public._contacto_json(public.contactos) from public, anon, authenticated;
revoke execute on function public.contactar(text, text, text), public.contacto_escribir(bigint, text), public.mis_contactos(),
  public.admin_contacto_responder(bigint, text), public.admin_contacto_atendido(bigint, boolean), public.admin_contactos() from public, anon;
grant execute on function public.contactar(text, text, text), public.contacto_escribir(bigint, text), public.mis_contactos(),
  public.admin_contacto_responder(bigint, text), public.admin_contacto_atendido(bigint, boolean), public.admin_contactos() to authenticated;

-- Limpieza diaria: un año después del último mensaje (lo dice la privacidad)
select cron.unschedule('trukeka-limpiar-contactos') where exists(select 1 from cron.job where jobname = 'trukeka-limpiar-contactos');
select cron.schedule('trukeka-limpiar-contactos', '37 4 * * *', $$
  delete from public.contactos where ultimo < now() - interval '1 year';
$$);
