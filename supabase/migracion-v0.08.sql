-- Trukeka · supabase/migracion-v0.08.sql · v0.01 · 2026-12-24
-- Explicación: alta con el código primero y lista de avisos para quien no tiene código.
--   1. Límite de intentos por conexión: nadie puede probar códigos a lo bruto.
--   2. validar_codigo: primer paso del alta. El código se vuelve a comprobar y se gasta
--      al crear la cuenta (disparador _nuevo_usuario, que no cambia).
--   3. Códigos nuevos de 8 caracteres y al azar de verdad (los de 6 ya creados siguen valiendo).
--   4. Lista de avisos: email de quien pide que le avisemos cuando se abra el registro,
--      confirmado con un código que envía la función supabase/functions/lista-avisos.
--   5. Panel: ver la lista y borrar a los ya avisados.
--   6. Limpieza cada hora.
-- Son 3 bloques. Se pegan en orden en el SQL Editor de Supabase (se pueden repetir).
-- Hay que aplicarlos ANTES de publicar la app v0.14; la v0.12 y la v0.13 siguen funcionando.

-- ===== BLOQUE 1 de 3: límite de intentos y comprobar el código =====

create table if not exists public.intentos_alta (
  id bigint generated always as identity primary key,
  tipo text not null,
  huella text not null,   -- la IP cifrada con una sal secreta, nunca la IP
  creado timestamptz not null default now()
);
create index if not exists intentos_alta_buscar on public.intentos_alta (tipo, huella, creado);
alter table public.intentos_alta enable row level security;
revoke all on public.intentos_alta from anon, authenticated;

create table if not exists public.sal_intentos (
  id int primary key default 1 check (id = 1),
  sal text not null default gen_random_uuid()::text || gen_random_uuid()::text
);
insert into public.sal_intentos default values on conflict do nothing;
alter table public.sal_intentos enable row level security;
revoke all on public.sal_intentos from anon, authenticated;

-- Huella de quien llama. cf-connecting-ip la pone el proxy de Supabase; el primer valor de
-- x-forwarded-for lo puede inventar el cliente, así que de esa cabecera solo vale el último.
create or replace function public._huella() returns text
language sql stable security definer set search_path = public as $$
  select encode(sha256(convert_to(s.sal || coalesce(
    nullif(h.c->>'cf-connecting-ip', ''),
    nullif(trim(split_part(h.c->>'x-forwarded-for', ',', -1)), ''), 'sin-ip'), 'UTF8')), 'hex')
  from sal_intentos s, (select nullif(current_setting('request.headers', true), '')::jsonb as c) h
  where s.id = 1;
$$;

-- ¿Ha llegado al máximo en la última hora? El cerrojo evita saltárselo con peticiones a la vez.
create or replace function public._al_limite(p_tipo text, p_max int) returns boolean
language plpgsql security definer set search_path = public as $$
declare v text := _huella();
begin
  perform pg_advisory_xact_lock(hashtext(p_tipo || v));
  return (select count(*) from intentos_alta
          where tipo = p_tipo and huella = v and creado > now() - interval '1 hour') >= p_max;
end $$;

-- null = código bueno; si no, el texto del error. Solo cuentan los fallos.
create or replace function public._problema_codigo(p_codigo text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if _al_limite('codigo', 15) then
    return 'Demasiados intentos. Prueba de nuevo dentro de una hora';
  end if;
  if exists(select 1 from invitaciones where codigo = upper(trim(coalesce(p_codigo, ''))) and usado_por is null
            and (caduca is null or caduca > now())) then
    return null;
  end if;
  insert into intentos_alta(tipo, huella) values ('codigo', _huella());
  return 'Código de invitación no válido, caducado (duran 24 horas) o ya usado';
end $$;

create or replace function public.validar_codigo(p_codigo text) returns text
language sql security definer set search_path = public as $$
  select _problema_codigo(p_codigo);
$$;

create or replace function public.hace_falta_codigo() returns boolean
language sql stable security definer set search_path = public as $$
  select invitacion_obligatoria from ajustes where id = 1;
$$;

-- Segundo paso: comprueba primero el código, así sin código no se averigua qué nombres existen.
create or replace function public.comprobar_alta(p_nombre text, p_codigo text) returns text
language plpgsql volatile security definer set search_path = public as $$
declare v text;
begin
  if (select invitacion_obligatoria from ajustes where id = 1) then
    v := _problema_codigo(p_codigo);
    if v is not null then return v; end if;
  end if;
  if char_length(trim(coalesce(p_nombre,''))) < 2 then return 'El nombre de usuario debe tener al menos 2 letras'; end if;
  if exists(select 1 from perfiles where lower(nombre) = lower(trim(p_nombre))) then return 'Ese nombre de usuario ya existe'; end if;
  return null;
end $$;

revoke execute on function public._huella, public._al_limite, public._problema_codigo from public, anon, authenticated;
revoke execute on function public.validar_codigo, public.hace_falta_codigo, public.comprobar_alta from public;
grant execute on function public.validar_codigo, public.hace_falta_codigo, public.comprobar_alta to anon, authenticated;

-- ===== BLOQUE 2 de 3: códigos más difíciles de adivinar =====

-- 8 caracteres de 32 posibles (sin I, O, 0 ni 1, que se confunden): más de un billón.
create or replace function public._codigo_nuevo() returns text
language plpgsql security definer set search_path = public as $$
declare v text; h bytea;
begin
  loop
    h := sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()));
    v := 'TK-' || (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (get_byte(h, i) & 31) + 1, 1), '')
                   from generate_series(0, 7) i);
    exit when not exists(select 1 from invitaciones where codigo = v);
  end loop;
  return v;
