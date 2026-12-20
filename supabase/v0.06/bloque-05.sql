-- Trukeka v0.06 · bloque 5 de 9

-- Resolver una denuncia: aplica la decisión, avisa al denunciante y al afectado con el motivo,
-- y lo deja en el registro. p_decision: ocultar | suspender | bloquear | archivar.
create or replace function public.admin_resolver(p_denuncia bigint, p_decision text, p_explicacion text, p_dias int default 7)
returns void language plpgsql security definer set search_path = public as $$
declare d denuncias; v_que text;
begin
  perform _solo_admin();
  if char_length(trim(coalesce(p_explicacion, ''))) < 3 then raise exception 'Escribe el motivo de la decisión'; end if;
  perform 1 from denuncias where id = p_denuncia for update;
  d := (select t from denuncias t where id = p_denuncia);
  if d.id is null then raise exception 'Denuncia no encontrada'; end if;
  if d.estado = 'resuelta' then raise exception 'Esta denuncia ya está resuelta'; end if;
  if p_decision = 'ocultar' then
    if d.articulo is null then raise exception 'Esta denuncia no es de un artículo (o ya no existe)'; end if;
    perform admin_ocultar(d.articulo, true, p_explicacion, p_denuncia);
    v_que := 'se ha ocultado el artículo';
  elsif p_decision = 'suspender' then
    if d.denunciado is null then raise exception 'El usuario ya no existe'; end if;
    perform admin_suspender(d.denunciado, greatest(coalesce(p_dias, 7), 1), p_explicacion, p_denuncia);
    v_que := 'se ha suspendido la cuenta ' || greatest(coalesce(p_dias, 7), 1) || ' días';
  elsif p_decision = 'bloquear' then
    if d.denunciado is null then raise exception 'El usuario ya no existe'; end if;
    perform admin_suspender(d.denunciado, null, p_explicacion, p_denuncia);
    v_que := 'se ha bloqueado la cuenta';
  elsif p_decision = 'archivar' then
    v_que := 'no se toman medidas';
  elsif p_decision = 'levantar' and d.tipo = 'reclamacion' then
    if d.articulo is not null then
      perform admin_ocultar(d.articulo, false, p_explicacion, p_denuncia);
      v_que := 'tu artículo vuelve a estar visible';
    else
      perform admin_suspender(d.denunciante, 0, p_explicacion, p_denuncia);
      v_que := 'se levanta la suspensión';
    end if;
  elsif p_decision = 'mantener' and d.tipo = 'reclamacion' then
    v_que := 'se mantiene la decisión';
  else
    raise exception 'Decisión no válida';
  end if;
  update denuncias set estado = 'resuelta', decision = p_decision, explicacion = trim(p_explicacion),
    resuelta_en = now(), resuelta_por = auth.uid() where id = p_denuncia;
  perform _registrar('resolver_denuncia', d.resumen, p_decision || ': ' || trim(p_explicacion), p_denuncia);
  if d.tipo = 'reclamacion' then
    perform _avisar(d.denunciante, 'Hemos revisado tu reclamación: ' || v_que || '. Motivo: ' || trim(p_explicacion), '#/cuenta');
    return;
  end if;
  if d.denunciante is not null then
    perform _avisar(d.denunciante, 'Hemos revisado tu denuncia (' || d.resumen || '): ' || v_que || '. Motivo: ' || trim(p_explicacion), '#/avisos');
  end if;
  -- el afectado recibe el aviso dentro de la app (si está suspendido, al intentar entrar
  -- se le indica que escriba al email de contacto para conocer el motivo o recurrir)
  if d.denunciado is not null and p_decision <> 'archivar' then
    perform _avisar(d.denunciado, 'Moderación de Trukeka: ' || v_que || '. Motivo: ' || trim(p_explicacion), '#/avisos');
  end if;
end $$;

-- Invitaciones
create or replace function public.admin_invitaciones() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _solo_admin();
  return (select coalesce(jsonb_agg(x order by x.creado desc), '[]') from (
    select i.codigo, i.creado, i.usado_en, i.caduca, pc.nombre as creado_por, pu.nombre as usado_por
    from invitaciones i left join perfiles pc on pc.id = i.creado_por left join perfiles pu on pu.id = i.usado_por) x);
end $$;

create or replace function public.admin_crear_invitaciones(p_n int default 1) returns void
language plpgsql security definer set search_path = public as $$
declare v text; k int;
begin
  perform _solo_admin();
  for k in 1..least(greatest(coalesce(p_n, 1), 1), 20) loop
    loop
      v := 'TK-' || upper(substr(translate(md5(random()::text || clock_timestamp()::text), '01', ''), 1, 6));
      exit when not exists(select 1 from invitaciones where codigo = v);
    end loop;
    insert into invitaciones(codigo, creado_por) values (v, auth.uid());
  end loop;
  perform _registrar('crear_invitaciones', '', p_n || ' códigos');
end $$;

create or replace function public.admin_invitacion_obligatoria(p_si boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _solo_admin();
  update ajustes set invitacion_obligatoria = p_si where id = 1;
  perform _registrar('ajuste', 'invitación obligatoria', case when p_si then 'sí' else 'no' end);
end $$;

revoke execute on function public.admin_crear_invitaciones, public.admin_invitacion_obligatoria, public.admin_invitaciones, public.admin_resolver from public, anon;
grant execute on function public.admin_crear_invitaciones, public.admin_invitacion_obligatoria, public.admin_invitaciones, public.admin_resolver to authenticated;
