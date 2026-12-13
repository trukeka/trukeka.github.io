-- Trukeka · supabase/migracion-v0.03.sql · v0.03 · 2026-12-13
-- Explicación: «Para ti» cuesta 2 créditos. Pegar en SQL Editor de trukeka y pulsar Run.

create or replace function public.pedir(p_articulo uuid, p_tipo text, p_articulo_cambio uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_yo uuid := auth.uid(); v_art articulos; v_per perfiles; v_op uuid; v_conv uuid; v_fianza boolean := false;
  v_tipo_txt text; v_importe int := 0;
begin
  if v_yo is null then raise exception 'Sin sesión'; end if;
  perform 1 from articulos where id = p_articulo for update;
  v_art := (select t from articulos t where id = p_articulo);
  if v_art.id is null then raise exception 'Artículo no encontrado'; end if;
  if v_art.dueno = v_yo then raise exception 'Es tu propio artículo'; end if;
  if v_art.estado <> 'disponible' then raise exception 'Ahora no está disponible; apúntate a la lista de espera'; end if;
  if not (p_tipo = any(v_art.operaciones)) then raise exception 'El dueño no acepta esa operación'; end if;
  if _bloqueado(v_yo, v_art.dueno) then raise exception 'No puedes pedir a este usuario'; end if;
  if exists(select 1 from operaciones where articulo = p_articulo and receptor = v_yo and estado = 'pedida') then
    raise exception 'Ya lo has pedido; espera la respuesta';
  end if;
  if exists(select 1 from espera where articulo = p_articulo and usuario <> v_yo and prioridad_hasta > now()) then
    raise exception 'Otro vecino tiene prioridad unas horas; apúntate a la lista de espera';
  end if;
  if p_tipo = 'intercambio' then
    if p_articulo_cambio is null then raise exception 'Elige qué artículo tuyo ofreces a cambio'; end if;
    if not exists(select 1 from articulos where id = p_articulo_cambio and dueno = v_yo and estado = 'disponible') then
      raise exception 'El artículo que ofreces no está disponible';
    end if;
  else
    perform 1 from perfiles where id = v_yo for update;
    v_per := (select t from perfiles t where id = v_yo);
    v_importe := case when p_tipo = 'cesion' then (select creditos_para_ti from ajustes where id = 1) else 1 end;
    if v_per.creditos - v_per.retenidos < v_importe then
      raise exception 'Necesitas % créditos libres. Presta algo para ganar más', v_importe;
    end if;
    update perfiles set retenidos = retenidos + v_importe where id = v_yo;
    v_fianza := true;
  end if;
  insert into operaciones(articulo, tipo, dueno, receptor, articulo_cambio, fianza, importe)
    values (p_articulo, p_tipo, v_art.dueno, v_yo, case when p_tipo = 'intercambio' then p_articulo_cambio end, v_fianza, v_importe)
    returning id into v_op;
  if v_fianza then
    insert into movimientos(usuario, cantidad, tipo, operacion) values (v_yo, 0, 'fianza', v_op);
  end if;
  delete from espera where articulo = p_articulo and usuario = v_yo;
  v_tipo_txt := case p_tipo when 'prestamo' then 'prestado' when 'cesion' then 'para quedárselo (' || v_importe || ' créditos)' else 'en intercambio' end;
  v_conv := _conversacion(v_yo, v_art.dueno, p_articulo, v_op);
  perform _sistema(v_conv, (select nombre from perfiles where id = v_yo) || ' pide «' || v_art.titulo || '» ' || v_tipo_txt
     || coalesce(' y ofrece «' || (select titulo from articulos where id = p_articulo_cambio) || '»', '') || '.');
  perform _avisar(v_art.dueno, 'Te piden «' || v_art.titulo || '» ' || v_tipo_txt || '.', '#/prestamos');
  return v_op;
end $$;