end $$;

create or replace function public.crear_invitacion() returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if auth.uid() is null then raise exception 'Sin sesión'; end if;
  if (select count(*) from invitaciones where creado_por = auth.uid() and usado_por is null
      and (caduca is null or caduca > now())) >= 5 then
    raise exception 'Ya tienes 5 códigos sin usar';
  end if;
  v := _codigo_nuevo();
  insert into invitaciones(codigo, creado_por, caduca)
    values (v, auth.uid(), case when _es_admin() then null else now() + interval '24 hours' end);
  return v;
end $$;

create or replace function public.admin_crear_invitaciones(p_n int default 1) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _solo_admin();
  for k in 1..least(greatest(coalesce(p_n, 1), 1), 20) loop
    insert into invitaciones(codigo, creado_por) values (_codigo_nuevo(), auth.uid());
  end loop;
  perform _registrar('crear_invitaciones', '', p_n || ' códigos');
end $$;

revoke execute on function public._codigo_nuevo from public, anon, authenticated;
revoke execute on function public.crear_invitacion, public.admin_crear_invitaciones from public, anon;
grant execute on function public.crear_invitacion, public.admin_crear_invitaciones to authenticated;

-- ===== BLOQUE 3 de 3: lista de avisos =====

-- Solo lo imprescindible: el email confirmado y la prueba del consentimiento (cuándo y con qué texto).
create table if not exists public.lista_avisos (
  email text primary key check (char_length(email) <= 254),
  consentimiento text not null check (char_length(consentimiento) between 1 and 40),
  creado timestamptz not null default now()
);
alter table public.lista_avisos enable row level security;
revoke all on public.lista_avisos from anon, authenticated;

-- Quien ha escrito su email pero aún no ha confirmado con el código. Se borra en un día.
create table if not exists public.lista_pendientes (
  email text primary key check (char_length(email) <= 254),
  consentimiento text not null check (char_length(consentimiento) between 1 and 40),
  vale uuid unique,            -- de un solo uso: autoriza a enviar un correo
  codigo text,                 -- cifrado; el código solo va en el correo
  codigo_en timestamptz,
  fallos int not null default 0,
  envios int not null default 0,
  creado timestamptz not null default now()
);
alter table public.lista_pendientes enable row level security;
revoke all on public.lista_pendientes from anon, authenticated;

create or replace function public._cifrar_codigo(p_email text, p_codigo text) returns text
language sql stable security definer set search_path = public as $$
  select encode(sha256(convert_to(sal || p_email || ':' || p_codigo, 'UTF8')), 'hex') from sal_intentos where id = 1;
$$;

-- Paso 1: devuelve un vale para que la función lista-avisos envíe el código. Responde igual
-- esté o no el email en la lista. Límites: 5 envíos por hora y conexión, 3 al día por email,
-- uno por minuto al mismo email y 100 al día en total.
create or replace function public.apuntarme_aviso(p_email text, p_consentimiento text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v text := lower(trim(coalesce(p_email, ''))); v_vale uuid := gen_random_uuid(); p lista_pendientes;
begin
  if v !~ '^[^@[:space:],;<>"]+@[^@[:space:],;<>"]+\.[^@[:space:],;<>".]{2,}$' or char_length(v) > 254 then
    raise exception 'Revisa el email: no parece correcto';
  end if;
  if coalesce(p_consentimiento, '') = '' then raise exception 'Falta tu consentimiento'; end if;
  if _al_limite('envio', 5) then raise exception 'Demasiados intentos. Prueba de nuevo dentro de una hora'; end if;
  perform pg_advisory_xact_lock(hashtext('lista-envios'));
  if (select count(*) from intentos_alta where tipo = 'envio' and creado > now() - interval '1 day') >= 100 then
    raise exception 'Ahora mismo no podemos apuntarte. Prueba mañana';
  end if;
  delete from lista_pendientes where creado < now() - interval '1 day';
  p := (select t from lista_pendientes t where email = v);
  if p.envios >= 3 then raise exception 'Ya te hemos enviado varios códigos hoy. Prueba mañana'; end if;
  if p.codigo_en > now() - interval '1 minute' then raise exception 'Acabamos de enviarte un código. Espera un minuto para pedir otro'; end if;
  insert into intentos_alta(tipo, huella) values ('envio', _huella());
  insert into lista_pendientes(email, consentimiento, vale) values (v, left(p_consentimiento, 40), v_vale)
    on conflict (email) do update set consentimiento = excluded.consentimiento, vale = excluded.vale;
  return v_vale;
end $$;

-- Paso 2: solo la llama la función lista-avisos (clave de servidor). Gasta el vale y crea el código.
create or replace function public.preparar_envio(p_vale uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_email text; v_codigo text;
begin
  v_codigo := lpad(((('x' || substr(encode(sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())), 'hex'), 1, 12))::bit(48)::bigint) % 1000000)::text, 6, '0');
  perform 1 from lista_pendientes where vale = p_vale for update;
  v_email := (select email from lista_pendientes where vale = p_vale and envios < 3);
  if v_email is null then return null; end if;
  update lista_pendientes set vale = null, codigo = _cifrar_codigo(email, v_codigo), codigo_en = now(), fallos = 0, envios = envios + 1
    where email = v_email;
  return jsonb_build_object('email', v_email, 'codigo', v_codigo);
