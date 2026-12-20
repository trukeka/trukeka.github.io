-- Trukeka · supabase/v0.06/parte-3.sql · v0.01 · 2026-12-21
-- Explicación: parte 3 de 4 de la migración v0.06 (la misma que migracion-v0.06.sql,
-- troceada para pegarla por partes): suspensión con reclamación e invitaciones de 24 h.
-- Pegar en el SQL Editor de Supabase en orden (1, 2, 3, 4) y pulsar Run en cada una.
-- Si alguna da error, se puede volver a ejecutar: no duplica nada.

-- 6. Cuentas suspendidas: solo leer y reclamar ------------------------------------------
-- Cualquier cambio hecho por una cuenta suspendida se rechaza en la base de datos.
-- Lo que hace la otra persona (devolver, confirmar...) o la tarea horaria sí sigue funcionando.
create or replace function public._suspendido(p_usuario uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from perfiles where id = p_usuario and suspendido_hasta > now());
$$;
create or replace function public._no_suspendido() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if TG_TABLE_NAME = 'mensajes' and to_jsonb(new)->>'autor' is null then return new; end if; -- mensajes del sistema
  if auth.uid() is not null and _suspendido(auth.uid()) then
    raise exception 'Tu cuenta está suspendida: puedes leer y terminar lo que ya está en marcha, pero no publicar, pedir, valorar ni escribir. Si no estás de acuerdo, reclama desde Perfil.';
  end if;
  return new;
end $$;
-- Se bloquea lo nuevo (publicar, editar, pedir, escribir, valorar, apuntarse, favoritos,
-- invitar, cambiar nombre). Lo que ya estaba en marcha (entregas y devoluciones) puede
-- terminarse, para no perjudicar a la otra persona.
do $$
declare t text;
begin
  foreach t in array array['operaciones','mensajes','val_usuarios','val_articulos','espera','favoritos','invitaciones'] loop
    execute format('drop trigger if exists trukeka_no_suspendido on public.%I', t);
    execute format('create trigger trukeka_no_suspendido before insert on public.%I for each row execute function public._no_suspendido()', t);
  end loop;
end $$;
drop trigger if exists trukeka_no_suspendido on public.articulos;
create trigger trukeka_no_suspendido before insert or update of titulo, descripcion, fotos, operaciones on public.articulos
  for each row execute function public._no_suspendido();
drop trigger if exists trukeka_no_suspendido on public.perfiles;
create trigger trukeka_no_suspendido before update of nombre, pueblo on public.perfiles
  for each row execute function public._no_suspendido();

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

-- 7. Invitaciones entre usuarios: 24 horas -------------------------------------------------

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

-- Permisos de las funciones de esta parte
revoke execute on function public._no_suspendido, public._nuevo_usuario, public._suspendido from public, anon, authenticated;
revoke execute on function public.comprobar_alta, public.crear_invitacion, public.mi_reclamacion, public.reclamar from public, anon;
grant execute on function public.comprobar_alta, public.crear_invitacion, public.mi_reclamacion, public.reclamar to authenticated;
grant execute on function public.comprobar_alta to anon;
