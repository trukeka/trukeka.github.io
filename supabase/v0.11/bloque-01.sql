-- Trukeka · supabase/v0.11/bloque-01.sql · v0.01 · 2026-12-25
-- Explicación: límite de personas durante la prueba (1 de 2). Con 10 dentro, los códigos de
-- invitación dejan de valer y todos reciben un aviso. Solo se aplica mientras haga falta
-- código para entrar: al abrir el registro no hay límite. Se puede repetir.
alter table public.ajustes add column if not exists max_usuarios int default 10 check (max_usuarios >= 1);
alter table public.ajustes add column if not exists cupo_avisado timestamptz;

-- Cuentas que no ocupan plaza (las dos de Jose)
create table if not exists public.fuera_del_cupo (
  usuario uuid primary key references public.perfiles(id) on delete cascade
);
alter table public.fuera_del_cupo enable row level security;
revoke all on public.fuera_del_cupo from public, anon, authenticated;
insert into public.fuera_del_cupo(usuario)
  select id from public.perfiles where nombre in ('Joxel', 'Jose') on conflict do nothing;

create or replace function public._plazas_ocupadas() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from perfiles p where not exists(select 1 from fuera_del_cupo f where f.usuario = p.id);
$$;

-- null = hay sitio; si no, el texto que ve la gente
create or replace function public.cupo_lleno() returns text
language sql stable security definer set search_path = public as $$
  select 'Ya somos ' || _plazas_ocupadas() || '. Estamos de pruebas: si todo funciona, Trukeka seguirá creciendo.'
  from ajustes where id = 1 and invitacion_obligatoria and _plazas_ocupadas() >= max_usuarios;
$$;

-- Al llenarse, un solo aviso a todos los que están dentro (también llega al móvil)
create or replace function public._avisar_cupo() returns void
language plpgsql security definer set search_path = public as $$
declare v text := cupo_lleno();
begin
  if v is null or (select cupo_avisado from ajustes where id = 1) is not null then return; end if;
  update ajustes set cupo_avisado = now() where id = 1;
  insert into avisos(usuario, texto, enlace) select id, v, '#/avisos' from perfiles;
end $$;

-- Panel: ver y cambiar el límite
create or replace function public.admin_cupo() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return jsonb_build_object('max', (select max_usuarios from ajustes where id = 1), 'ocupadas', _plazas_ocupadas(),
    'fuera', (select coalesce(jsonb_agg(p.nombre order by p.nombre), '[]') from fuera_del_cupo f join perfiles p on p.id = f.usuario));
end $$;

create or replace function public.admin_cambiar_cupo(p_max int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _solo_admin();
  if p_max is null or p_max < 1 then raise exception 'El límite tiene que ser 1 o más'; end if;
  update ajustes set max_usuarios = p_max, cupo_avisado = null where id = 1 and max_usuarios is distinct from p_max;
  if not found then return; end if;
  perform _registrar('ajuste', 'límite de personas', p_max::text);
  perform _avisar_cupo();
end $$;

revoke execute on function public._plazas_ocupadas(), public._avisar_cupo() from public, anon, authenticated;
revoke execute on function public.cupo_lleno(), public.admin_cupo(), public.admin_cambiar_cupo(int) from public, anon;
grant execute on function public.cupo_lleno() to anon, authenticated;
grant execute on function public.admin_cupo(), public.admin_cambiar_cupo(int) to authenticated;
