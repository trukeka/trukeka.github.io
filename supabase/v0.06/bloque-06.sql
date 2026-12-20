-- Trukeka v0.06 · bloque 6 de 9

-- Créditos: ajuste manual (positivo o negativo) con motivo
create or replace function public.admin_ajustar_creditos(p_usuario uuid, p_cantidad int, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare v perfiles;
begin
  perform _solo_admin();
  if coalesce(p_cantidad, 0) = 0 then raise exception 'Indica una cantidad distinta de 0'; end if;
  if char_length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'Escribe el motivo del ajuste'; end if;
  perform 1 from perfiles where id = p_usuario for update;
  v := (select t from perfiles t where id = p_usuario);
  if v.id is null then raise exception 'Usuario no encontrado'; end if;
  if v.creditos + p_cantidad < v.retenidos then
    raise exception 'No puede quedar con menos créditos que los retenidos (%)', v.retenidos;
  end if;
  update perfiles set creditos = creditos + p_cantidad where id = p_usuario;
  insert into movimientos(usuario, cantidad, tipo) values (p_usuario, p_cantidad, 'ajuste');
  perform _registrar('ajustar_creditos', v.nombre, (case when p_cantidad > 0 then '+' else '' end) || p_cantidad || ': ' || trim(p_motivo));
  perform _avisar(p_usuario, 'Ajuste de créditos: ' || (case when p_cantidad > 0 then '+' else '' end) || p_cantidad || '. ' || trim(p_motivo), '#/creditos');
end $$;

create or replace function public.admin_movimientos() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return (select coalesce(jsonb_agg(x order by x.creado desc), '[]') from (
    select m.creado, m.cantidad, m.tipo, p.nombre, a.titulo
    from movimientos m join perfiles p on p.id = m.usuario
      left join operaciones o on o.id = m.operacion left join articulos a on a.id = o.articulo
    order by m.creado desc limit 300) x);
end $$;

create or replace function public.admin_registro() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return (select coalesce(jsonb_agg(x order by x.id desc), '[]') from (
    select r.id, r.creado, r.accion, r.objetivo, r.detalle, r.denuncia, coalesce(p.nombre, '') as admin
    from registro_admin r left join perfiles p on p.id = r.admin
    order by r.id desc limit 500) x);
end $$;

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

revoke execute on function public._no_suspendido, public._suspendido from public, anon, authenticated;
revoke execute on function public.admin_ajustar_creditos, public.admin_movimientos, public.admin_registro from public, anon;
grant execute on function public.admin_ajustar_creditos, public.admin_movimientos, public.admin_registro to authenticated;
