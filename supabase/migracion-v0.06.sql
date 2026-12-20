-- Trukeka · supabase/migracion-v0.06.sql · v0.02 · 2026-12-21
-- Explicación: panel de administración.
--   1. Administradores (tabla aparte que nadie puede tocar desde la app).
--   2. Suspender usuarios y ocultar artículos (moderación).
--   3. Denuncias guardadas en Supabase, con aviso dentro de la app a los administradores.
--   4. Registro de cada decisión del panel (qué, quién, cuándo y por qué).
--   5. Funciones del panel: resumen, usuarios, artículos, denuncias, invitaciones, créditos.
--   6. Cuentas suspendidas: pueden entrar y leer, pero solo pueden reclamar.
--   7. Invitaciones entre usuarios: caducan a las 24 horas.
--   8. Borrado automático de cuentas tras 2 años sin uso (con aviso 30 días antes).
--   9. El panel exige verificación en dos pasos (código de una app de autenticación).
-- Se pega entera en el SQL Editor de Supabase y se ejecuta una vez.

-- 1. Administradores -------------------------------------------------------------
create table if not exists public.admins (
  usuario uuid primary key references auth.users(id) on delete cascade,
  creado timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

create or replace function public._es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from admins where usuario = auth.uid());
$$;
create or replace function public.soy_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select _es_admin();
$$;

-- 2. Moderación: columnas nuevas ---------------------------------------------------
alter table public.perfiles add column if not exists suspendido_hasta timestamptz;
alter table public.perfiles add column if not exists motivo_suspension text;
alter table public.articulos add column if not exists oculto boolean not null default false;
alter table public.articulos add column if not exists motivo_oculto text;
alter table public.perfiles add column if not exists ultima_actividad timestamptz not null default now();
alter table public.perfiles add column if not exists aviso_inactividad timestamptz;
alter table public.invitaciones add column if not exists caduca timestamptz; -- null = no caduca (las de administración)

-- Lo oculto y lo de usuarios suspendidos desaparece del catálogo (el dueño sigue viendo lo suyo).
drop policy if exists leer on public.articulos;
create policy leer on public.articulos for select to authenticated using (
  dueno = auth.uid() or (
    estado <> 'retirado' and not oculto
    and not exists(select 1 from public.perfiles p where p.id = dueno and p.suspendido_hasta > now())));

-- Nadie puede pedir un artículo oculto ni tratar con un usuario suspendido.
create or replace function public._comprobar_operacion() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists(select 1 from articulos where id = new.articulo and oculto) then
    raise exception 'Este artículo no está disponible';
  end if;
  if exists(select 1 from perfiles where id in (new.dueno, new.receptor) and suspendido_hasta > now()) then
    raise exception 'Esta cuenta está suspendida';
  end if;
  return new;
end $$;
drop trigger if exists trukeka_comprobar_operacion on public.operaciones;
create trigger trukeka_comprobar_operacion before insert on public.operaciones
  for each row execute function public._comprobar_operacion();

-- Movimiento de créditos hecho a mano desde el panel
alter table public.movimientos drop constraint if exists movimientos_tipo_check;
alter table public.movimientos add constraint movimientos_tipo_check
  check (tipo in ('bienvenida','fianza','liberacion','cobro','pago','ajuste'));

-- 3. Denuncias ---------------------------------------------------------------------
create table if not exists public.denuncias (
  id bigint generated always as identity primary key,
  creado timestamptz not null default now(),
  denunciante uuid references public.perfiles(id) on delete set null,
  tipo text not null check (tipo in ('articulo','usuario','chat','reclamacion')),
  articulo uuid references public.articulos(id) on delete set null,
  denunciado uuid references public.perfiles(id) on delete set null,
  conversacion uuid references public.conversaciones(id) on delete set null,
  resumen text not null default '',   -- nombre de lo denunciado al denunciar (por si luego se borra)
  motivo text not null check (char_length(motivo) between 3 and 1000),
  estado text not null default 'pendiente' check (estado in ('pendiente','resuelta')),
  decision text check (decision in ('ocultar','suspender','bloquear','archivar','levantar','mantener')),
  explicacion text,
  resuelta_en timestamptz,
  resuelta_por uuid references auth.users(id) on delete set null
);
create index if not exists denuncias_estado on public.denuncias (estado, creado desc);
alter table public.denuncias enable row level security;
revoke all on public.denuncias from anon, authenticated;

-- 4. Registro de decisiones ----------------------------------------------------------
create table if not exists public.registro_admin (
  id bigint generated always as identity primary key,
  creado timestamptz not null default now(),
  admin uuid references auth.users(id) on delete set null,
  accion text not null,
  objetivo text not null default '',
  detalle text not null default '',
  denuncia bigint references public.denuncias(id) on delete set null
);
alter table public.registro_admin enable row level security;
revoke all on public.registro_admin from anon, authenticated;

create or replace function public._registrar(p_accion text, p_objetivo text, p_detalle text, p_denuncia bigint default null)
returns void language sql security definer set search_path = public as $$
  insert into registro_admin(admin, accion, objetivo, detalle, denuncia)
  values (auth.uid(), p_accion, coalesce(p_objetivo, ''), coalesce(p_detalle, ''), p_denuncia);
$$;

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

-- 5. Funciones del panel (todas comprueban que quien llama es administrador) -------------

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

-- 8. Borrado por inactividad (2 años) -------------------------------------------------------
-- Ojo: Supabase no actualiza el último acceso mientras la sesión sigue abierta, así que la app
-- avisa de que se usa (estoy_aqui) cada vez que se abre.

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

-- Limpieza diaria: denuncias resueltas y registro de más de 2 años (lo dice la privacidad)
select cron.unschedule('trukeka-limpiar-moderacion') where exists(select 1 from cron.job where jobname = 'trukeka-limpiar-moderacion');
select cron.schedule('trukeka-limpiar-moderacion', '17 4 * * *', $$
  delete from public.registro_admin where creado < now() - interval '2 years';
  delete from public.denuncias where estado = 'resuelta' and resuelta_en < now() - interval '2 years';
  select public._limpiar_inactivos();
$$);

-- Administrador: la cuenta de Jose (para añadir otra, repetir con su nombre de usuario)
insert into public.admins(usuario) select id from public.perfiles where nombre = 'Joxel' on conflict do nothing;