end $$;

-- Paso 3: con el código correcto entra en la lista. null = hecho; si no, el texto del error.
-- El código vale 30 minutos y admite 5 fallos.
create or replace function public.confirmar_aviso(p_email text, p_codigo text) returns text
language plpgsql security definer set search_path = public as $$
declare v text := lower(trim(coalesce(p_email, ''))); p lista_pendientes;
begin
  if _al_limite('confirmar', 20) then return 'Demasiados intentos. Prueba de nuevo dentro de una hora'; end if;
  perform 1 from lista_pendientes where email = v for update;
  p := (select t from lista_pendientes t where email = v);
  if p.codigo = _cifrar_codigo(v, trim(coalesce(p_codigo, ''))) and p.fallos < 5 and p.codigo_en > now() - interval '30 minutes' then
    insert into lista_avisos(email, consentimiento) values (v, p.consentimiento) on conflict (email) do nothing;
    delete from lista_pendientes where email = v;
    return null;
  end if;
  update lista_pendientes set fallos = fallos + 1 where email = v;
  insert into intentos_alta(tipo, huella) values ('confirmar', _huella());
  return 'Código no válido o caducado. Revísalo o pide otro';
end $$;

-- Retirar el consentimiento: igual de fácil que darlo.
create or replace function public.quitarme_aviso(p_email text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if _al_limite('lista', 10) then raise exception 'Demasiados intentos. Prueba de nuevo dentro de una hora'; end if;
  insert into intentos_alta(tipo, huella) values ('lista', _huella());
  delete from lista_avisos where email = lower(trim(coalesce(p_email, '')));
  -- si había un código pendiente deja de valer (la fila cuenta para el límite diario y se borra en un día)
  update lista_pendientes set vale = null, codigo = null where email = lower(trim(coalesce(p_email, '')));
end $$;

create or replace function public.admin_lista_avisos() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return (select coalesce(jsonb_agg(x order by x.creado), '[]') from (
    select l.email, l.creado, l.consentimiento from lista_avisos l
    where not exists(select 1 from auth.users u where lower(u.email) = l.email)) x);
end $$;

-- En el registro queda cuántos se borran, nunca los emails.
create or replace function public.admin_borrar_avisos(p_emails text[]) returns void
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform _solo_admin();
  delete from lista_avisos where email = any(p_emails);
  get diagnostics n = row_count;
  perform _registrar('borrar_avisos', '', n || ' emails de la lista de avisos');
end $$;

revoke execute on function public._cifrar_codigo, public.preparar_envio from public, anon, authenticated;
grant execute on function public.preparar_envio to service_role;
revoke execute on function public.apuntarme_aviso, public.confirmar_aviso, public.quitarme_aviso from public;
grant execute on function public.apuntarme_aviso, public.confirmar_aviso, public.quitarme_aviso to anon, authenticated;
revoke execute on function public.admin_lista_avisos, public.admin_borrar_avisos from public, anon;
grant execute on function public.admin_lista_avisos, public.admin_borrar_avisos to authenticated;

-- Limpieza cada hora: intentos y emails sin confirmar de más de un día, emails de más de 12 meses y de quien ya tiene cuenta
select cron.unschedule('trukeka-limpiar-lista') where exists(select 1 from cron.job where jobname = 'trukeka-limpiar-lista');
select cron.schedule('trukeka-limpiar-lista', '27 * * * *', $$
  delete from public.intentos_alta where creado < now() - interval '1 day';
  delete from public.lista_pendientes where creado < now() - interval '1 day';
  delete from public.lista_avisos l where l.creado < now() - interval '12 months'
    or exists(select 1 from auth.users u where lower(u.email) = l.email);
$$);

-- La política de privacidad promete avisar en la app cuando cambia
insert into public.avisos(usuario, texto, enlace)
  select p.id, 'Hemos actualizado la política de privacidad: ahora incluye la lista de avisos para quien no tiene invitación y la protección de los códigos. Puedes leerla en Perfil.', '#/cuenta'
  from public.perfiles p
  where not exists(select 1 from public.avisos a where a.usuario = p.id and a.texto like 'Hemos actualizado la política de privacidad: ahora incluye la lista%');
