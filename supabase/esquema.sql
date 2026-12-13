-- Trukeka · supabase/esquema.sql · v0.03 · 2026-12-13
-- Explicación: tablas, reglas de seguridad (RLS) y funciones de Trukeka en Supabase.
-- Toda la lógica de créditos, fianzas y estados vive aquí, en funciones del servidor.

-- ========== AJUSTES ==========
create table public.ajustes (
  id int primary key default 1 check (id = 1),
  invitacion_obligatoria boolean not null default true,
  dias_prestamo int not null default 21,
  dias_reserva int not null default 7,
  horas_prioridad int not null default 48,
  creditos_bienvenida int not null default 3,
  creditos_para_ti int not null default 2
);
insert into public.ajustes default values;

-- ========== PERFILES ==========
create table public.perfiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nombre text not null unique check (char_length(nombre) between 2 and 30),
  pueblo text not null default '',
  creditos int not null default 0,
  retenidos int not null default 0,
  positivos int not null default 0,
  negativos int not null default 0,
  invitado_por uuid references public.perfiles(id),
  creado timestamptz not null default now(),
  check (retenidos >= 0 and creditos >= retenidos)
);

create table public.invitaciones (
  codigo text primary key,
  creado_por uuid references public.perfiles(id) on delete cascade,
  usado_por uuid references public.perfiles(id) on delete set null,
  usado_en timestamptz,
  creado timestamptz not null default now()
);

-- ========== ARTÍCULOS ==========
create table public.articulos (
  id uuid primary key default gen_random_uuid(),
  dueno uuid not null references public.perfiles(id) on delete cascade,
  categoria text not null check (categoria in ('puzzle','libro')),
  titulo text not null check (char_length(titulo) between 2 and 120),
  descripcion text not null default '',
  fotos text[] not null default '{}',
  operaciones text[] not null default '{prestamo}',
  estado text not null default 'disponible'
    check (estado in ('disponible','reservado','prestado','pausado','retirado')),
  veces_prestado int not null default 0,
  veces_cambiado int not null default 0,
  estrellas_suma int not null default 0,
  estrellas_n int not null default 0,
  -- puzzle
  marca text, piezas int, estado_puzzle text, estado_caja text,
  faltan_piezas boolean not null default false,
  en_plancha boolean not null default false,
  -- libro
  autor text, editorial text, idioma text, estado_libro text,
  creado timestamptz not null default now(),
  check (operaciones <@ array['prestamo','cesion','intercambio'] and cardinality(operaciones) > 0)
);
create index on public.articulos (dueno);
create index on public.articulos (estado);

create table public.operaciones (
  id uuid primary key default gen_random_uuid(),
  articulo uuid not null references public.articulos(id) on delete cascade,
  tipo text not null check (tipo in ('prestamo','cesion','intercambio')),
  dueno uuid not null references public.perfiles(id),
  receptor uuid not null references public.perfiles(id),
  articulo_cambio uuid references public.articulos(id) on delete set null,
  estado text not null default 'pedida'
    check (estado in ('pedida','reservada','en_curso','cerrada','no_devuelto','cancelada','rechazada','caducada')),
  fianza boolean not null default false,
  importe int not null default 1, -- créditos: 1 préstamo, 2 «para ti», 0 intercambio
  pedida_en timestamptz not null default now(),
  aceptada_en timestamptz,
  entrega_marcada_por uuid,
  entregada_en timestamptz,
  vence date,
  ampliada boolean not null default false,
  devuelta_en timestamptz,
  nota_devolucion text,
  completo boolean,
  aviso_3d boolean not null default false,
  aviso_hoy boolean not null default false
);
create index on public.operaciones (articulo);
create index on public.operaciones (dueno);
create index on public.operaciones (receptor);

create table public.propietarios (
  id bigint generated always as identity primary key,
  articulo uuid not null references public.articulos(id) on delete cascade,
  usuario uuid not null references public.perfiles(id) on delete cascade,
  desde timestamptz not null default now(),
  hasta timestamptz,
  operacion uuid references public.operaciones(id) on delete set null
);

create table public.movimientos (
  id bigint generated always as identity primary key,
  usuario uuid not null references public.perfiles(id) on delete cascade,
  cantidad int not null,
  tipo text not null check (tipo in ('bienvenida','fianza','liberacion','cobro','pago')),
  operacion uuid references public.operaciones(id) on delete set null,
  creado timestamptz not null default now()
);

create table public.val_usuarios (
  operacion uuid not null references public.operaciones(id) on delete cascade,
  autor uuid not null references public.perfiles(id) on delete cascade,
  valorado uuid not null references public.perfiles(id) on delete cascade,
  positivo boolean not null,
  comentario text not null default '',
  creado timestamptz not null default now(),
  primary key (operacion, autor)
);

