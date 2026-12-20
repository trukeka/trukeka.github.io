-- Trukeka v0.06 · bloque 2 de 9

-- Denunciar desde la app (artículo, usuario o conversación)
create or replace function public.denunciar(p_tipo text, p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_yo uuid := auth.uid(); v_art uuid; v_usu uuid; v_conv uuid; v_resumen text; v_adm record;
begin
  if v_yo is null then raise exception 'No has iniciado sesión'; end if;
  if char_length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'Cuenta brevemente el motivo'; end if;
  if (select count(*) from denuncias where denunciante = v_yo and creado > now() - interval '1 day') >= 10 then
    raise exception 'Has enviado muchas denuncias hoy; prueba mañana o escribe al email de contacto';
  end if;
  if p_tipo = 'articulo' then
    v_art := p_id;
    v_usu := (select dueno from articulos where id = p_id);
    v_resumen := (select titulo from articulos where id = p_id);
  elsif p_tipo = 'usuario' then
    v_usu := p_id;
    v_resumen := (select nombre from perfiles where id = p_id);
  elsif p_tipo = 'chat' then
    if not exists(select 1 from conversaciones where id = p_id and v_yo in (a, b)) then
      raise exception 'Conversación no encontrada';
    end if;
    v_conv := p_id;
    v_usu := (select case when c.a = v_yo then c.b else c.a end from conversaciones c where c.id = p_id);
    v_resumen := 'Conversación con ' || (select nombre from perfiles where id = v_usu);
  else
    raise exception 'Tipo de denuncia no válido';
  end if;
  if v_usu is null then raise exception 'No se encuentra lo que denuncias'; end if;
  if v_usu = v_yo then raise exception 'No puedes denunciarte a ti mismo'; end if;
  insert into denuncias(denunciante, tipo, articulo, denunciado, conversacion, resumen, motivo)
    values (v_yo, p_tipo, v_art, v_usu, v_conv, coalesce(v_resumen, ''), left(trim(p_motivo), 1000));
  for v_adm in select usuario from admins loop
    perform _avisar(v_adm.usuario, 'Nueva denuncia: ' || coalesce(v_resumen, ''), 'admin/#denuncias');
  end loop;
end $$;

-- Solo administradores que además han entrado con verificación en dos pasos (aal2).
create or replace function public._solo_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not _es_admin() then raise exception 'Sin permiso de administración'; end if;
  if coalesce(auth.jwt()->>'aal', '') <> 'aal2' then
    raise exception 'Falta la verificación en dos pasos';
  end if;
end $$;

create or replace function public.admin_resumen() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return jsonb_build_object(
    'usuarios', (select count(*) from perfiles),
    'usuarios_7d', (select count(*) from perfiles where creado > now() - interval '7 days'),
    'usuarios_30d', (select count(*) from perfiles where creado > now() - interval '30 days'),
    'activos_30d', (select count(*) from perfiles where ultima_actividad > now() - interval '30 days'),
    'avisados_inactividad', (select count(*) from perfiles where aviso_inactividad is not null),
    'reclamaciones_pendientes', (select count(*) from denuncias where tipo = 'reclamacion' and estado = 'pendiente'),
    'suspendidos', (select count(*) from perfiles where suspendido_hasta > now()),
    'pueblos', (select count(distinct pueblo) from perfiles where pueblo <> ''),
    'articulos', (select count(*) from articulos where estado <> 'retirado'),
    'articulos_estado', (select coalesce(jsonb_object_agg(estado, n), '{}') from (select estado, count(*) n from articulos group by estado) x),
    'articulos_categoria', (select coalesce(jsonb_object_agg(categoria, n), '{}') from (select categoria, count(*) n from articulos where estado <> 'retirado' group by categoria) x),
    'ocultos', (select count(*) from articulos where oculto),
    'ops_estado', (select coalesce(jsonb_object_agg(estado, n), '{}') from (select estado, count(*) n from operaciones group by estado) x),
    'ops_tipo', (select coalesce(jsonb_object_agg(tipo, n), '{}') from (select tipo, count(*) n from operaciones where estado in ('en_curso','cerrada','no_devuelto') group by tipo) x),
    'retrasados', (select count(*) from operaciones where estado = 'en_curso' and vence < current_date),
    'completados_30d', (select count(*) from operaciones where estado = 'cerrada' and coalesce(devuelta_en, entregada_en) > now() - interval '30 days'),
    'valoraciones_pos', (select count(*) from val_usuarios where positivo),
    'valoraciones_neg', (select count(*) from val_usuarios where not positivo),
    'mensajes_7d', (select count(*) from mensajes where autor is not null and creado > now() - interval '7 days'),
    'creditos_total', (select coalesce(sum(creditos), 0) from perfiles),
    'creditos_retenidos', (select coalesce(sum(retenidos), 0) from perfiles),
    'invitaciones_usadas', (select count(*) from invitaciones where usado_por is not null),
    'invitaciones_libres', (select count(*) from invitaciones where usado_por is null),
    'denuncias_pendientes', (select count(*) from denuncias where estado = 'pendiente'),
    'denuncias_total', (select count(*) from denuncias),
    'mas_prestados', (select coalesce(jsonb_agg(x), '[]') from (select id, titulo, veces_prestado from articulos where veces_prestado > 0 order by veces_prestado desc limit 5) x),
    'invitacion_obligatoria', (select invitacion_obligatoria from ajustes where id = 1)
  );
end $$;

revoke execute on function public._solo_admin from public, anon, authenticated;
revoke execute on function public.admin_resumen, public.denunciar from public, anon;
grant execute on function public.admin_resumen, public.denunciar to authenticated;
