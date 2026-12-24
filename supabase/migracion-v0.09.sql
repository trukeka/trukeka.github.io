-- Trukeka · supabase/migracion-v0.09.sql · v0.01 · 2026-12-24
-- Explicación: ampliar un préstamo necesita el visto bueno del dueño.
--   1. Quien tiene el artículo lo pide (ampliar_prestamo): el plazo no cambia todavía.
--   2. El dueño acepta o rechaza (responder_ampliacion). Solo al aceptar se suman los días.
-- Se pega entera en el SQL Editor de Supabase y se ejecuta (se puede repetir).
-- No depende de la v0.08: da igual cuál de las dos se aplique antes.
-- Aplicar ANTES de publicar la app v0.15.

-- null = no se ha pedido o ya se aceptó (entonces ampliada = true)
alter table public.operaciones add column if not exists ampliacion text;
alter table public.operaciones drop constraint if exists operaciones_ampliacion;
alter table public.operaciones add constraint operaciones_ampliacion
  check (ampliacion in ('pedida','rechazada'));

create or replace function public.ampliar_prestamo(p_op uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v operaciones; v_dias int; v_titulo text;
begin
  perform 1 from operaciones where id = p_op for update;
  v := (select t from operaciones t where id = p_op);
  if v.id is null or v.receptor is distinct from auth.uid() then raise exception 'No es tu préstamo'; end if;
  if v.estado <> 'en_curso' then raise exception 'El préstamo no está en curso'; end if;
  if v.ampliada then raise exception 'Solo se puede ampliar una vez'; end if;
  if v.ampliacion = 'pedida' then raise exception 'Ya has pedido la ampliación; falta que el dueño responda'; end if;
  if v.ampliacion = 'rechazada' then raise exception 'El dueño no ha aceptado la ampliación'; end if;
  if exists(select 1 from espera where articulo = v.articulo) then raise exception 'Hay lista de espera; no se puede ampliar'; end if;
  v_dias := (select dias_prestamo from ajustes where id = 1);
  v_titulo := (select titulo from articulos where id = v.articulo);
  update operaciones set ampliacion = 'pedida' where id = p_op;
  perform _sistema(_conversacion(v.dueno, v.receptor, v.articulo, v.id),
    (select nombre from perfiles where id = v.receptor) || ' pide ampliar el préstamo ' || v_dias || ' días. Falta que el dueño lo confirme.');
  perform _avisar(v.dueno, 'Te piden ampliar ' || v_dias || ' días el préstamo de «' || v_titulo || '».', '#/prestamos');
end $$;

create or replace function public.responder_ampliacion(p_op uuid, p_aceptar boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v operaciones; v_dias int; v_titulo text; v_vence date; v_conv uuid;
begin
  perform 1 from operaciones where id = p_op for update;
  v := (select t from operaciones t where id = p_op);
  if v.id is null or v.dueno is distinct from auth.uid() then raise exception 'Solo el dueño puede responder'; end if;
  if v.estado <> 'en_curso' or v.ampliacion is distinct from 'pedida' then raise exception 'No hay ninguna ampliación pendiente'; end if;
  if p_aceptar is null then raise exception 'Falta la respuesta'; end if;
  v_titulo := (select titulo from articulos where id = v.articulo);
  v_conv := _conversacion(v.dueno, v.receptor, v.articulo, v.id);
  if not p_aceptar then
    update operaciones set ampliacion = 'rechazada' where id = p_op;
    perform _sistema(v_conv, 'El dueño no acepta la ampliación. La devolución sigue siendo el ' || to_char(v.vence, 'DD/MM/YYYY') || '.');
    perform _avisar(v.receptor, 'No han aceptado ampliar el préstamo de «' || v_titulo || '». Devolución: ' || to_char(v.vence, 'DD/MM/YYYY') || '.', '#/prestamos');
    return;
  end if;
  -- alguien puede haberse apuntado después de pedirse la ampliación
  if exists(select 1 from espera where articulo = v.articulo) then
    raise exception 'Alguien se ha apuntado a la lista de espera; ya no se puede ampliar';
  end if;
  v_dias := (select dias_prestamo from ajustes where id = 1);
  -- si ya había vencido, los días cuentan desde hoy
  v_vence := greatest(v.vence, current_date) + v_dias;
  update operaciones set ampliada = true, ampliacion = null, vence = v_vence, aviso_3d = false, aviso_hoy = false where id = p_op;
  perform _sistema(v_conv, 'El dueño acepta la ampliación. Nueva fecha de devolución: ' || to_char(v_vence, 'DD/MM/YYYY') || '.');
  perform _avisar(v.receptor, 'Han aceptado ampliar el préstamo de «' || v_titulo || '» hasta el ' || to_char(v_vence, 'DD/MM/YYYY') || '.', '#/prestamos');
end $$;

revoke execute on function public.ampliar_prestamo(uuid), public.responder_ampliacion(uuid, boolean) from public, anon;
grant execute on function public.ampliar_prestamo(uuid), public.responder_ampliacion(uuid, boolean) to authenticated;
