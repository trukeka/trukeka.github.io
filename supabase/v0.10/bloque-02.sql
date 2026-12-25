-- Trukeka · supabase/v0.10/bloque-02.sql · v0.01 · 2026-12-24
-- Explicación: notificaciones al móvil (2 de 2). Cada aviso y cada mensaje del chat se
-- apunta en la cola y se despierta a la función «notificar», que los envía. Se puede repetir.

-- Llama a la función de envío. No lleva datos ni claves: solo le dice que mire la cola.
create or replace function public._push_despertar() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(url := 'https://uctiwxuaejmolxliimem.supabase.co/functions/v1/notificar',
    body := '{}'::jsonb, timeout_milliseconds := 20000);
end $$;

-- Si algo falla aquí, el aviso o el mensaje se guarda igual.
create or replace function public._push_aviso() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists(select 1 from push_dispositivos where usuario = new.usuario) then
    insert into push_cola(usuario, titulo, texto, enlace, etiqueta)
      values (new.usuario, 'Trukeka', left(new.texto, 300), coalesce(nullif(new.enlace, ''), '#/avisos'), 'aviso-' || new.id);
    perform _push_despertar();
  end if;
  return null;
exception when others then
  raise warning 'push aviso: %', sqlerrm;
  return null;
end $$;

create or replace function public._push_mensaje() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_para uuid;
begin
  v_para := (select case when c.a = new.autor then c.b else c.a end from conversaciones c where c.id = new.conversacion);
  if exists(select 1 from push_dispositivos where usuario = v_para) then
    insert into push_cola(usuario, titulo, texto, enlace, etiqueta)
      values (v_para, (select nombre from perfiles where id = new.autor), left(new.texto, 140),
        '#/chat/' || new.conversacion, 'chat-' || new.conversacion);
    perform _push_despertar();
  end if;
  return null;
exception when others then
  raise warning 'push mensaje: %', sqlerrm;
  return null;
end $$;

drop trigger if exists trukeka_push_aviso on public.avisos;
create trigger trukeka_push_aviso after insert on public.avisos
  for each row execute function public._push_aviso();
drop trigger if exists trukeka_push_mensaje on public.mensajes;
create trigger trukeka_push_mensaje after insert on public.mensajes
  for each row when (new.autor is not null) execute function public._push_mensaje();

-- Solo para la función «notificar» (service_role) ------------------------------------
create or replace function public.push_claves(p_publica text default null, p_privada text default null) returns json
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from ajustes where id = 1 for update;
  if p_publica is not null and (select clave_push from ajustes where id = 1) is null then
    delete from vault.secrets where name = 'push_privada';
    perform vault.create_secret(p_privada, 'push_privada', 'Notificaciones de Trukeka');
    update ajustes set clave_push = p_publica where id = 1;
  end if;
  return (select json_build_object('publica', clave_push, 'privada',
    (select decrypted_secret from vault.decrypted_secrets where name = 'push_privada'))
    from ajustes where id = 1 and clave_push is not null);
end $$;

-- Entrega lo pendiente. Lo que no se confirme en 2 minutos se reintenta, hasta 3 veces.
create or replace function public.push_tomar() returns json
language sql security definer set search_path = public as $$
  with t as (
    update push_cola set tomado = now(), intentos = intentos + 1 where id in (
      select id from push_cola where intentos < 3 and (tomado is null or tomado < now() - interval '2 minutes')
      order by id limit 50 for update skip locked)
    returning *)
  select coalesce(json_agg(json_build_object('id', t.id, 'titulo', t.titulo, 'texto', t.texto, 'enlace', t.enlace,
    'etiqueta', t.etiqueta, 'moviles', (select coalesce(json_agg(json_build_object('endpoint', d.punto,
      'keys', json_build_object('p256dh', d.p256dh, 'auth', d.auth))), '[]'::json)
      from push_dispositivos d where d.usuario = t.usuario)) order by t.id), '[]'::json) from t;
$$;

create or replace function public.push_terminar(p_enviados bigint[], p_muertos text[]) returns void
language sql security definer set search_path = public as $$
  delete from push_cola where id = any(p_enviados);
  delete from push_dispositivos where punto = any(p_muertos);
$$;

revoke execute on function public._push_despertar(), public._push_aviso(), public._push_mensaje(),
  public.push_claves(text, text), public.push_tomar(), public.push_terminar(bigint[], text[]) from public, anon, authenticated;
grant execute on function public.push_claves(text, text), public.push_tomar(), public.push_terminar(bigint[], text[]) to service_role;

-- Cada 5 minutos: reintenta lo que quedó a medias y borra lo que tenga más de 6 horas
select cron.unschedule('trukeka-push') where exists(select 1 from cron.job where jobname = 'trukeka-push');
select cron.schedule('trukeka-push', '*/5 * * * *', $$
  delete from public.push_cola where creado < now() - interval '6 hours';
  select public._push_despertar() where exists(select 1 from public.push_cola where intentos < 3)
    or exists(select 1 from public.ajustes where clave_push is null);
$$);

-- Primera llamada: crea las claves
select public._push_despertar();