create table public.val_articulos (
  operacion uuid not null references public.operaciones(id) on delete cascade,
  articulo uuid not null references public.articulos(id) on delete cascade,
  autor uuid not null references public.perfiles(id) on delete cascade,
  estrellas int not null check (estrellas between 1 and 5),
  comentario text not null default '',
  creado timestamptz not null default now(),
  primary key (operacion, autor)
);

create table public.favoritos (
  usuario uuid not null references public.perfiles(id) on delete cascade,
  articulo uuid not null references public.articulos(id) on delete cascade,
  primary key (usuario, articulo)
);

create table public.espera (
  articulo uuid not null references public.articulos(id) on delete cascade,
  usuario uuid not null references public.perfiles(id) on delete cascade,
  creado timestamptz not null default now(),
  avisado_en timestamptz,
  prioridad_hasta timestamptz,
  primary key (articulo, usuario)
);

create table public.bloqueos (
  quien uuid not null references public.perfiles(id) on delete cascade,
  bloqueado uuid not null references public.perfiles(id) on delete cascade,
  primary key (quien, bloqueado)
);

create table public.conversaciones (
  id uuid primary key default gen_random_uuid(),
  a uuid not null references public.perfiles(id) on delete cascade,
  b uuid not null references public.perfiles(id) on delete cascade,
  articulo uuid references public.articulos(id) on delete set null,
  operacion uuid references public.operaciones(id) on delete set null,
  actualizada timestamptz not null default now()
);
create index on public.conversaciones (a);
create index on public.conversaciones (b);

create table public.mensajes (
  id bigint generated always as identity primary key,
  conversacion uuid not null references public.conversaciones(id) on delete cascade,
  autor uuid references public.perfiles(id) on delete cascade, -- null = mensaje del sistema
  texto text not null check (char_length(texto) between 1 and 2000),
  creado timestamptz not null default now(),
  leido boolean not null default false
);
create index on public.mensajes (conversacion, creado);

create table public.avisos (
  id bigint generated always as identity primary key,
  usuario uuid not null references public.perfiles(id) on delete cascade,
  texto text not null,
  enlace text not null default '',
  leido boolean not null default false,
  creado timestamptz not null default now()
);
create index on public.avisos (usuario, creado desc);

create table public.anuncios (
  id bigint generated always as identity primary key,
  comercio text not null,
  texto text not null default '',
  imagen text,
  enlace text,
  desde date not null default current_date,
  hasta date,
  activo boolean not null default true
);

-- ========== AYUDANTES INTERNOS ==========
create or replace function public._yo() returns uuid language sql stable as $$ select auth.uid() $$;

create or replace function public._avisar(p_usuario uuid, p_texto text, p_enlace text default '')
returns void language sql security definer set search_path = public as $$
  insert into avisos(usuario, texto, enlace) values (p_usuario, p_texto, p_enlace);
$$;

