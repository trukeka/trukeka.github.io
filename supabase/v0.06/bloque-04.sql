-- Trukeka v0.06 · bloque 4 de 9

-- Suspender: p_dias > 0 suspende esos días, null bloquea sin fecha, 0 levanta la suspensión.
-- Puede entrar y leer, pero no hacer nada salvo reclamar; sus artículos salen del catálogo.
create or replace function public.admin_suspender(p_usuario uuid, p_dias int, p_motivo text, p_denuncia bigint default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_hasta timestamptz; v_nombre text;
begin
  perform _solo_admin();
  if p_usuario = auth.uid() or exists(select 1 from admins where usuario = p_usuario) then
    raise exception 'No se puede suspender a un administrador';
  end if;
  v_nombre := (select nombre from perfiles where id = p_usuario);
  if v_nombre is null then raise exception 'Usuario no encontrado'; end if;
  -- bloqueo sin fecha = 100 años
  v_hasta := case when p_dias is null then now() + interval '100 years'
                  when p_dias <= 0 then null
                  else now() + make_interval(days => p_dias) end;
  update perfiles set suspendido_hasta = v_hasta,
    motivo_suspension = case when v_hasta is null then null else p_motivo end where id = p_usuario;
  if v_hasta is not null then
    perform _rechazar_pendientes(null, p_usuario);
  end if;
  perform _registrar(case when v_hasta is null then 'levantar_suspension' when p_dias is null then 'bloquear' else 'suspender' end,
    v_nombre, coalesce(p_motivo, '') || case when p_dias > 0 then ' (' || p_dias || ' días)' else '' end, p_denuncia);
  if v_hasta is null then
    perform _avisar(p_usuario, 'Tu cuenta vuelve a estar activa.', '#/cuenta');
  elsif p_denuncia is null then
    perform _avisar(p_usuario, 'Tu cuenta está ' || case when p_dias is null then 'bloqueada' else 'suspendida ' || p_dias || ' días' end
      || '. Motivo: ' || coalesce(p_motivo, '') || '. Puedes reclamar desde Perfil.', '#/cuenta');
  end if;
end $$;

-- Ocultar o volver a mostrar un artículo
create or replace function public.admin_ocultar(p_articulo uuid, p_ocultar boolean, p_motivo text, p_denuncia bigint default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_titulo text; v_dueno uuid;
begin
  perform _solo_admin();
  v_titulo := (select titulo from articulos where id = p_articulo);
  v_dueno := (select dueno from articulos where id = p_articulo);
  if v_titulo is null then raise exception 'Artículo no encontrado'; end if;
  update articulos set oculto = p_ocultar, motivo_oculto = case when p_ocultar then p_motivo end where id = p_articulo;
  if p_ocultar then
    -- las peticiones pendientes se rechazan (devuelve la fianza)
    perform _rechazar_pendientes(p_articulo, null);
  end if;
  perform _registrar(case when p_ocultar then 'ocultar' else 'mostrar' end, v_titulo, coalesce(p_motivo, ''), p_denuncia);
  if p_denuncia is null then
    perform _avisar(v_dueno, case when p_ocultar then 'Hemos ocultado tu «' || v_titulo || '»: ' || coalesce(p_motivo, '')
      else 'Tu «' || v_titulo || '» vuelve a estar visible.' end, '#/articulo/' || p_articulo);
  end if;
end $$;

revoke execute on function public.admin_ocultar, public.admin_suspender from public, anon;
grant execute on function public.admin_ocultar, public.admin_suspender to authenticated;
