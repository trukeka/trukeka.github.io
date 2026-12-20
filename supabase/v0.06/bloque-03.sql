-- Trukeka v0.06 · bloque 3 de 9

create or replace function public.admin_usuarios() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return (select coalesce(jsonb_agg(x order by x.creado desc), '[]') from (
    select p.id, p.nombre, p.pueblo, p.creado, u.email,
      greatest(p.ultima_actividad, u.last_sign_in_at) as ultimo_acceso, p.aviso_inactividad,
      p.creditos, p.retenidos, p.positivos, p.negativos, p.suspendido_hasta, p.motivo_suspension,
      (select nombre from perfiles i where i.id = p.invitado_por) as invitado_por,
      (select count(*) from articulos a where a.dueno = p.id and a.estado <> 'retirado') as articulos,
      (select count(*) from operaciones o where (o.dueno = p.id or o.receptor = p.id) and o.estado in ('en_curso','cerrada','no_devuelto')) as operaciones,
      (select count(*) from denuncias d where d.denunciado = p.id) as denuncias,
      exists(select 1 from admins ad where ad.usuario = p.id) as es_admin
    from perfiles p left join auth.users u on u.id = p.id) x);
end $$;

create or replace function public.admin_articulos() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return (select coalesce(jsonb_agg(x order by x.creado desc), '[]') from (
    select a.id, a.titulo, a.categoria, a.estado, a.oculto, a.motivo_oculto, a.creado, a.fotos[1] as foto,
      a.veces_prestado, a.veces_cambiado, a.operaciones, a.dueno, p.nombre as dueno_nombre, p.pueblo,
      (select count(*) from denuncias d where d.articulo = a.id) as denuncias
    from articulos a join perfiles p on p.id = a.dueno) x);
end $$;

create or replace function public.admin_operaciones() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return (select coalesce(jsonb_agg(x order by x.pedida_en desc), '[]') from (
    select o.id, o.tipo, o.estado, o.pedida_en, o.entregada_en, o.vence, o.devuelta_en, o.importe,
      a.titulo, pd.nombre as dueno, pr.nombre as receptor
    from operaciones o join articulos a on a.id = o.articulo
      join perfiles pd on pd.id = o.dueno join perfiles pr on pr.id = o.receptor
    order by o.pedida_en desc limit 300) x);
end $$;

create or replace function public.admin_denuncias() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return (select coalesce(jsonb_agg(x order by x.estado desc, x.creado desc), '[]') from (
    select d.*, pd.nombre as denunciante_nombre, pa.nombre as denunciado_nombre,
      pa.suspendido_hasta as denunciado_suspendido, a.titulo as articulo_titulo, a.oculto as articulo_oculto,
      (select count(*) from denuncias d2 where d2.denunciado = d.denunciado) as previas
    from denuncias d left join perfiles pd on pd.id = d.denunciante
      left join perfiles pa on pa.id = d.denunciado left join articulos a on a.id = d.articulo) x);
end $$;

-- Ver la conversación de una denuncia de chat. Solo esa, y queda en el registro.
create or replace function public.admin_ver_chat(p_denuncia bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_conv uuid;
begin
  perform _solo_admin();
  v_conv := (select conversacion from denuncias where id = p_denuncia and tipo = 'chat');
  if v_conv is null then raise exception 'Esa denuncia no es de una conversación o la conversación ya no existe'; end if;
  perform _registrar('ver_chat', 'denuncia ' || p_denuncia, '', p_denuncia);
  return (select coalesce(jsonb_agg(x order by x.creado), '[]') from (
    select m.id, m.creado, m.texto, coalesce(p.nombre, 'Trukeka') as autor
    from mensajes m left join perfiles p on p.id = m.autor
    where m.conversacion = v_conv) x);
end $$;

-- Rechaza las peticiones pendientes de un artículo o de un usuario y devuelve las fianzas.
create or replace function public._rechazar_pendientes(p_articulo uuid, p_usuario uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o operaciones;
begin
  for o in select * from operaciones where estado = 'pedida'
           and (articulo = p_articulo or dueno = p_usuario or receptor = p_usuario) loop
    update operaciones set estado = 'rechazada' where id = o.id;
    perform _liberar_fianza(o);
    perform _avisar(o.receptor, 'Tu petición de «' || (select titulo from articulos where id = o.articulo)
      || '» se ha anulado: el artículo o la cuenta ya no están disponibles.', '#/prestamos');
  end loop;
end $$;

revoke execute on function public._rechazar_pendientes from public, anon, authenticated;
revoke execute on function public.admin_articulos, public.admin_denuncias, public.admin_operaciones, public.admin_usuarios, public.admin_ver_chat from public, anon;
grant execute on function public.admin_articulos, public.admin_denuncias, public.admin_operaciones, public.admin_usuarios, public.admin_ver_chat to authenticated;