create or replace function public._conversacion(p_x uuid, p_y uuid, p_articulo uuid, p_operacion uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if p_operacion is not null then
    v := (select id from conversaciones where operacion = p_operacion limit 1);
    if v is not null then return v; end if;
  end if;
  v := (select id from conversaciones
   where ((a = p_x and b = p_y) or (a = p_y and b = p_x))
     and articulo is not distinct from p_articulo and operacion is null
   limit 1);
  if v is not null then
    if p_operacion is not null then update conversaciones set operacion = p_operacion where id = v; end if;
    return v;
  end if;
  insert into conversaciones(a, b, articulo, operacion) values (p_x, p_y, p_articulo, p_operacion) returning id into v;
  return v;
end $$;

create or replace function public._sistema(p_conv uuid, p_texto text)
returns void language sql security definer set search_path = public as $$
  insert into mensajes(conversacion, autor, texto) values (p_conv, null, p_texto);
  update conversaciones set actualizada = now() where id = p_conv;
$$;

create or replace function public._bloqueado(p_x uuid, p_y uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from bloqueos where (quien = p_x and bloqueado = p_y) or (quien = p_y and bloqueado = p_x));
$$;

create or replace function public._liberar_fianza(p_op operaciones) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_op.fianza then
    update perfiles set retenidos = retenidos - p_op.importe where id = p_op.receptor;
    insert into movimientos(usuario, cantidad, tipo, operacion) values (p_op.receptor, 0, 'liberacion', p_op.id);
    update operaciones set fianza = false where id = p_op.id;
  end if;
end $$;

create or replace function public._cobrar_fianza(p_op operaciones) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_op.fianza then
    update perfiles set retenidos = retenidos - p_op.importe, creditos = creditos - p_op.importe where id = p_op.receptor;
    update perfiles set creditos = creditos + p_op.importe where id = p_op.dueno;
    insert into movimientos(usuario, cantidad, tipo, operacion) values (p_op.receptor, -p_op.importe, 'pago', p_op.id);
    insert into movimientos(usuario, cantidad, tipo, operacion) values (p_op.dueno, p_op.importe, 'cobro', p_op.id);
    update operaciones set fianza = false where id = p_op.id;
  end if;
end $$;

-- Deja el artículo disponible y avisa a la lista de espera (48 h de prioridad) o a quien lo tenga en favoritos.
create or replace function public._liberar_articulo(p_articulo uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_art articulos; v_sig espera; v_h int;
begin
  v_h := (select horas_prioridad from ajustes where id = 1);
  update articulos set estado = 'disponible' where id = p_articulo;
  v_art := (select t from articulos t where id = p_articulo);
  v_sig := (select t from espera t where articulo = p_articulo and avisado_en is null order by creado limit 1);
  if v_sig.usuario is not null then
    update espera set avisado_en = now(), prioridad_hasta = now() + make_interval(hours => v_h)
     where articulo = p_articulo and usuario = v_sig.usuario;
    perform _avisar(v_sig.usuario, '«' || v_art.titulo || '» vuelve a estar disponible. Tienes ' || v_h || ' h de prioridad para pedirlo.', '#/articulo/' || p_articulo);
  else
    insert into avisos(usuario, texto, enlace)
      select f.usuario, '«' || v_art.titulo || '», de tus favoritos, está disponible.', '#/articulo/' || p_articulo
        from favoritos f where f.articulo = p_articulo and f.usuario <> v_art.dueno;
  end if;
end $$;

-- Pasa el artículo a un dueño nuevo («para ti» o intercambio).
create or replace function public._cambiar_dueno(p_articulo uuid, p_nuevo uuid, p_op uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update propietarios set hasta = now() where articulo = p_articulo and hasta is null;
  insert into propietarios(articulo, usuario, operacion) values (p_articulo, p_nuevo, p_op);
  update articulos set dueno = p_nuevo, veces_cambiado = veces_cambiado + 1 where id = p_articulo;
  delete from espera where articulo = p_articulo;
  perform _liberar_articulo(p_articulo);
end $$;

-- ========== ALTA DE USUARIOS ==========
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
    v_inv := (select t from invitaciones t where codigo = v_codigo and usado_por is null);
  end if;
  if v_aj.invitacion_obligatoria and v_inv.codigo is null then
    raise exception 'Código de invitación no válido o ya usado';
  end if;
  insert into perfiles(id, nombre, pueblo, creditos, invitado_por)
    values (new.id, v_nombre, trim(coalesce(new.raw_user_meta_data->>'pueblo', '')), v_aj.creditos_bienvenida, v_inv.creado_por);
  insert into movimientos(usuario, cantidad, tipo) values (new.id, v_aj.creditos_bienvenida, 'bienvenida');
  if v_inv.codigo is not null then
    update invitaciones set usado_por = new.id, usado_en = now() where codigo = v_inv.codigo;
  end if;
  return new;
end $$;

create trigger trukeka_nuevo_usuario after insert on auth.users
  for each row execute function public._nuevo_usuario();

-- ========== ACCIONES (RPC) ==========

-- Comprueba antes del alta para dar un error claro (lo usa la pantalla de registro)
create or replace function public.comprobar_alta(p_nombre text, p_codigo text) returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if char_length(trim(coalesce(p_nombre,''))) < 2 then return 'El nombre de usuario debe tener al menos 2 letras'; end if;
  if exists(select 1 from perfiles where lower(nombre) = lower(trim(p_nombre))) then return 'Ese nombre de usuario ya existe'; end if;
  if (select invitacion_obligatoria from ajustes where id = 1)
     and not exists(select 1 from invitaciones where codigo = upper(trim(coalesce(p_codigo,''))) and usado_por is null) then
    return 'Código de invitación no válido o ya usado';
  end if;
  return null;
end $$;

-- Consulta mínima para que el proyecto gratuito no se pause (la usa la tarea de GitHub)
create or replace function public.ping() returns int language sql stable as $$ select 1 $$;

create or replace function public.crear_invitacion() returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if auth.uid() is null then raise exception 'Sin sesión'; end if;
  if (select count(*) from invitaciones where creado_por = auth.uid() and usado_por is null) >= 5 then
    raise exception 'Ya tienes 5 códigos sin usar';
  end if;
  loop
    v := 'TK-' || upper(substr(translate(md5(random()::text || clock_timestamp()::text), '01', ''), 1, 6));
    exit when not exists(select 1 from invitaciones where codigo = v);
  end loop;
  insert into invitaciones(codigo, creado_por) values (v, auth.uid());
  return v;
end $$;

create or replace function public.publicar_articulo(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'Sin sesión'; end if;
  insert into articulos(dueno, categoria, titulo, descripcion, fotos, operaciones,
      marca, piezas, estado_puzzle, estado_caja, faltan_piezas, en_plancha,
      autor, editorial, idioma, estado_libro)
  values (auth.uid(), p->>'categoria', trim(p->>'titulo'), coalesce(p->>'descripcion',''),
      coalesce(array(select jsonb_array_elements_text(p->'fotos')), '{}'),
      coalesce(array(select jsonb_array_elements_text(p->'operaciones')), '{prestamo}'),
      nullif(p->>'marca',''), nullif(p->>'piezas','')::int, nullif(p->>'estado_puzzle',''), nullif(p->>'estado_caja',''),
      coalesce((p->>'faltan_piezas')::boolean, false), coalesce((p->>'en_plancha')::boolean, false),
      nullif(p->>'autor',''), nullif(p->>'editorial',''), nullif(p->>'idioma',''), nullif(p->>'estado_libro',''))
  returning id into v;
  insert into propietarios(articulo, usuario) values (v, auth.uid());
  return v;
end $$;

create or replace function public.editar_articulo(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update articulos set
    titulo = trim(p->>'titulo'), descripcion = coalesce(p->>'descripcion',''),
    fotos = coalesce(array(select jsonb_array_elements_text(p->'fotos')), '{}'),
    operaciones = coalesce(array(select jsonb_array_elements_text(p->'operaciones')), '{prestamo}'),
    marca = nullif(p->>'marca',''), piezas = nullif(p->>'piezas','')::int,
    estado_puzzle = nullif(p->>'estado_puzzle',''), estado_caja = nullif(p->>'estado_caja',''),
    faltan_piezas = coalesce((p->>'faltan_piezas')::boolean, false), en_plancha = coalesce((p->>'en_plancha')::boolean, false),
    autor = nullif(p->>'autor',''), editorial = nullif(p->>'editorial',''),
    idioma = nullif(p->>'idioma',''), estado_libro = nullif(p->>'estado_libro','')
  where id = p_id and dueno = auth.uid();
  if not found then raise exception 'No es tu artículo'; end if;
end $$;

-- pausar: disponible <-> pausado; retirar: lo oculta del catálogo (solo si no está reservado ni prestado)
create or replace function public.cambiar_estado_articulo(p_id uuid, p_estado text) returns void
language plpgsql security definer set search_path = public as $$
declare v articulos;
begin
  perform 1 from articulos where id = p_id and dueno = auth.uid() for update;
  v := (select t from articulos t where id = p_id and dueno = auth.uid());
  if v.id is null then raise exception 'No es tu artículo'; end if;
  if v.estado in ('reservado','prestado') then raise exception 'Está reservado o prestado; espera a que vuelva'; end if;
  if p_estado = 'disponible' then
    perform _liberar_articulo(p_id);
  elsif p_estado in ('pausado','retirado') then
    update articulos set estado = p_estado where id = p_id;
    -- las peticiones pendientes se rechazan
    perform responder_peticion(o.id, false) from operaciones o where o.articulo = p_id and o.estado = 'pedida';
  else
    raise exception 'Estado no válido';
  end if;
end $$;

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

create or replace function public.responder_peticion(p_op uuid, p_aceptar boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v operaciones; v_art articulos; v_conv uuid; o operaciones;
begin
  perform 1 from operaciones where id = p_op for update;
  v := (select t from operaciones t where id = p_op);
  if v.id is null or v.estado <> 'pedida' then raise exception 'La petición ya no está pendiente'; end if;
  -- el dueño responde; cambiar_estado_articulo también la usa internamente (mismo dueño)
  if v.dueno <> auth.uid() then raise exception 'Solo el dueño puede responder'; end if;
  perform 1 from articulos where id = v.articulo for update;
  v_art := (select t from articulos t where id = v.articulo);
  v_conv := _conversacion(v.dueno, v.receptor, v.articulo, v.id);
  if not p_aceptar then
    update operaciones set estado = 'rechazada' where id = p_op;
    perform _liberar_fianza(v);
    perform _sistema(v_conv, 'Petición rechazada. Si había fianza, el crédito vuelve a estar libre.');
    perform _avisar(v.receptor, 'Han rechazado tu petición de «' || v_art.titulo || '».', '#/chat/' || v_conv);
    return;
  end if;
  if v_art.estado <> 'disponible' then raise exception 'El artículo ya no está disponible'; end if;
  if v.tipo = 'intercambio' then
    if not exists(select 1 from articulos where id = v.articulo_cambio and dueno = v.receptor and estado = 'disponible') then
      raise exception 'El artículo ofrecido a cambio ya no está disponible';
    end if;
    update articulos set estado = 'reservado' where id = v.articulo_cambio;
  end if;
  update articulos set estado = 'reservado' where id = v.articulo;
  update operaciones set estado = 'reservada', aceptada_en = now() where id = p_op;
  -- el resto de peticiones del artículo se rechazan
  for o in select * from operaciones where articulo = v.articulo and estado = 'pedida' and id <> p_op loop
    update operaciones set estado = 'rechazada' where id = o.id;
    perform _liberar_fianza(o);
    perform _avisar(o.receptor, '«' || v_art.titulo || '» se ha reservado para otra persona. Puedes apuntarte a la lista de espera.', '#/articulo/' || v.articulo);
  end loop;
  perform _sistema(v_conv, 'Petición aceptada. Artículo reservado 7 días: quedad para la entrega en mano.');
  perform _avisar(v.receptor, 'Han aceptado tu petición de «' || v_art.titulo || '». Quedad para la entrega.', '#/chat/' || v_conv);
end $$;

create or replace function public.cancelar_peticion(p_op uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v operaciones; v_conv uuid;
begin
  perform 1 from operaciones where id = p_op for update;
  v := (select t from operaciones t where id = p_op);
  if v.id is null or v.receptor <> auth.uid() then raise exception 'No es tu petición'; end if;
  if v.estado not in ('pedida','reservada') then raise exception 'Ya no se puede cancelar'; end if;
  update operaciones set estado = 'cancelada' where id = p_op;
  perform _liberar_fianza(v);
  v_conv := _conversacion(v.dueno, v.receptor, v.articulo, v.id);
  perform _sistema(v_conv, 'Petición cancelada por quien la hizo.');
  if v.estado = 'reservada' then
    if v.articulo_cambio is not null then update articulos set estado = 'disponible' where id = v.articulo_cambio; end if;
    perform _liberar_articulo(v.articulo);
  end if;
end $$;

-- Uno marca "entregado" y el otro lo confirma.
create or replace function public.marcar_entregado(p_op uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v operaciones; v_yo uuid := auth.uid(); v_conv uuid; v_dias int; v_art articulos;
begin
  perform 1 from operaciones where id = p_op for update;
  v := (select t from operaciones t where id = p_op);
  if v.id is null or v_yo not in (v.dueno, v.receptor) then raise exception 'No participas en esta operación'; end if;
  if v.estado <> 'reservada' then raise exception 'La operación no está reservada'; end if;
  v_conv := _conversacion(v.dueno, v.receptor, v.articulo, v.id);
  v_art := (select t from articulos t where id = v.articulo);
  if v.entrega_marcada_por is null or v.entrega_marcada_por = v_yo then
    update operaciones set entrega_marcada_por = v_yo where id = p_op;
    perform _sistema(v_conv, (select nombre from perfiles where id = v_yo) || ' marca la entrega como hecha. Falta que la otra persona lo confirme.');
    perform _avisar(case when v_yo = v.dueno then v.receptor else v.dueno end,
      'Confirma la entrega de «' || v_art.titulo || '».', '#/prestamos');
    return 'marcado';
  end if;
  -- confirmación del otro
  update operaciones set entregada_en = now() where id = p_op;
  if v.tipo = 'prestamo' then
    v_dias := (select dias_prestamo from ajustes where id = 1);
    update operaciones set estado = 'en_curso', vence = current_date + v_dias where id = p_op;
    update articulos set estado = 'prestado' where id = v.articulo;
    perform _sistema(v_conv, 'Entrega confirmada. Devolución prevista: ' || to_char(current_date + v_dias, 'DD/MM/YYYY') || '.');
  else
    update operaciones set estado = 'cerrada', devuelta_en = now() where id = p_op;
    v := (select t from operaciones t where id = p_op);
    perform _cobrar_fianza(v);
    perform _cambiar_dueno(v.articulo, v.receptor, v.id);
    if v.tipo = 'intercambio' and v.articulo_cambio is not null then
      perform _cambiar_dueno(v.articulo_cambio, v.dueno, v.id);
    end if;
    perform _sistema(v_conv, 'Entrega confirmada. El artículo cambia de dueño. Ya podéis valoraros.');
  end if;
  return 'confirmado';
end $$;

create or replace function public.ampliar_prestamo(p_op uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v operaciones; v_dias int;
begin
  perform 1 from operaciones where id = p_op for update;
  v := (select t from operaciones t where id = p_op);
  if v.id is null or v.receptor <> auth.uid() then raise exception 'No es tu préstamo'; end if;
  if v.estado <> 'en_curso' then raise exception 'El préstamo no está en curso'; end if;
  if v.ampliada then raise exception 'Solo se puede ampliar una vez'; end if;
  if exists(select 1 from espera where articulo = v.articulo) then raise exception 'Hay lista de espera; no se puede ampliar'; end if;
  v_dias := (select dias_prestamo from ajustes where id = 1);
  update operaciones set ampliada = true, vence = vence + v_dias, aviso_3d = false, aviso_hoy = false where id = p_op;
  perform _sistema(_conversacion(v.dueno, v.receptor, v.articulo, v.id), 'Préstamo ampliado ' || v_dias || ' días.');
end $$;

create or replace function public.confirmar_devolucion(p_op uuid, p_completo boolean default null, p_nota text default '') returns void
language plpgsql security definer set search_path = public as $$
declare v operaciones;
begin
  perform 1 from operaciones where id = p_op for update;
  v := (select t from operaciones t where id = p_op);
  if v.id is null or v.dueno <> auth.uid() then raise exception 'Solo el dueño confirma la devolución'; end if;
  if v.estado <> 'en_curso' then raise exception 'El préstamo no está en curso'; end if;
  update operaciones set estado = 'cerrada', devuelta_en = now(), completo = p_completo, nota_devolucion = nullif(trim(p_nota), '') where id = p_op;
  perform _cobrar_fianza(v);
  update articulos set veces_prestado = veces_prestado + 1,
     faltan_piezas = case when p_completo = false then true else faltan_piezas end
   where id = v.articulo;
  perform _sistema(_conversacion(v.dueno, v.receptor, v.articulo, v.id),
     'Devolución confirmada' || case when p_completo = false then ' (faltan piezas)' else '' end || '. El crédito pasa al dueño. Ya podéis valoraros.');
  perform _avisar(v.receptor, 'Devolución confirmada. Valora la operación.', '#/prestamos');
  delete from espera where articulo = v.articulo and usuario = v.receptor;
  perform _liberar_articulo(v.articulo);
end $$;

create or replace function public.cerrar_no_devuelto(p_op uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v operaciones;
begin
  perform 1 from operaciones where id = p_op for update;
  v := (select t from operaciones t where id = p_op);
  if v.id is null or v.dueno <> auth.uid() then raise exception 'Solo el dueño puede cerrarlo'; end if;
  if v.estado <> 'en_curso' then raise exception 'El préstamo no está en curso'; end if;
  if v.vence >= current_date then raise exception 'Aún no ha vencido'; end if;
  update operaciones set estado = 'no_devuelto', devuelta_en = now() where id = p_op;
  perform _cobrar_fianza(v);
  update articulos set estado = 'retirado' where id = v.articulo;
  delete from espera where articulo = v.articulo;
  perform _sistema(_conversacion(v.dueno, v.receptor, v.articulo, v.id), 'El dueño cierra el préstamo como no devuelto y se queda la fianza.');
end $$;

create or replace function public.valorar(p_op uuid, p_positivo boolean, p_comentario text default '',
  p_estrellas int default null, p_comentario_articulo text default '') returns void
language plpgsql security definer set search_path = public as $$
declare v operaciones; v_yo uuid := auth.uid(); v_otro uuid; v_art uuid;
begin
  v := (select t from operaciones t where id = p_op);
  if v.id is null or v_yo not in (v.dueno, v.receptor) then raise exception 'No participas en esta operación'; end if;
  if v.estado not in ('cerrada','no_devuelto') then raise exception 'Se valora al cerrar la operación'; end if;
  v_otro := case when v_yo = v.dueno then v.receptor else v.dueno end;
  insert into val_usuarios(operacion, autor, valorado, positivo, comentario)
    values (p_op, v_yo, v_otro, p_positivo, coalesce(trim(p_comentario), ''));
  update perfiles set positivos = positivos + (case when p_positivo then 1 else 0 end),
                      negativos = negativos + (case when p_positivo then 0 else 1 end) where id = v_otro;
  if p_estrellas is not null then
    -- valora el artículo que ha recibido
    v_art := case when v_yo = v.receptor then v.articulo else v.articulo_cambio end;
    if v_art is not null and v.estado = 'cerrada' then
      insert into val_articulos(operacion, articulo, autor, estrellas, comentario)
        values (p_op, v_art, v_yo, p_estrellas, coalesce(trim(p_comentario_articulo), ''));
      update articulos set estrellas_suma = estrellas_suma + p_estrellas, estrellas_n = estrellas_n + 1 where id = v_art;
    end if;
  end if;
end $$;

create or replace function public.apuntarse_espera(p_articulo uuid, p_apuntar boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_apuntar then
    if exists(select 1 from articulos where id = p_articulo and dueno = auth.uid()) then raise exception 'Es tu artículo'; end if;
    if not exists(select 1 from articulos where id = p_articulo and estado in ('reservado','prestado')) then
      raise exception 'Está disponible: puedes pedirlo directamente';
    end if;
    if exists(select 1 from operaciones where articulo = p_articulo and receptor = auth.uid() and estado in ('pedida','reservada','en_curso')) then
      raise exception 'Ya lo tienes pedido o en casa';
    end if;
    insert into espera(articulo, usuario) values (p_articulo, auth.uid()) on conflict do nothing;
  else
    delete from espera where articulo = p_articulo and usuario = auth.uid();
  end if;
end $$;

create or replace function public.abrir_conversacion(p_otro uuid, p_articulo uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_otro = auth.uid() then raise exception 'No válido'; end if;
  if _bloqueado(auth.uid(), p_otro) then raise exception 'No puedes escribir a este usuario'; end if;
  return _conversacion(auth.uid(), p_otro, p_articulo, null);
end $$;

create or replace function public.marcar_leidos(p_conv uuid) returns void
language sql security definer set search_path = public as $$
  update mensajes set leido = true
   where conversacion = p_conv and leido = false and coalesce(autor, '00000000-0000-0000-0000-000000000000') <> auth.uid()
     and exists(select 1 from conversaciones c where c.id = p_conv and auth.uid() in (c.a, c.b));
$$;

-- Bandeja: conversaciones con el último mensaje y no leídos
create or replace function public.bandeja() returns table(
  id uuid, otro uuid, otro_nombre text, articulo uuid, articulo_titulo text, ultimo text, ultimo_en timestamptz, no_leidos bigint)
language sql stable security definer set search_path = public as $$
  select c.id, o.id, o.nombre, c.articulo, a.titulo,
    (select m.texto from mensajes m where m.conversacion = c.id order by m.creado desc limit 1),
    c.actualizada,
    (select count(*) from mensajes m where m.conversacion = c.id and not m.leido and coalesce(m.autor, '00000000-0000-0000-0000-000000000000') <> auth.uid())
  from conversaciones c
  join perfiles o on o.id = case when c.a = auth.uid() then c.b else c.a end
  left join articulos a on a.id = c.articulo
  where auth.uid() in (c.a, c.b)
    and not _bloqueado(c.a, c.b)
  order by (select count(*) from mensajes m where m.conversacion = c.id and not m.leido and coalesce(m.autor, '00000000-0000-0000-0000-000000000000') <> auth.uid()) > 0 desc,
           c.actualizada desc;
$$;

-- Mensaje nuevo: actualiza la conversación y avisa al otro
create or replace function public._tras_mensaje() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update conversaciones set actualizada = now() where id = new.conversacion;
  return new;
end $$;
create trigger trukeka_tras_mensaje after insert on public.mensajes
  for each row when (new.autor is not null) execute function public._tras_mensaje();

-- ========== TAREAS PERIÓDICAS ==========
create or replace function public.tareas_periodicas() returns void
language plpgsql security definer set search_path = public as $$
declare o operaciones; e espera; v_dias_res int; v_h int; v_t text;
begin
  v_dias_res := (select dias_reserva from ajustes where id = 1);
  v_h := (select horas_prioridad from ajustes where id = 1);
  -- reservas caducadas
  for o in select * from operaciones where estado = 'reservada' and aceptada_en < now() - make_interval(days => v_dias_res) loop
    update operaciones set estado = 'caducada' where id = o.id;
    perform _liberar_fianza(o);
    if o.articulo_cambio is not null then update articulos set estado = 'disponible' where id = o.articulo_cambio; end if;
    perform _sistema(_conversacion(o.dueno, o.receptor, o.articulo, o.id), 'La reserva ha caducado sin entrega. El artículo vuelve a estar disponible.');
    perform _liberar_articulo(o.articulo);
  end loop;
  -- recordatorios de devolución
  for o in select * from operaciones where estado = 'en_curso' and not aviso_3d and vence - current_date <= 3 and vence > current_date loop
    v_t := (select titulo from articulos where id = o.articulo);
    perform _avisar(o.receptor, 'Quedan ' || (o.vence - current_date) || ' días para devolver «' || v_t || '».', '#/prestamos');
    update operaciones set aviso_3d = true where id = o.id;
  end loop;
  for o in select * from operaciones where estado = 'en_curso' and not aviso_hoy and vence <= current_date loop
    v_t := (select titulo from articulos where id = o.articulo);
    perform _avisar(o.receptor, 'Hoy vence el préstamo de «' || v_t || '».', '#/prestamos');
    perform _avisar(o.dueno, 'Hoy vence el préstamo de tu «' || v_t || '».', '#/prestamos');
    update operaciones set aviso_hoy = true where id = o.id;
  end loop;
  -- prioridad de la lista de espera agotada: pasa al siguiente
  for e in select es.* from espera es join articulos a on a.id = es.articulo
            where a.estado = 'disponible' and es.prioridad_hasta is not null and es.prioridad_hasta < now() loop
    delete from espera where articulo = e.articulo and usuario = e.usuario;
    perform _liberar_articulo(e.articulo);
  end loop;
end $$;

-- ========== SEGURIDAD (RLS) ==========
alter table public.ajustes enable row level security;
alter table public.perfiles enable row level security;
alter table public.invitaciones enable row level security;
alter table public.articulos enable row level security;
alter table public.operaciones enable row level security;
alter table public.propietarios enable row level security;
alter table public.movimientos enable row level security;
alter table public.val_usuarios enable row level security;
alter table public.val_articulos enable row level security;
alter table public.favoritos enable row level security;
alter table public.espera enable row level security;
alter table public.bloqueos enable row level security;
alter table public.conversaciones enable row level security;
alter table public.mensajes enable row level security;
alter table public.avisos enable row level security;
alter table public.anuncios enable row level security;

create policy leer on public.ajustes for select to authenticated using (true);
create policy leer on public.perfiles for select to authenticated using (true);
create policy editar_propio on public.perfiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy mias on public.invitaciones for select to authenticated using (creado_por = auth.uid());
create policy leer on public.articulos for select to authenticated using (estado <> 'retirado' or dueno = auth.uid());
create policy leer on public.operaciones for select to authenticated using (true);
create policy leer on public.propietarios for select to authenticated using (true);
create policy mios on public.movimientos for select to authenticated using (usuario = auth.uid());
create policy leer on public.val_usuarios for select to authenticated using (true);
create policy leer on public.val_articulos for select to authenticated using (true);
create policy mios on public.favoritos for all to authenticated using (usuario = auth.uid()) with check (usuario = auth.uid());
create policy leer on public.espera for select to authenticated using (true);
create policy mios on public.bloqueos for all to authenticated using (quien = auth.uid()) with check (quien = auth.uid());
create policy mias on public.conversaciones for select to authenticated using (auth.uid() in (a, b));
create policy leer on public.mensajes for select to authenticated
  using (exists(select 1 from conversaciones c where c.id = conversacion and auth.uid() in (c.a, c.b)));
create policy escribir on public.mensajes for insert to authenticated
  with check (autor = auth.uid() and exists(select 1 from conversaciones c where c.id = conversacion
     and auth.uid() in (c.a, c.b) and not public._bloqueado(c.a, c.b)));
create policy mios on public.avisos for select to authenticated using (usuario = auth.uid());
create policy marcar on public.avisos for update to authenticated using (usuario = auth.uid()) with check (usuario = auth.uid());
create policy leer on public.anuncios for select to authenticated using (activo and desde <= current_date and (hasta is null or hasta >= current_date));

-- Permisos: lectura general; escritura solo donde hace falta y en columnas concretas
revoke all on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;
grant update (nombre, pueblo) on public.perfiles to authenticated;
grant insert, delete on public.favoritos, public.bloqueos to authenticated;
grant insert (conversacion, autor, texto) on public.mensajes to authenticated;
grant update (leido) on public.avisos to authenticated;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.crear_invitacion, public.publicar_articulo, public.editar_articulo,
  public.cambiar_estado_articulo, public.pedir, public.responder_peticion, public.cancelar_peticion,
  public.marcar_entregado, public.ampliar_prestamo, public.confirmar_devolucion, public.cerrar_no_devuelto,
  public.valorar, public.apuntarse_espera, public.abrir_conversacion, public.marcar_leidos, public.bandeja
  to authenticated;
revoke execute on function public._avisar, public._conversacion, public._sistema, public._liberar_fianza,
  public._cobrar_fianza, public._liberar_articulo, public._cambiar_dueno, public.tareas_periodicas
  from authenticated;
grant execute on function public._bloqueado, public._yo to authenticated;
grant execute on function public.comprobar_alta, public.ping to anon, authenticated;

-- Tiempo real para chat y avisos
alter publication supabase_realtime add table public.mensajes, public.avisos;

-- ========== FOTOS ==========
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('fotos', 'fotos', true, 1048576, array['image/jpeg','image/webp','image/png']);
create policy "fotos_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "fotos_borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ========== TAREA CADA HORA ==========
create extension if not exists pg_cron;
select cron.schedule('trukeka-tareas', '7 * * * *', $$select public.tareas_periodicas()$$);
