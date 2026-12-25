-- Trukeka · supabase/v0.11/bloque-02.sql · v0.02 · 2026-12-25
-- Explicación: límite de personas durante la prueba (2 de 2). Con el cupo lleno no se pueden
-- usar ni crear códigos. Los que queden sin usar vuelven a valer si se sube el límite y no
-- han caducado. Además: cada persona tiene un solo código activo (el panel no tiene ese tope)
-- y un código usado no revive aunque se borre la cuenta que lo usó. Se puede repetir.
create or replace function public._problema_codigo(p_codigo text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if cupo_lleno() is not null then return cupo_lleno(); end if;
  if _al_limite('codigo', 15) then
    return 'Demasiados intentos. Prueba de nuevo dentro de una hora';
  end if;
  if exists(select 1 from invitaciones where codigo = upper(trim(coalesce(p_codigo, ''))) and usado_por is null and usado_en is null
            and (caduca is null or caduca > now())) then
    return null;
  end if;
  insert into intentos_alta(tipo, huella) values ('codigo', _huella());
  return 'Código de invitación no válido, caducado (duran 24 horas) o ya usado';
end $$;

create or replace function public.crear_invitacion() returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if auth.uid() is null then raise exception 'Sin sesión'; end if;
  if cupo_lleno() is not null then raise exception '%', cupo_lleno(); end if;
  perform pg_advisory_xact_lock(hashtext('invitar' || auth.uid()));
  if exists(select 1 from invitaciones where creado_por = auth.uid() and usado_por is null and usado_en is null
            and (caduca is null or caduca > now())) then
    raise exception 'Ya tienes un código activo. Podrás crear otro cuando se use o caduque';
  end if;
  v := _codigo_nuevo();
  insert into invitaciones(codigo, creado_por, caduca)
    values (v, auth.uid(), case when _es_admin() then null else now() + interval '24 hours' end);
  return v;
end $$;

create or replace function public.admin_crear_invitaciones(p_n int default 1) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _solo_admin();
  if cupo_lleno() is not null then raise exception 'La prueba está completa. Sube el límite para crear códigos'; end if;
  for k in 1..least(greatest(coalesce(p_n, 1), 1), 20) loop
    insert into invitaciones(codigo, creado_por) values (_codigo_nuevo(), auth.uid());
  end loop;
  perform _registrar('crear_invitaciones', '', p_n || ' códigos');
end $$;

-- Alta: comprueba el cupo de uno en uno, para que dos a la vez no pasen del límite
create or replace function public._nuevo_usuario() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_aj ajustes; v_codigo text; v_inv invitaciones; v_nombre text;
begin
  perform 1 from ajustes where id = 1 for update;
  if cupo_lleno() is not null then raise exception '%', cupo_lleno(); end if;
  v_aj := (select t from ajustes t where id = 1);
  v_nombre := trim(coalesce(new.raw_user_meta_data->>'nombre', ''));
  v_codigo := upper(trim(coalesce(new.raw_user_meta_data->>'codigo', '')));
  if char_length(v_nombre) < 2 then raise exception 'Falta el nombre de usuario'; end if;
  if exists(select 1 from perfiles where lower(nombre) = lower(v_nombre)) then
    raise exception 'Ese nombre de usuario ya existe';
  end if;
  if v_codigo <> '' then
    perform 1 from invitaciones where codigo = v_codigo and usado_por is null and usado_en is null for update;
    v_inv := (select t from invitaciones t where codigo = v_codigo and usado_por is null and usado_en is null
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
  perform _avisar_cupo();
  return new;
end $$;

revoke execute on function public._problema_codigo(text), public._nuevo_usuario() from public, anon, authenticated;
revoke execute on function public.crear_invitacion(), public.admin_crear_invitaciones(int) from public, anon;
grant execute on function public.crear_invitacion(), public.admin_crear_invitaciones(int) to authenticated;
