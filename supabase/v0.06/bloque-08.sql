-- Trukeka v0.06 · bloque 8 de 9

create or replace function public._limpiar_inactivos() returns void
language plpgsql security definer set search_path = public as $$
declare p record; o operaciones;
begin
  -- 1) 2 años sin uso: aviso (en la app; el panel lista sus emails para escribirles)
  for p in select pf.id from perfiles pf left join auth.users u on u.id = pf.id
           where pf.aviso_inactividad is null
             and greatest(pf.ultima_actividad, coalesce(u.last_sign_in_at, pf.creado)) < now() - interval '2 years'
             and not exists(select 1 from admins a where a.usuario = pf.id) loop
    update perfiles set aviso_inactividad = now() where id = p.id;
    perform _avisar(p.id, 'Llevas 2 años sin usar Trukeka. Si no entras en 30 días, borraremos tu cuenta y tus datos.', '#/cuenta');
  end loop;
  -- 2) 30 días después del aviso, sin volver: se borra la cuenta
  for p in select pf.id from perfiles pf where pf.aviso_inactividad < now() - interval '30 days' loop
    -- sus peticiones pendientes se cancelan
    for o in select * from operaciones where receptor = p.id and estado = 'pedida' loop
      update operaciones set estado = 'cancelada' where id = o.id;
      perform _liberar_fianza(o);
    end loop;
    -- si tiene algo reservado o prestado no se borra: queda en el panel para revisarlo
    continue when exists(select 1 from operaciones where (dueno = p.id or receptor = p.id) and estado in ('pedida','reservada','en_curso'));
    insert into fotos_pendientes(carpeta) values (p.id::text) on conflict do nothing;
    insert into registro_admin(accion, objetivo, detalle)
      values ('borrado_inactividad', (select nombre from perfiles where id = p.id), '2 años sin uso + 30 días de aviso');
    delete from operaciones where dueno = p.id or receptor = p.id;
    delete from auth.users where id = p.id;
  end loop;
  -- códigos de invitación caducados hace más de 30 días
  delete from invitaciones where usado_por is null and caduca < now() - interval '30 days';
end $$;

create or replace function public.admin_inactivos() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return (select coalesce(jsonb_agg(x order by x.aviso_inactividad), '[]') from (
    select pf.id, pf.nombre, u.email, pf.aviso_inactividad, pf.aviso_inactividad + interval '30 days' as se_borra,
      exists(select 1 from operaciones o where (o.dueno = pf.id or o.receptor = pf.id) and o.estado in ('reservada','en_curso')) as bloqueado_por_prestamo
    from perfiles pf left join auth.users u on u.id = pf.id where pf.aviso_inactividad is not null) x);
end $$;

create or replace function public.admin_fotos_pendientes() returns setof text
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return query select carpeta from fotos_pendientes;
end $$;
create or replace function public.admin_fotos_borradas(p_carpeta text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _solo_admin();
  delete from fotos_pendientes where carpeta = p_carpeta;
end $$;

-- Los administradores pueden ver y borrar fotos del almacén (solo para esa limpieza)
drop policy if exists "fotos_admin_ver" on storage.objects;
create policy "fotos_admin_ver" on storage.objects for select to authenticated
  using (bucket_id = 'fotos' and public._es_admin());
drop policy if exists "fotos_admin_borrar" on storage.objects;
create policy "fotos_admin_borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and public._es_admin());

-- Permisos ---------------------------------------------------------------------------
revoke execute on function public._es_admin, public._comprobar_operacion, public._registrar,
  public._solo_admin, public._rechazar_pendientes, public._suspendido, public._no_suspendido,
  public._limpiar_inactivos from public, anon, authenticated;
-- _es_admin solo dice si quien llama es administrador; lo usan las reglas del almacén de fotos
grant execute on function public._es_admin to authenticated;
revoke execute on function public.soy_admin, public.denunciar, public.admin_resumen, public.admin_usuarios,
  public.admin_articulos, public.admin_operaciones, public.admin_denuncias, public.admin_ver_chat,
  public.admin_suspender, public.admin_ocultar, public.admin_resolver, public.admin_invitaciones,
  public.admin_crear_invitaciones, public.admin_invitacion_obligatoria, public.admin_ajustar_creditos,
  public.admin_movimientos, public.admin_registro, public.reclamar, public.mi_reclamacion, public.estoy_aqui,
  public.admin_inactivos, public.admin_fotos_pendientes, public.admin_fotos_borradas from public, anon;
grant execute on function public.soy_admin, public.denunciar, public.admin_resumen, public.admin_usuarios,
  public.admin_articulos, public.admin_operaciones, public.admin_denuncias, public.admin_ver_chat,
  public.admin_suspender, public.admin_ocultar, public.admin_resolver, public.admin_invitaciones,
  public.admin_crear_invitaciones, public.admin_invitacion_obligatoria, public.admin_ajustar_creditos,
  public.admin_movimientos, public.admin_registro, public.reclamar, public.mi_reclamacion, public.estoy_aqui,
  public.admin_inactivos, public.admin_fotos_pendientes, public.admin_fotos_borradas to authenticated;
grant execute on function public.crear_invitacion to authenticated;
grant execute on function public.comprobar_alta to anon, authenticated;
revoke execute on function public._nuevo_usuario() from public, anon, authenticated;

revoke execute on function public._limpiar_inactivos from public, anon, authenticated;
revoke execute on function public.admin_fotos_borradas, public.admin_fotos_pendientes, public.admin_inactivos from public, anon;
grant execute on function public.admin_fotos_borradas, public.admin_fotos_pendientes, public.admin_inactivos to authenticated;
