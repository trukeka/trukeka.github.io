-- Trukeka v0.06 · bloque 1 de 9

-- 1. Administradores -------------------------------------------------------------
create table if not exists public.admins (
  usuario uuid primary key references auth.users(id) on delete cascade,
  creado timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

create or replace function public._es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from admins where usuario = auth.uid());
$$;
create or replace function public.soy_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select _es_admin();
$$;

-- 2. Moderación: columnas nuevas ---------------------------------------------------
alter table public.perfiles add column if not exists suspendido_hasta timestamptz;
alter table public.perfiles add column if not exists motivo_suspension text;
alter table public.articulos add column if not exists oculto boolean not null default false;
alter table public.articulos add column if not exists motivo_oculto text;
alter table public.perfiles add column if not exists ultima_actividad timestamptz not null default now();
alter table public.perfiles add column if not exists aviso_inactividad timestamptz;
alter table public.invitaciones add column if not exists caduca timestamptz; -- null = no caduca (las de administración)

-- Lo oculto y lo de usuarios suspendidos desaparece del catálogo (el dueño sigue viendo lo suyo).
drop policy if exists leer on public.articulos;
create policy leer on public.articulos for select to authenticated using (
  dueno = auth.uid() or (
    estado <> 'retirado' and not oculto
    and not exists(select 1 from public.perfiles p where p.id = dueno and p.suspendido_hasta > now())));

-- Nadie puede pedir un artículo oculto ni tratar con un usuario suspendido.
create or replace function public._comprobar_operacion() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists(select 1 from articulos where id = new.articulo and oculto) then
    raise exception 'Este artículo no está disponible';
  end if;
  if exists(select 1 from perfiles where id in (new.dueno, new.receptor) and suspendido_hasta > now()) then
    raise exception 'Esta cuenta está suspendida';
  end if;
  return new;
end $$;
drop trigger if exists trukeka_comprobar_operacion on public.operaciones;
create trigger trukeka_comprobar_operacion before insert on public.operaciones
  for each row execute function public._comprobar_operacion();

-- Movimiento de créditos hecho a mano desde el panel
alter table public.movimientos drop constraint if exists movimientos_tipo_check;
alter table public.movimientos add constraint movimientos_tipo_check
  check (tipo in ('bienvenida','fianza','liberacion','cobro','pago','ajuste'));

-- 3. Denuncias ---------------------------------------------------------------------
create table if not exists public.denuncias (
  id bigint generated always as identity primary key,
  creado timestamptz not null default now(),
  denunciante uuid references public.perfiles(id) on delete set null,
  tipo text not null check (tipo in ('articulo','usuario','chat','reclamacion')),
  articulo uuid references public.articulos(id) on delete set null,
  denunciado uuid references public.perfiles(id) on delete set null,
  conversacion uuid references public.conversaciones(id) on delete set null,
  resumen text not null default '',   -- nombre de lo denunciado al denunciar (por si luego se borra)
  motivo text not null check (char_length(motivo) between 3 and 1000),
  estado text not null default 'pendiente' check (estado in ('pendiente','resuelta')),
  decision text check (decision in ('ocultar','suspender','bloquear','archivar','levantar','mantener')),
  explicacion text,
  resuelta_en timestamptz,
  resuelta_por uuid references auth.users(id) on delete set null
);
create index if not exists denuncias_estado on public.denuncias (estado, creado desc);
alter table public.denuncias enable row level security;
revoke all on public.denuncias from anon, authenticated;

-- 4. Registro de decisiones ----------------------------------------------------------
create table if not exists public.registro_admin (
  id bigint generated always as identity primary key,
  creado timestamptz not null default now(),
  admin uuid references auth.users(id) on delete set null,
  accion text not null,
  objetivo text not null default '',
  detalle text not null default '',
  denuncia bigint references public.denuncias(id) on delete set null
);
alter table public.registro_admin enable row level security;
revoke all on public.registro_admin from anon, authenticated;

create or replace function public._registrar(p_accion text, p_objetivo text, p_detalle text, p_denuncia bigint default null)
returns void language sql security definer set search_path = public as $$
  insert into registro_admin(admin, accion, objetivo, detalle, denuncia)
  values (auth.uid(), p_accion, coalesce(p_objetivo, ''), coalesce(p_detalle, ''), p_denuncia);
$$;

revoke execute on function public._comprobar_operacion, public._es_admin, public._registrar from public, anon, authenticated;
grant execute on function public._es_admin to authenticated;
revoke execute on function public.soy_admin from public, anon;
grant execute on function public.soy_admin to authenticated;
