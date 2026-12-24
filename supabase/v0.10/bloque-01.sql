-- Trukeka · supabase/v0.10/bloque-01.sql · v0.01 · 2026-12-24
-- Explicación: notificaciones al móvil (1 de 2). Tablas de móviles y de envíos pendientes,
-- y funciones para activar y desactivar desde la app. Se puede repetir.
create extension if not exists pg_net;

-- Clave pública con la que el móvil comprueba que avisa Trukeka. La privada va en Vault.
-- Las crea sola la función «notificar» la primera vez.
alter table public.ajustes add column if not exists clave_push text;

create table if not exists public.push_dispositivos (
  punto text primary key check (char_length(punto) <= 1000 and punto ~
    '^https://(fcm\.googleapis\.com|jmt17\.google\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/'),
  usuario uuid not null references public.perfiles(id) on delete cascade,
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{20,30}$'),
  creado timestamptz not null default now(),
  visto timestamptz not null default now()
);
create index if not exists push_dispositivos_usuario on public.push_dispositivos(usuario);

create table if not exists public.push_cola (
  id bigint generated always as identity primary key,
  usuario uuid not null references public.perfiles(id) on delete cascade,
  titulo text not null,
  texto text not null,
  enlace text not null,
  etiqueta text not null,
  creado timestamptz not null default now(),
  tomado timestamptz,
  intentos int not null default 0
);

-- Nadie las lee ni las escribe desde la app: solo a través de las funciones
alter table public.push_dispositivos enable row level security;
alter table public.push_cola enable row level security;
revoke all on public.push_dispositivos, public.push_cola from public, anon, authenticated;

-- Activar en este móvil. Un móvil es de una sola cuenta: la última que lo activa.
create or replace function public.push_activar(p_punto text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Entra en tu cuenta'; end if;
  insert into push_dispositivos(punto, usuario, p256dh, auth) values (p_punto, auth.uid(), p_p256dh, p_auth)
    on conflict (punto) do update set usuario = excluded.usuario, p256dh = excluded.p256dh,
      auth = excluded.auth, visto = now();
  -- como mucho 10 móviles por cuenta: se quitan los que hace más que no se usan
  delete from push_dispositivos where punto in (
    select punto from push_dispositivos where usuario = auth.uid() order by visto desc offset 10);
end $$;

create or replace function public.push_desactivar(p_punto text) returns void
language sql security definer set search_path = public as $$
  delete from push_dispositivos where punto = p_punto and usuario = auth.uid();
$$;

revoke execute on function public.push_activar(text, text, text), public.push_desactivar(text) from public, anon;
grant execute on function public.push_activar(text, text, text), public.push_desactivar(text) to authenticated;
