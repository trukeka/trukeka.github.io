-- Trukeka v0.06 · bloque 7 de 9

-- Reclamar: contra la suspensión propia o contra un artículo propio ocultado.
create or replace function public.reclamar(p_texto text, p_articulo uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_yo uuid := auth.uid(); v_resumen text; v_adm record;
begin
  if v_yo is null then raise exception 'No has iniciado sesión'; end if;
  if char_length(trim(coalesce(p_texto, ''))) < 3 then raise exception 'Explica brevemente por qué reclamas'; end if;
  if p_articulo is not null then
    if not exists(select 1 from articulos where id = p_articulo and dueno = v_yo and oculto) then
      raise exception 'Ese artículo no es tuyo o no está oculto';
    end if;
    v_resumen := 'Reclamación por «' || (select titulo from articulos where id = p_articulo) || '»';
  else
    if not _suspendido(v_yo) then raise exception 'Tu cuenta no está suspendida'; end if;
    v_resumen := 'Reclamación de ' || (select nombre from perfiles where id = v_yo);
  end if;
  if exists(select 1 from denuncias where tipo = 'reclamacion' and denunciante = v_yo and estado = 'pendiente'
            and articulo is not distinct from p_articulo) then
    raise exception 'Ya tienes una reclamación pendiente; te avisaremos cuando la revisemos';
  end if;
  insert into denuncias(denunciante, tipo, articulo, denunciado, resumen, motivo)
    values (v_yo, 'reclamacion', p_articulo, v_yo, v_resumen, left(trim(p_texto), 1000));
  for v_adm in select usuario from admins loop
    perform _avisar(v_adm.usuario, 'Nueva ' || lower(left(v_resumen, 1)) || substr(v_resumen, 2), 'admin/#denuncias');
  end loop;
end $$;

-- Estado de mi reclamación (para la app)
create or replace function public.mi_reclamacion(p_articulo uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(x) from (select creado, estado, decision, explicacion from denuncias
    where tipo = 'reclamacion' and denunciante = auth.uid() and articulo is not distinct from p_articulo
    order by creado desc limit 1) x;
$$;

create or replace function public.crear_invitacion() returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if auth.uid() is null then raise exception 'Sin sesión'; end if;
  if (select count(*) from invitaciones where creado_por = auth.uid() and usado_por is null
      and (caduca is null or caduca > now())) >= 5 then
    raise exception 'Ya tienes 5 códigos sin usar';
  end if;
  loop
    v := 'TK-' || upper(substr(translate(md5(random()::text || clock_timestamp()::text), '01', ''), 1, 6));
    exit when not exists(select 1 from invitaciones where codigo = v);
  end loop;
  insert into invitaciones(codigo, creado_por, caduca)
    values (v, auth.uid(), case when _es_admin() then null else now() + interval '24 hours' end);
  return v;
end $$;

create or replace function public.comprobar_alta(p_nombre text, p_codigo text) returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if char_length(trim(coalesce(p_nombre,''))) < 2 then return 'El nombre de usuario debe tener al menos 2 letras'; end if;
  if exists(select 1 from perfiles where lower(nombre) = lower(trim(p_nombre))) then return 'Ese nombre de usuario ya existe'; end if;
  if (select invitacion_obligatoria from ajustes where id = 1)
     and not exists(select 1 from invitaciones where codigo = upper(trim(coalesce(p_codigo,''))) and usado_por is null
                    and (caduca is null or caduca > now())) then
    return 'Código de invitación no válido, caducado (duran 24 horas) o ya usado';
  end if;
  return null;
end $$;

create or replace function public._nuevo_usuario() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_aj ajustes; v_codigo text; v_inv invitaciones; v_nombre text;
begin
  v_aj := (select t from ajustes t where id = 1);
  v_nombre := trim(coalesce(new.raw_user_meta_data->>'nombre', ''));
  v_codigo := upper(trim(coalesce(new.raw_user_meta_data->>'codigo', '')));
  if char_length(v_nombre) < 2 then raise exception 'Falta el nombre de usuario'; end if;
  if exists(select 1 from perfiles where lower(nombre) = lower(v_nombre)) then
    raise exception 'Ese nombre de usuario ya existe';
  end if;
  if v_codigo <> '' then
    perform 1 from invitaciones where codigo = v_codigo and usado_por is null for update;
    v_inv := (select t from invitaciones t where codigo = v_codigo and usado_por is null
              and (caduca is null or caduca > now()));
  end if;
  if v_aj.invitacion_obligatoria and v_inv.codigo is null then
    raise exception 'Código de invitación no válido, caducado o ya usado';
  end if;
  insert into perfiles(id, nombre, pueblo, creditos, invitado_por)
    values (new.id, v_nombre, trim(coalesce(new.raw_user_meta_data->>'pueblo', '')), v_aj.creditos_bienvenida, v_inv.creado_por);
  insert into movimientos(usuario, cantidad, tipo) values (new.id, v_aj.creditos_bienvenida, 'bienvenida');
  if v_inv.codigo is not null then
    update invitaciones set usado_por = new.id, usado_en = now() where codigo = v_inv.codigo;
  end if;
  return new;
end $$;

create or replace function public.estoy_aqui() returns void
language sql security definer set search_path = public as $$
  update perfiles set ultima_actividad = now(), aviso_inactividad = null
  where id = auth.uid() and (ultima_actividad < now() - interval '1 hour' or aviso_inactividad is not null);
$$;

-- Carpetas de fotos de cuentas borradas por inactividad. Supabase no deja borrar fotos
-- desde SQL; el panel de administración las borra solo al abrirse.
create table if not exists public.fotos_pendientes (
  carpeta text primary key,
  creado timestamptz not null default now()
);
alter table public.fotos_pendientes enable row level security;
revoke all on public.fotos_pendientes from anon, authenticated;

revoke execute on function public._nuevo_usuario from public, anon, authenticated;
revoke execute on function public.comprobar_alta, public.crear_invitacion, public.estoy_aqui, public.mi_reclamacion, public.reclamar from public, anon;
grant execute on function public.comprobar_alta, public.crear_invitacion, public.estoy_aqui, public.mi_reclamacion, public.reclamar to authenticated;
grant execute on function public.comprobar_alta to anon;
