/*
  Trukeka · admin/admin.js · v0.09 · 2026-12-28
  Explicación: panel de administración. Entrada con email, contraseña y verificación en
  dos pasos (código de una app de autenticación; sesión propia, separada de la app) y pestañas: resumen, denuncias, usuarios, artículos, préstamos,
  invitaciones, créditos y registro. Todo pasa por funciones admin_* de Supabase, que
  comprueban en el servidor que la cuenta es administradora, que ha pasado la verificación
  en dos pasos (aal2) y anotan cada decisión. Al abrirse, borra las fotos de cuentas
  eliminadas por inactividad.
  v0.03: lista de espera para entrar (emails de quien espera a que se abra el registro) en Invitaciones.
  v0.05: ojo para ver la contraseña.
  v0.06: límite de personas durante la prueba, en Invitaciones (necesita supabase/v0.11).
  v0.07: mensajes del formulario de contacto (necesita supabase/v0.12).
  v0.08: se responden desde aquí y la persona lo ve en la app (necesita supabase/v0.13).
  v0.09: cada consulta es una conversación que se responde y se cierra (necesita supabase/v0.14).
*/
'use strict';

const CONTACTO = (TRUKEKA.CONTACTO || '').trim();
const sb = supabase.createClient(TRUKEKA.SUPABASE_URL, TRUKEKA.SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'trukeka-admin' },
});
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const vista = $('#vista');
const APP = location.origin + location.pathname.replace(/admin\/?(index\.html)?$/, '');

/* ---------- utilidades ---------- */
// Campo de contraseña con un ojo para verla mientras se escribe
function campoClave(atributos) {
  return `<div class="campo-clave"><input type="password" name="clave" autocapitalize="none" autocorrect="off" spellcheck="false" ${atributos} required><button type="button" class="ver-clave" aria-label="Ver la contraseña"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/><path class="tachado" d="M4 4l16 16"/></svg></button></div>`;
}
function verClave(boton, ver) {
  boton.previousElementSibling.type = ver ? 'text' : 'password';
  boton.classList.toggle('viendo', ver);
  boton.setAttribute('aria-label', ver ? 'Ocultar la contraseña' : 'Ver la contraseña');
}
document.addEventListener('click', e => {
  const boton = e.target.closest('.ver-clave');
  if (boton) verClave(boton, boton.previousElementSibling.type === 'password');
});
// Al enviar se vuelve a ocultar, para que el móvil la reconozca y ofrezca guardarla
document.addEventListener('submit', e => $$('.ver-clave', e.target).forEach(b => verClave(b, false)), true);
function esc(t) {
  return String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function aviso(texto, ms = 3200) {
  const el = $('#aviso-flotante');
  el.textContent = texto; el.hidden = false;
  clearTimeout(aviso.t); aviso.t = setTimeout(() => { el.hidden = true; }, ms);
}
function fallo(e) {
  console.error(e);
  aviso((e && (e.message || e.error_description)) || 'Algo ha fallado', 5000);
}
async function rpc(nombre, args) {
  const { data, error } = await sb.rpc(nombre, args);
  if (error) throw error;
  return data;
}
function fecha(d) {
  if (!d) return '—';
  const x = new Date(d.length === 10 ? d + 'T12:00:00' : d);
  return x.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: '2-digit' });
}
function fechaHora(d) {
  if (!d) return '—';
  return new Date(d).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
const sinFecha = d => d && new Date(d).getFullYear() - new Date().getFullYear() > 50;
const suspendido = u => u.suspendido_hasta && new Date(u.suspendido_hasta) > new Date();
function estadoCuenta(u) {
  if (!suspendido(u)) return '';
  return sinFecha(u.suspendido_hasta) ? '<span class="etiqueta-roja">Bloqueado</span>'
    : `<span class="etiqueta-ocre">Suspendido hasta ${fecha(u.suspendido_hasta)}</span>`;
}
const normal = t => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const NOMBRE_OP = { prestamo: 'Préstamo', cesion: 'Para ti', intercambio: 'Intercambio' };
const ESTADO_OP = { pedida: 'Pedida', reservada: 'Reservada', en_curso: 'En curso', cerrada: 'Completada', no_devuelto: 'No devuelto', cancelada: 'Cancelada', rechazada: 'Rechazada', caducada: 'Caducada' };
const NOMBRE_ESTADO = { disponible: 'Disponible', reservado: 'Reservado', prestado: 'Prestado', pausado: 'Pausado', retirado: 'Retirado' };
const TIPO_DEN = { articulo: 'Artículo', usuario: 'Usuario', chat: 'Conversación', reclamacion: 'Reclamación' };
const DECISION = { ocultar: 'Artículo ocultado', suspender: 'Cuenta suspendida', bloquear: 'Cuenta bloqueada', archivar: 'Archivada sin medidas',
  levantar: 'Reclamación aceptada', mantener: 'Decisión mantenida' };
const TXT_MOV = { bienvenida: 'Bienvenida', fianza: 'Fianza retenida', liberacion: 'Fianza liberada', cobro: 'Cobro', pago: 'Pago', ajuste: 'Ajuste manual' };
const ACCION = { ocultar: 'Ocultar artículo', mostrar: 'Mostrar artículo', suspender: 'Suspender', bloquear: 'Bloquear', levantar_suspension: 'Levantar suspensión',
  resolver_denuncia: 'Resolver denuncia', ver_chat: 'Leer conversación denunciada', ajustar_creditos: 'Ajustar créditos',
  crear_invitaciones: 'Crear invitaciones', ajuste: 'Cambiar ajuste', borrado_inactividad: 'Cuenta borrada por inactividad',
  borrar_avisos: 'Borrar de la lista de espera para entrar' };

// Hoja inferior con un formulario (misma idea que en la app)
function hoja(html, alEnviar) {
  const capa = document.createElement('div');
  capa.style.cssText = 'position:fixed;inset:0;background:rgba(46,46,46,.35);z-index:60;display:flex;align-items:flex-end;justify-content:center';
  capa.innerHTML = `<form class="tarjeta" style="width:100%;max-width:520px;margin:0;border-radius:14px 14px 0 0;max-height:85vh;overflow:auto;padding-bottom:calc(1rem + env(safe-area-inset-bottom))">${html}
    <div class="botones"><button class="boton">Confirmar</button><button type="button" class="boton secundario" data-x>Cancelar</button></div></form>`;
  document.body.appendChild(capa);
  const f = $('form', capa);
  $('[data-x]', capa).onclick = () => capa.remove();
  f.onsubmit = async ev => {
    ev.preventDefault();
    const b = $('button', f); b.disabled = true;
    try { await alEnviar(f); capa.remove(); } catch (e) { fallo(e); b.disabled = false; }
  };
  return f;
}

/* ---------- entrada ---------- */
async function iniciar() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return pantallaEntrar();
  let esAdmin = false;
  try { esAdmin = await rpc('soy_admin'); } catch (e) { fallo(e); }
  if (!esAdmin) {
    await sb.auth.signOut();
    return pantallaEntrar('Esta cuenta no tiene acceso al panel de administración.');
  }
  // Verificación en dos pasos: obligatoria para el panel (el servidor también lo exige)
  const { data: nivel, error: eNivel } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (eNivel) { fallo(eNivel); return pantallaEntrar(); }
  if (nivel.currentLevel !== 'aal2') {
    const { data: fs, error: eF } = await sb.auth.mfa.listFactors();
    if (eF) { fallo(eF); return pantallaEntrar(); }
    const totp = (fs.totp || []).find(f => f.status === 'verified');
    return totp ? pantallaCodigo(totp.id) : pantallaAlta2Pasos(fs.all || []);
  }
  $('#cabecera').hidden = false; $('#pestanas').hidden = false;
  contarDenuncias();
  contarMensajes().catch(() => {}); // falla si falta supabase/v0.12
  limpiarFotos();
  enrutar();
}

// Pide el código de 6 cifras de la app de autenticación
function pantallaCodigo(factorId) {
  vista.innerHTML = `<div class="entrar">
    <div class="logo">Trukeka</div>
    <p class="tenue">Verificación en dos pasos</p>
    <form id="f-codigo">
      <label>Código de tu app de autenticación</label>
      <input type="text" name="codigo" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required autofocus>
      <p class="error" hidden></p>
      <div class="botones"><button class="boton ancho">Verificar</button></div>
      <p class="ayuda"><a href="#" id="otra">Entrar con otra cuenta</a></p>
    </form></div>`;
  const f = $('#f-codigo');
  $('#otra').onclick = async ev => { ev.preventDefault(); await sb.auth.signOut(); pantallaEntrar(); };
  f.onsubmit = async ev => {
    ev.preventDefault();
    const btn = $('button', f), err = $('.error', f);
    btn.disabled = true; err.hidden = true;
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code: f.codigo.value.trim() });
    btn.disabled = false;
    if (error) { err.textContent = /invalid|expired/i.test(error.message) ? 'Código incorrecto o caducado. Prueba con el siguiente.' : error.message; err.hidden = false; f.codigo.value = ''; return; }
    iniciar();
  };
}

// El SVG del QR llega sin codificar (un «#» lo rompería): se codifica entero
function qrSeguro(q) {
  const m = /^data:image\/svg\+xml;utf-8,(.*)$/s.exec(q || '');
  return m ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(m[1]) : q;
}

// Primera vez: dar de alta la app de autenticación con un código QR
async function pantallaAlta2Pasos(todos) {
  // quita intentos anteriores sin terminar
  for (const f of todos.filter(f => f.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: f.id }).catch(() => {});
  const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Trukeka admin ' + new Date().toISOString().slice(0, 10) });
  if (error) { fallo(error); return pantallaEntrar('No se ha podido activar la verificación en dos pasos: ' + error.message); }
  vista.innerHTML = `<div class="entrar">
    <div class="logo">Trukeka</div>
    <p class="tenue">Activa la verificación en dos pasos</p>
    <div class="tarjeta">
      <p>El panel pide, además de la contraseña, un código que cambia cada 30 segundos. Así nadie puede entrar aunque averigüe tu contraseña.</p>
      <ol class="ayuda" style="padding-left:1.2rem">
        <li>Instala una app de autenticación (Google Authenticator, Microsoft Authenticator o similar).</li>
        <li>Escanea este código con ella. Si estás en el mismo móvil, copia la clave de abajo y pégala en la app.</li>
        <li>Escribe el código de 6 cifras que te muestre.</li>
      </ol>
      <p style="text-align:center"><img src="${esc(qrSeguro(data.totp.qr_code))}" alt="Código QR" width="200" height="200" style="background:#fff;padding:8px;border-radius:8px"></p>
      <p class="ayuda">Clave: <span class="codigo" style="word-break:break-all">${esc(data.totp.secret)}</span> <button type="button" class="boton discreto peque" id="b-copiar">Copiar</button></p>
    </div>
    <form id="f-alta2">
      <label>Código de 6 cifras</label>
      <input type="text" name="codigo" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required>
      <p class="error" hidden></p>
      <div class="botones"><button class="boton ancho">Activar y entrar</button></div>
    </form></div>`;
  $('#b-copiar').onclick = async () => { try { await navigator.clipboard.writeText(data.totp.secret); aviso('Clave copiada'); } catch (e) { /* sin permiso */ } };
  const f = $('#f-alta2');
  f.onsubmit = async ev => {
    ev.preventDefault();
    const btn = $('button', f), err = $('.error', f);
    btn.disabled = true; err.hidden = true;
    const { error: e } = await sb.auth.mfa.challengeAndVerify({ factorId: data.id, code: f.codigo.value.trim() });
    btn.disabled = false;
    if (e) { err.textContent = 'Código incorrecto. Espera al siguiente y vuelve a probar.'; err.hidden = false; f.codigo.value = ''; return; }
    aviso('Verificación en dos pasos activada');
    iniciar();
  };
}

// Borra del almacén las fotos de cuentas eliminadas por inactividad (Supabase no deja hacerlo desde SQL)
async function limpiarFotos() {
  try {
    const carpetas = await rpc('admin_fotos_pendientes');
    for (const c of carpetas || []) {
      const { data: fotos, error } = await sb.storage.from('fotos').list(c, { limit: 1000 });
      if (error) continue;
      if (fotos && fotos.length) {
        const { error: e2 } = await sb.storage.from('fotos').remove(fotos.map(f => `${c}/${f.name}`));
        if (e2) continue;
      }
      await rpc('admin_fotos_borradas', { p_carpeta: c });
    }
  } catch (e) { console.warn(e); }
}

function pantallaEntrar(error = '') {
  $('#cabecera').hidden = true; $('#pestanas').hidden = true;
  vista.innerHTML = `<div class="entrar">
    <div class="logo">Trukeka</div>
    <p class="tenue">Panel de administración</p>
    <form id="f-entrar">
      <label>Email</label><input type="email" name="email" autocomplete="username" required>
      <label>Contraseña</label>${campoClave('autocomplete="current-password"')}
      <p class="error" ${error ? '' : 'hidden'}>${esc(error)}</p>
      <div class="botones"><button class="boton ancho">Entrar</button></div>
      <p class="ayuda">Esta sesión es independiente de la app: salir de aquí no te saca de la app, y al revés.</p>
    </form></div>`;
  const f = $('#f-entrar');
  f.onsubmit = async ev => {
    ev.preventDefault();
    const btn = $('.boton', f), err = $('.error', f);
    btn.disabled = true; err.hidden = true;
    const { error: e } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.clave.value });
    btn.disabled = false;
    if (e) { err.textContent = /Invalid login/i.test(e.message) ? 'Email o contraseña incorrectos' : e.message; err.hidden = false; return; }
    iniciar();
  };
}
$('#b-salir').onclick = async () => { await sb.auth.signOut(); location.hash = ''; pantallaEntrar(); };

async function contarDenuncias() {
  try {
    const r = await rpc('admin_resumen');
    const el = $('#n-denuncias');
    el.hidden = !r.denuncias_pendientes; el.textContent = r.denuncias_pendientes;
    return r;
  } catch (e) { return null; }
}

/* ---------- enrutado ---------- */
const PANTALLAS = {
  resumen: pantallaResumen, denuncias: pantallaDenuncias, mensajes: pantallaMensajes, usuarios: pantallaUsuarios, articulos: pantallaArticulos,
  prestamos: pantallaPrestamos, invitaciones: pantallaInvitaciones, creditos: pantallaCreditos, registro: pantallaRegistro,
};
function enrutar() {
  const r = location.hash.replace(/^#\/?/, '') || 'resumen';
  $$('#pestanas a').forEach(a => a.classList.toggle('activa', a.getAttribute('href') === '#' + r));
  const activa = $('#pestanas a.activa'); if (activa) activa.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  vista.innerHTML = '<p class="vacio">Cargando…</p>';
  (PANTALLAS[r] || pantallaResumen)().catch(e => { fallo(e); vista.innerHTML = `<p class="vacio">${esc(e.message || 'Error')}</p>`; });
}
window.addEventListener('hashchange', () => { if (!$('#pestanas').hidden) enrutar(); });

/* ---------- resumen ---------- */
function cifra(n, texto, alerta) {
  return `<div class="tarjeta ${alerta && n ? 'alerta' : ''}"><div class="cifra">${n ?? 0}</div><small>${texto}</small></div>`;
}
async function pantallaResumen() {
  const r = await contarDenuncias();
  if (!r) throw new Error('No se ha podido cargar el resumen');
  const ae = r.articulos_estado || {}, oe = r.ops_estado || {}, ot = r.ops_tipo || {}, ac = r.articulos_categoria || {};
  const completados = oe.cerrada || 0;
  const maxPrest = Math.max(1, ...(r.mas_prestados || []).map(a => a.veces_prestado));
  vista.innerHTML = `
    <h1>Resumen</h1>
    ${r.denuncias_pendientes ? `<a class="tarjeta fila" href="#denuncias" style="color:inherit"><span class="crece"><b>${r.denuncias_pendientes} denuncia${r.denuncias_pendientes === 1 ? '' : 's'} pendiente${r.denuncias_pendientes === 1 ? '' : 's'}</b></span><small>Revisar ›</small></a>` : ''}
    <h2>Usuarios</h2>
    <div class="cifras">
      ${cifra(r.usuarios, 'usuarios')}
      ${cifra(r.usuarios_7d, 'altas en 7 días')}
      ${cifra(r.usuarios_30d, 'altas en 30 días')}
      ${cifra(r.activos_30d, 'han entrado en 30 días')}
      ${cifra(r.pueblos, 'pueblos')}
      ${cifra(r.suspendidos, 'suspendidos o bloqueados', true)}
      ${cifra(r.avisados_inactividad, 'avisados por inactividad', true)}
    </div>
    <h2>Artículos</h2>
    <div class="cifras">
      ${cifra(r.articulos, 'publicados')}
      ${cifra(ac.puzzle, 'puzzles')}
      ${cifra(ac.libro, 'libros')}
      ${cifra(ae.disponible, 'disponibles')}
      ${cifra((ae.reservado || 0) + (ae.prestado || 0), 'reservados o prestados')}
      ${cifra(ae.pausado, 'pausados')}
      ${cifra(r.ocultos, 'ocultos por moderación', true)}
    </div>
    <h2>Préstamos e intercambios</h2>
    <div class="cifras">
      ${cifra(oe.pedida, 'peticiones pendientes')}
      ${cifra(oe.reservada, 'reservados (sin entregar)')}
      ${cifra(oe.en_curso, 'en curso')}
      ${cifra(r.retrasados, 'con la devolución vencida', true)}
      ${cifra(completados, 'completados')}
      ${cifra(r.completados_30d, 'completados en 30 días')}
      ${cifra(oe.no_devuelto, 'no devueltos', true)}
      ${cifra((oe.cancelada || 0) + (oe.rechazada || 0) + (oe.caducada || 0), 'cancelados, rechazados o caducados')}
    </div>
    <p class="ayuda">Entregados por tipo: ${esc(NOMBRE_OP.prestamo)} ${ot.prestamo || 0} · ${esc(NOMBRE_OP.cesion)} ${ot.cesion || 0} · ${esc(NOMBRE_OP.intercambio)} ${ot.intercambio || 0}</p>
    <h2>Comunidad</h2>
    <div class="cifras">
      ${cifra(r.mensajes_7d, 'mensajes en 7 días')}
      ${cifra(r.valoraciones_pos, 'valoraciones 👍')}
      ${cifra(r.valoraciones_neg, 'valoraciones 👎')}
      ${cifra(r.creditos_total - r.creditos_retenidos, 'créditos libres en total')}
      ${cifra(r.creditos_retenidos, 'créditos retenidos (fianzas)')}
      ${cifra(r.invitaciones_usadas, 'invitaciones usadas')}
      ${cifra(r.denuncias_total, 'denuncias en total')}
    </div>
    ${(r.mas_prestados || []).length ? `<h2>Más prestados</h2><ul class="lista barras">${r.mas_prestados.map(a => `
      <li><a class="crece" href="${APP}#/articulo/${a.id}" target="_blank" rel="noopener">${esc(a.titulo)}</a>
      <span class="barra" style="width:${Math.round(80 * a.veces_prestado / maxPrest)}px"></span><b>${a.veces_prestado}</b></li>`).join('')}</ul>` : ''}`;
}

/* ---------- denuncias ---------- */
let filtroDenuncias = 'pendiente';
async function pantallaDenuncias() {
  const lista = await rpc('admin_denuncias');
  const pend = lista.filter(d => d.estado === 'pendiente').length;
  const ver = lista.filter(d => filtroDenuncias === 'todas' || d.estado === filtroDenuncias);
  vista.innerHTML = `
    <h1>Denuncias</h1>
    <div class="segmentos">
      <label><input type="radio" name="fd" value="pendiente" ${filtroDenuncias === 'pendiente' ? 'checked' : ''}><span>Pendientes (${pend})</span></label>
      <label><input type="radio" name="fd" value="resuelta" ${filtroDenuncias === 'resuelta' ? 'checked' : ''}><span>Resueltas</span></label>
      <label><input type="radio" name="fd" value="todas" ${filtroDenuncias === 'todas' ? 'checked' : ''}><span>Todas</span></label>
    </div>
    <p class="ayuda">Al resolver, el denunciante y el afectado reciben un aviso en la app con tu motivo. Todo queda en el Registro.</p>
    ${ver.length ? ver.map(fichaDenuncia).join('') : '<p class="vacio">No hay denuncias aquí.</p>'}`;
  $$('[name=fd]').forEach(r => r.onchange = () => { filtroDenuncias = r.value; pantallaDenuncias().catch(fallo); });
  $$('[data-chat]').forEach(b => b.onclick = () => verChat(Number(b.dataset.chat), b));
  $$('[data-resolver]').forEach(b => b.onclick = () => resolver(lista.find(d => d.id === Number(b.dataset.resolver))));
}
function fichaDenuncia(d) {
  let objeto = '';
  if (d.tipo === 'articulo') objeto = d.articulo ? `<a href="${APP}#/articulo/${d.articulo}" target="_blank" rel="noopener">${esc(d.articulo_titulo || d.resumen)}</a>${d.articulo_oculto ? ' <span class="etiqueta-roja">Oculto</span>' : ''}` : `${esc(d.resumen)} <small>(ya no existe)</small>`;
  else if (d.tipo === 'usuario') objeto = esc(d.denunciado_nombre || d.resumen);
  else if (d.tipo === 'reclamacion') objeto = esc(d.resumen) + (d.articulo ? ` · <a href="${APP}#/articulo/${d.articulo}" target="_blank" rel="noopener">ver artículo</a>` : '');
  else objeto = esc(d.resumen);
  return `<div class="tarjeta ficha">
    <div class="cab"><span class="chip">${TIPO_DEN[d.tipo]}</span><b>${objeto}</b>
      ${d.estado === 'pendiente' ? '<span class="etiqueta-ocre">Pendiente</span>' : `<small>${esc(DECISION[d.decision] || d.decision)} · ${fechaHora(d.resuelta_en)}</small>`}</div>
    <div class="meta">${fechaHora(d.creado)} · ${d.tipo === 'reclamacion' ? 'reclama' : 'denuncia'} <b>${esc(d.denunciante_nombre || 'cuenta borrada')}</b>
      ${d.tipo === 'reclamacion' ? '' : `· afectado <b>${esc(d.denunciado_nombre || 'cuenta borrada')}</b>`}${d.denunciado_suspendido && new Date(d.denunciado_suspendido) > new Date() ? ' <span class="etiqueta-roja">suspendido</span>' : ''}
      ${d.tipo !== 'reclamacion' && d.previas > 1 ? ` · <b>${d.previas}</b> denuncias contra esta persona` : ''}</div>
    <div class="motivo">${esc(d.motivo)}</div>
    ${d.explicacion ? `<p class="meta">Decisión: ${esc(d.explicacion)}</p>` : ''}
    <div class="chat-admin" id="chat-${d.id}" hidden></div>
    <div class="botones">
      ${d.tipo === 'chat' && d.conversacion ? `<button class="boton secundario peque" data-chat="${d.id}">Leer esta conversación</button>` : ''}
      ${d.estado === 'pendiente' ? `<button class="boton peque" data-resolver="${d.id}">Resolver</button>` : ''}
    </div></div>`;
}
async function verChat(id, boton) {
  const caja = $('#chat-' + id);
  if (!caja.hidden) { caja.hidden = true; return; }
  try {
    const msgs = await rpc('admin_ver_chat', { p_denuncia: id });
    caja.innerHTML = msgs.length ? msgs.map(m => `<p><small class="tenue">${fechaHora(m.creado)} · <b>${esc(m.autor)}</b></small><br>${esc(m.texto)}</p>`).join('') : '<p class="tenue">Sin mensajes.</p>';
    caja.hidden = false; boton.textContent = 'Ocultar conversación';
  } catch (e) { fallo(e); }
}
function resolver(d) {
  const opciones = d.tipo === 'reclamacion' ? [
    ['levantar', d.articulo ? 'Aceptar: volver a mostrar el artículo' : 'Aceptar: levantar la suspensión'],
    ['mantener', 'Rechazar: mantener la decisión'],
  ] : [
    d.tipo === 'articulo' && d.articulo ? ['ocultar', 'Ocultar el artículo'] : null,
    d.denunciado ? ['suspender', 'Suspender la cuenta unos días'] : null,
    d.denunciado ? ['bloquear', 'Bloquear la cuenta (sin fecha)'] : null,
    ['archivar', 'Archivar sin hacer nada'],
  ].filter(Boolean);
  const f = hoja(`<h2 style="margin-top:0">Resolver denuncia</h2>
    <p class="ayuda">${esc(TIPO_DEN[d.tipo])}: ${esc(d.resumen)}.${d.tipo === 'reclamacion' ? '' : ` Afectado: ${esc(d.denunciado_nombre || '—')}.`}</p>
    <div class="segmentos" style="flex-direction:column">${opciones.map(([v, t], i) => `<label><input type="radio" name="decision" value="${v}" ${i === 0 ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
    <div id="dias-caja"><label>Días de suspensión</label><input type="number" name="dias" min="1" max="365" value="7"></div>
    <label>Motivo de la decisión (${d.tipo === 'reclamacion' ? 'lo recibe quien reclama' : 'lo reciben los dos'})</label>
    <textarea name="explicacion" maxlength="500" required minlength="3" placeholder="Ej.: la foto no corresponde al artículo; incumple el punto 4 de las normas."></textarea>`,
  async f => {
    await rpc('admin_resolver', { p_denuncia: d.id, p_decision: f.decision.value, p_explicacion: f.explicacion.value.trim(), p_dias: Number(f.dias.value) || 7 });
    aviso('Denuncia resuelta y avisos enviados'); pantallaDenuncias().catch(fallo); contarDenuncias();
  });
  const ponerDias = () => { $('#dias-caja', f).hidden = f.decision.value !== 'suspender'; };
  $$('[name=decision]', f).forEach(r => r.onchange = ponerDias); ponerDias();
}

/* ---------- mensajes de contacto ---------- */
const MOTIVO_CONTACTO = { duda: 'Duda', fallo: 'Algo no funciona', sugerencia: 'Sugerencia', otro: 'Otro asunto' };
const ESTADO_CONSULTA = { pendiente: 'Pendientes', respondida: 'Respondidas', cerrada: 'Cerradas' };
let filtroMensajes = 'pendiente';
const estadoConsulta = m => m.atendido_en ? 'cerrada' : m.respondida ? 'respondida' : 'pendiente';
async function contarMensajes() {
  const lista = await rpc('admin_contactos');
  const n = lista.filter(m => estadoConsulta(m) === 'pendiente').length, el = $('#n-mensajes');
  el.hidden = !n; el.textContent = n;
  return lista;
}
function conversacion(m) {
  return [m, ...m.mensajes].map(x => `<div class="motivo ${x.de_admin ? 'mia' : ''}"><small class="tenue">${x.de_admin ? 'Trukeka' : esc(m.nombre)} · ${fechaHora(x.creado)}</small>
${esc(x.texto)}</div>`).join('');
}
function responderMensaje(m) {
  hoja(`<h2 style="margin-top:0">Responder a ${esc(m.nombre)}</h2>
    ${conversacion(m)}
    <label for="respuesta">Tu respuesta</label>
    <textarea id="respuesta" name="respuesta" rows="5" minlength="3" maxlength="2000" required></textarea>
    <p class="ayuda">La verá en la app, en Contacto, y le llegará un aviso.</p>`,
  async f => {
    await rpc('admin_contacto_responder', { p_id: m.id, p_respuesta: f.respuesta.value.trim() });
    aviso('Respuesta enviada'); pantallaMensajes().catch(fallo);
  });
}
// Antes de cerrar se mira si ha escrito algo nuevo desde que se abrió esta pantalla
async function cerrarConsulta(m) {
  const cerrar = !m.atendido_en;
  if (cerrar) {
    const ahora = (await rpc('admin_contactos')).find(x => x.id === m.id);
    if (ahora && ahora.ultimo !== m.ultimo) { aviso('No se ha cerrado: hay un mensaje nuevo', 4500); return pantallaMensajes(); }
  }
  await rpc('admin_contacto_atendido', { p_id: m.id, p_atendido: cerrar });
  await pantallaMensajes();
}
async function pantallaMensajes() {
  const lista = await contarMensajes();
  const ver = lista.filter(m => estadoConsulta(m) === filtroMensajes);
  vista.innerHTML = `
    <h1>Mensajes</h1>
    <div class="segmentos">${Object.entries(ESTADO_CONSULTA).map(([v, t]) => `
      <label><input type="radio" name="fm" value="${v}" ${v === filtroMensajes ? 'checked' : ''}><span>${t}</span></label>`).join('')}
    </div>
    <p class="ayuda">Cierra la consulta cuando esté resuelta. Si la persona vuelve a escribir en ella, se reabre sola. Se borran un año después del último mensaje.</p>
    ${ver.length ? ver.map(m => `<div class="tarjeta ficha">
      <div class="cab"><span class="chip">${MOTIVO_CONTACTO[m.motivo]}</span><b>${esc(m.nombre)}</b></div>
      <div class="meta">${m.version ? `App ${esc(m.version)}` : ''}${m.atendido_en ? ` · cerrada ${fechaHora(m.atendido_en)}` : ''}</div>
      ${conversacion(m)}
      <div class="botones">
        <button class="boton peque" data-responder="${m.id}">Responder</button>
        <button class="boton secundario peque" data-cerrar="${m.id}">${m.atendido_en ? 'Reabrir' : 'Cerrar'}</button>
      </div></div>`).join('') : '<p class="vacio">No hay consultas aquí.</p>'}`;
  const consulta = id => lista.find(m => m.id === Number(id));
  $$('[name=fm]').forEach(r => r.onchange = () => { filtroMensajes = r.value; pantallaMensajes().catch(fallo); });
  $$('[data-responder]').forEach(b => b.onclick = () => responderMensaje(consulta(b.dataset.responder)));
  $$('[data-cerrar]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { await cerrarConsulta(consulta(b.dataset.cerrar)); } catch (e) { fallo(e); b.disabled = false; }
  });
}

/* ---------- usuarios ---------- */
let cacheUsuarios = [], buscarUsuarios = '', filtroUsuarios = '';
async function pantallaUsuarios() {
  const inactivos = await rpc('admin_inactivos');
  cacheUsuarios = await rpc('admin_usuarios');
  const correos = inactivos.map(u => u.email).filter(Boolean).join(',');
  const cuerpo = `Hola:\n\nLlevas 2 años sin usar Trukeka. Si no entras en los próximos 30 días, borraremos tu cuenta y todos tus datos, como dice la política de privacidad.\n\nSi quieres conservarla, basta con abrir la app: ${APP}\n\nUn saludo.`;
  vista.innerHTML = `
    <h1>Usuarios (${cacheUsuarios.length})</h1>
    ${inactivos.length ? `<div class="tarjeta"><b>Se borrarán por inactividad (${inactivos.length})</b>
      <p class="ayuda">Llevan 2 años sin entrar. Ya tienen un aviso en la app; escríbeles también por email. Si entran, se cancela el borrado.</p>
      <ul class="lista">${inactivos.map(u => `<li>${esc(u.nombre)} <small class="tenue">${esc(u.email || '')} · se borra el ${fecha(u.se_borra)}${u.bloqueado_por_prestamo ? ' · <b>tiene un préstamo en marcha: no se borrará hasta que termine</b>' : ''}</small></li>`).join('')}</ul>
      ${correos ? `<div class="botones"><a class="boton secundario peque" href="mailto:${esc(CONTACTO)}?bcc=${encodeURIComponent(correos)}&subject=${encodeURIComponent('Tu cuenta de Trukeka')}&body=${encodeURIComponent(cuerpo)}">Escribirles (en copia oculta)</a></div>` : ''}</div>` : ''}
    <div class="buscar">
      <input type="search" id="bu" placeholder="Buscar nombre, email o pueblo" value="${esc(buscarUsuarios)}">
      <select id="fu"><option value="">Todos</option><option value="susp">Suspendidos o bloqueados</option><option value="den">Con denuncias</option><option value="neg">Con valoraciones 👎</option></select>
    </div>
    <div id="lista-usuarios"></div>`;
  $('#fu').value = filtroUsuarios;
  $('#bu').oninput = e => { buscarUsuarios = e.target.value; pintarUsuarios(); };
  $('#fu').onchange = e => { filtroUsuarios = e.target.value; pintarUsuarios(); };
  pintarUsuarios();
}
function pintarUsuarios() {
  const t = normal(buscarUsuarios);
  const ver = cacheUsuarios.filter(u =>
    (!t || normal(`${u.nombre} ${u.email} ${u.pueblo}`).includes(t)) &&
    (filtroUsuarios !== 'susp' || suspendido(u)) && (filtroUsuarios !== 'den' || u.denuncias > 0) && (filtroUsuarios !== 'neg' || u.negativos > 0));
  $('#lista-usuarios').innerHTML = ver.length ? ver.map(u => `<div class="tarjeta ficha">
    <div class="cab"><b>${esc(u.nombre)}</b>${u.es_admin ? '<span class="chip">admin</span>' : ''} ${estadoCuenta(u)}</div>
    <div class="meta">${esc(u.email || '')} · ${esc(u.pueblo || 'sin pueblo')}</div>
    <div class="meta">Alta ${fecha(u.creado)} · último acceso ${fecha(u.ultimo_acceso)}${u.invitado_por ? ` · invitado por ${esc(u.invitado_por)}` : ''}</div>
    <div class="meta">${u.creditos - u.retenidos} créditos libres${u.retenidos ? ` + ${u.retenidos} retenidos` : ''} · ${u.positivos} 👍 ${u.negativos} 👎 · ${u.articulos} artículos · ${u.operaciones} préstamos${u.denuncias ? ` · <b>${u.denuncias} denuncias</b>` : ''}</div>
    ${suspendido(u) && u.motivo_suspension ? `<div class="motivo">${esc(u.motivo_suspension)}</div>` : ''}
    <div class="botones">
      <a class="boton discreto peque" href="${APP}#/perfil/${u.id}" target="_blank" rel="noopener">Ver perfil</a>
      <button class="boton secundario peque" data-cred="${u.id}">Créditos</button>
      ${u.es_admin ? '' : suspendido(u) ? `<button class="boton secundario peque" data-levantar="${u.id}">Levantar suspensión</button>`
        : `<button class="boton peligro peque" data-susp="${u.id}">Suspender o bloquear</button>`}
    </div></div>`).join('') : '<p class="vacio">Nadie coincide.</p>';
  const porId = id => cacheUsuarios.find(u => u.id === id);
  $$('[data-susp]').forEach(b => b.onclick = () => dialogoSuspender(porId(b.dataset.susp)));
  $$('[data-levantar]').forEach(b => b.onclick = () => {
    const u = porId(b.dataset.levantar);
    hoja(`<h2 style="margin-top:0">Levantar la suspensión de ${esc(u.nombre)}</h2>
      <label>Motivo (queda en el registro)</label><input type="text" name="motivo" maxlength="300" required>`,
    async f => { await rpc('admin_suspender', { p_usuario: u.id, p_dias: 0, p_motivo: f.motivo.value.trim() }); aviso('Cuenta reactivada'); pantallaUsuarios().catch(fallo); });
  });
  $$('[data-cred]').forEach(b => b.onclick = () => dialogoCreditos(porId(b.dataset.cred), pantallaUsuarios));
}
function dialogoSuspender(u) {
  const f = hoja(`<h2 style="margin-top:0">Suspender a ${esc(u.nombre)}</h2>
    <p class="ayuda">Podrá entrar y leer, pero no publicar, pedir, valorar ni escribir; solo reclamar. Sus artículos salen del catálogo y sus peticiones pendientes se anulan. Si viene de una denuncia, mejor resuélvela desde Denuncias.</p>
    <div class="segmentos"><label><input type="radio" name="modo" value="dias" checked><span>Unos días</span></label><label><input type="radio" name="modo" value="siempre"><span>Bloquear sin fecha</span></label></div>
    <div id="dias-caja"><label>Días</label><input type="number" name="dias" min="1" max="365" value="7"></div>
    <label>Motivo</label><textarea name="motivo" maxlength="500" required minlength="3"></textarea>
    <p class="ayuda">Verá el motivo en la app y podrá reclamar desde su Perfil.</p>`,
  async f => {
    await rpc('admin_suspender', { p_usuario: u.id, p_dias: f.modo.value === 'siempre' ? null : (Number(f.dias.value) || 7), p_motivo: f.motivo.value.trim() });
    aviso('Cuenta suspendida'); pantallaUsuarios().catch(fallo);
  });
  $$('[name=modo]', f).forEach(r => r.onchange = () => { $('#dias-caja', f).hidden = f.modo.value !== 'dias'; });
}
function dialogoCreditos(u, despues) {
  hoja(`<h2 style="margin-top:0">Ajustar créditos de ${esc(u.nombre)}</h2>
    <p class="ayuda">Ahora: ${u.creditos - u.retenidos} libres y ${u.retenidos} retenidos. Usa un número negativo para quitar.</p>
    <label>Cantidad</label><input type="number" name="cantidad" min="-50" max="50" step="1" required>
    <label>Motivo (lo verá en sus avisos)</label><input type="text" name="motivo" maxlength="200" required minlength="3">`,
  async f => {
    await rpc('admin_ajustar_creditos', { p_usuario: u.id, p_cantidad: Number(f.cantidad.value), p_motivo: f.motivo.value.trim() });
    aviso('Créditos ajustados'); despues().catch(fallo);
  });
}

/* ---------- artículos ---------- */
let cacheArticulos = [], buscarArticulos = '', filtroArticulos = '';
async function pantallaArticulos() {
  cacheArticulos = await rpc('admin_articulos');
  vista.innerHTML = `
    <h1>Artículos (${cacheArticulos.length})</h1>
    <div class="buscar">
      <input type="search" id="ba" placeholder="Buscar título, dueño o pueblo" value="${esc(buscarArticulos)}">
      <select id="fa"><option value="">Todos</option><option value="puzzle">Puzzles</option><option value="libro">Libros</option>
        <option value="oculto">Ocultos por moderación</option><option value="den">Con denuncias</option>
        ${Object.entries(NOMBRE_ESTADO).map(([k, v]) => `<option value="e:${k}">${v}</option>`).join('')}</select>
    </div>
    <div id="lista-articulos"></div>`;
  $('#fa').value = filtroArticulos;
  $('#ba').oninput = e => { buscarArticulos = e.target.value; pintarArticulos(); };
  $('#fa').onchange = e => { filtroArticulos = e.target.value; pintarArticulos(); };
  pintarArticulos();
}
function pintarArticulos() {
  const t = normal(buscarArticulos), fa = filtroArticulos;
  const ver = cacheArticulos.filter(a => (!t || normal(`${a.titulo} ${a.dueno_nombre} ${a.pueblo}`).includes(t)) &&
    (!fa || a.categoria === fa || (fa === 'oculto' && a.oculto) || (fa === 'den' && a.denuncias > 0) || fa === 'e:' + a.estado));
  $('#lista-articulos').innerHTML = ver.length ? ver.map(a => `<div class="tarjeta ficha">
    ${a.foto ? `<img class="mini" src="${esc(a.foto)}" alt="" loading="lazy">` : ''}
    <div class="cab"><b>${esc(a.titulo)}</b> <span class="estado ${esc(a.estado)}">${esc(NOMBRE_ESTADO[a.estado] || a.estado)}</span>${a.oculto ? ' <span class="etiqueta-roja">Oculto</span>' : ''}</div>
    <div class="meta">${a.categoria === 'puzzle' ? 'Puzzle' : 'Libro'} · de <b>${esc(a.dueno_nombre)}</b> (${esc(a.pueblo || 'sin pueblo')}) · ${fecha(a.creado)}</div>
    <div class="meta">${(a.operaciones || []).map(o => NOMBRE_OP[o]).join(', ')} · prestado ${a.veces_prestado} ${a.veces_prestado === 1 ? 'vez' : 'veces'}${a.veces_cambiado ? ` · ${a.veces_cambiado} cambios de dueño` : ''}${a.denuncias ? ` · <b>${a.denuncias} denuncias</b>` : ''}</div>
    ${a.oculto && a.motivo_oculto ? `<div class="motivo">${esc(a.motivo_oculto)}</div>` : ''}
    <div class="botones">
      <a class="boton discreto peque" href="${APP}#/articulo/${a.id}" target="_blank" rel="noopener">Ver en la app</a>
      ${a.oculto ? `<button class="boton secundario peque" data-mostrar="${a.id}">Volver a mostrar</button>` : `<button class="boton peligro peque" data-ocultar="${a.id}">Ocultar</button>`}
    </div></div>`).join('') : '<p class="vacio">Nada coincide.</p>';
  const porId = id => cacheArticulos.find(a => a.id === id);
  $$('[data-ocultar]').forEach(b => b.onclick = () => {
    const a = porId(b.dataset.ocultar);
    hoja(`<h2 style="margin-top:0">Ocultar «${esc(a.titulo)}»</h2>
      <p class="ayuda">Desaparece del catálogo y se anulan sus peticiones pendientes. El dueño lo sigue viendo, con tu motivo, y recibe un aviso.</p>
      <label>Motivo</label><textarea name="motivo" maxlength="500" required minlength="3"></textarea>`,
    async f => { await rpc('admin_ocultar', { p_articulo: a.id, p_ocultar: true, p_motivo: f.motivo.value.trim() }); aviso('Artículo ocultado'); pantallaArticulos().catch(fallo); });
  });
  $$('[data-mostrar]').forEach(b => b.onclick = () => {
    const a = porId(b.dataset.mostrar);
    hoja(`<h2 style="margin-top:0">Volver a mostrar «${esc(a.titulo)}»</h2>
      <label>Motivo (queda en el registro)</label><input type="text" name="motivo" maxlength="300" required>`,
    async f => { await rpc('admin_ocultar', { p_articulo: a.id, p_ocultar: false, p_motivo: f.motivo.value.trim() }); aviso('Artículo visible otra vez'); pantallaArticulos().catch(fallo); });
  });
}

/* ---------- préstamos ---------- */
let filtroPrestamos = 'activos';
async function pantallaPrestamos() {
  const ops = await rpc('admin_operaciones');
  const hoy = new Date().toISOString().slice(0, 10);
  const grupos = {
    activos: o => ['pedida', 'reservada', 'en_curso'].includes(o.estado),
    retrasados: o => o.estado === 'en_curso' && o.vence && o.vence < hoy,
    cerrada: o => o.estado === 'cerrada',
    problemas: o => o.estado === 'no_devuelto',
    todos: () => true,
  };
  const ver = ops.filter(grupos[filtroPrestamos]);
  vista.innerHTML = `
    <h1>Préstamos e intercambios</h1>
    <div class="buscar"><select id="fp">
      <option value="activos">En marcha (pedidos, reservados, en curso)</option>
      <option value="retrasados">Con la devolución vencida</option>
      <option value="cerrada">Completados</option>
      <option value="problemas">No devueltos</option>
      <option value="todos">Todos (300 últimos)</option></select></div>
    ${ver.length ? ver.map(o => `<div class="tarjeta ficha">
      <div class="cab"><b>${esc(o.titulo)}</b> <span class="chip">${NOMBRE_OP[o.tipo]}</span> <small>${ESTADO_OP[o.estado] || o.estado}</small>
        ${o.estado === 'en_curso' && o.vence && o.vence < hoy ? '<span class="etiqueta-roja">Vencido</span>' : ''}</div>
      <div class="meta"><b>${esc(o.dueno)}</b> → <b>${esc(o.receptor)}</b>${o.importe ? ` · ${o.importe} crédito${o.importe === 1 ? '' : 's'}` : ''}</div>
      <div class="meta">Pedido ${fecha(o.pedida_en)}${o.entregada_en ? ` · entregado ${fecha(o.entregada_en)}` : ''}${o.vence ? ` · vence ${fecha(o.vence)}` : ''}${o.devuelta_en ? ` · devuelto ${fecha(o.devuelta_en)}` : ''}</div>
    </div>`).join('') : '<p class="vacio">Nada en este grupo.</p>'}`;
  $('#fp').value = filtroPrestamos;
  $('#fp').onchange = e => { filtroPrestamos = e.target.value; pantallaPrestamos().catch(fallo); };
}

/* ---------- invitaciones ---------- */
const TANDA = 390; // Gmail deja unos 500 destinatarios al día y los códigos de confirmación gastan hasta 100
const TEXTO_AVISO = `Hola:

Pediste que te avisáramos cuando se abriera Trukeka, la app para prestarnos puzzles y libros entre vecinos. Ya puedes crear tu cuenta sin invitación:
${APP}

Este es el único correo de la lista de espera: después de enviarlo borramos tu email de ella. Si tienes alguna duda sobre tus datos, escribe a ${CONTACTO}.

Trukeka
Privacidad: ${APP}legal/privacidad.html`;

async function pantallaInvitaciones() {
  const [invs, r, lista, cupo] = await Promise.all([rpc('admin_invitaciones'), rpc('admin_resumen'), rpc('admin_lista_avisos'),
    rpc('admin_cupo').catch(() => null)]); // null = falta supabase/v0.11
  const lleno = cupo && r.invitacion_obligatoria && cupo.ocupadas >= cupo.max;
  const tanda = lista.slice(0, TANDA).map(l => l.email);
  const libres = invs.filter(i => !i.usado_por && !i.usado_en);  // incluye caducados (se borran a los 30 días)
  vista.innerHTML = `
    <h1>Invitaciones</h1>
    <label class="casilla"><input type="checkbox" id="obligatoria" ${r.invitacion_obligatoria ? 'checked' : ''}>
      <span><b>Hace falta código para crear cuenta</b><br><small>Quítalo cuando abráis Trukeka a todo el pueblo.${cupo ? ' Sin código tampoco hay límite de personas.' : ''}</small></span></label>
    ${cupo ? `<h2>Personas en la prueba: ${cupo.ocupadas} de ${cupo.max}</h2>
    <p class="ayuda">${lleno ? '<b>Completa: los códigos están desactivados.</b> Sube el límite para que vuelvan a funcionar.' : 'Al llegar al límite se desactivan los códigos y todos reciben el aviso «Ya somos…».'}${cupo.fuera.length ? ` No cuentan: ${cupo.fuera.map(esc).join(', ')}.` : ''}</p>
    <div class="buscar"><input type="number" id="n-cupo" min="1" value="${cupo.max}" aria-label="Límite de personas"><button class="boton secundario" id="b-cupo">Cambiar</button></div>` : ''}
    <div class="buscar" style="margin-top:1rem">
      <input type="number" id="n-inv" min="1" max="20" value="5"><button class="boton secundario" id="b-crear" ${lleno ? 'disabled' : ''}>Crear códigos</button>
    </div>
    <h2>Sin usar</h2>
    <p class="ayuda">Los códigos que crean los usuarios duran 24 horas. Los que crea la administración no caducan.</p>
    ${libres.length ? `<ul class="lista">${libres.map(i => { const cad = i.caduca && new Date(i.caduca) <= new Date(); return `<li class="fila"><span class="crece"><span class="codigo">${esc(i.codigo)}</span><br><small class="tenue">de ${esc(i.creado_por || '—')} · ${fecha(i.creado)}${i.caduca ? (cad ? ' · caducado' : ` · vale hasta ${fechaHora(i.caduca)}`) : ' · no caduca'}</small></span>
      ${cad || lleno ? '' : `<button class="boton discreto peque" data-comp="${esc(i.codigo)}">Compartir</button>`}</li>`; }).join('')}</ul>` : '<p class="tenue">No hay códigos libres.</p>'}
    <h2>Usadas (${invs.length - libres.length})</h2>
    <ul class="lista">${invs.filter(i => i.usado_por || i.usado_en).map(i => `<li><b>${esc(i.usado_por || 'Una cuenta borrada')}</b> entró con <span class="codigo">${esc(i.codigo)}</span>
      <br><small class="tenue">código de ${esc(i.creado_por || '—')} · ${fecha(i.usado_en)}</small></li>`).join('')}</ul>
    <h2>Lista de espera para entrar (${lista.length})</h2>
    <p class="ayuda">Personas sin código que han confirmado su email y han pedido un único aviso cuando se abra el registro. No uses estos emails para nada más.</p>
    ${lista.length ? `<ol class="ayuda">
      <li>Quita arriba la casilla del código, para que ya puedan entrar.</li>
      <li>En Gmail, pega los emails en <b>CCO</b> (nunca en Para ni en CC, para que no se vean entre ellos) y pega el texto.</li>
      <li>Cuando lo hayas enviado, bórralos de la lista.${lista.length > TANDA ? ` Van en tandas de ${TANDA} por el límite diario de Gmail; deja un día entre una y otra.` : ''}</li></ol>
    <div class="botones">
      <button class="boton secundario" id="b-emails">Copiar ${tanda.length} email${tanda.length === 1 ? '' : 's'}</button>
      <button class="boton secundario" id="b-texto">Copiar texto</button>
      <button class="boton peligro" id="b-avisados">Ya avisados: borrar ${tanda.length}</button>
    </div>
    <ul class="lista">${lista.map(l => `<li class="fila"><span class="crece">${esc(l.email)}<br><small class="tenue">${fechaHora(l.creado)} · ${esc(l.consentimiento)}</small></span>
      <button class="boton discreto peque" data-quitar="${esc(l.email)}">Quitar</button></li>`).join('')}</ul>` : '<p class="tenue">No hay nadie apuntado.</p>'}`;
  if (lista.length) {
    const copiar = async (texto, dicho) => { try { await navigator.clipboard.writeText(texto); aviso(dicho); } catch (e) { fallo(e); } };
    const borrar = async (emails, pregunta) => {
      if (!confirm(pregunta)) return;
      try { await rpc('admin_borrar_avisos', { p_emails: emails }); aviso('Borrado de la lista'); pantallaInvitaciones().catch(fallo); } catch (e) { fallo(e); }
    };
    $('#b-emails').onclick = () => copiar(tanda.join(', '), 'Emails copiados: pégalos en CCO');
    $('#b-texto').onclick = () => copiar(TEXTO_AVISO, 'Texto copiado');
    $('#b-avisados').onclick = () => borrar(tanda, `¿Ya has enviado el aviso? Se borrarán ${tanda.length} emails de la lista.`);
    $$('[data-quitar]').forEach(b => b.onclick = () => borrar([b.dataset.quitar], `¿Quitar ${b.dataset.quitar} de la lista?`));
  }
  $('#obligatoria').onchange = async e => {
    try { await rpc('admin_invitacion_obligatoria', { p_si: e.target.checked }); aviso(e.target.checked ? 'Ahora hace falta código' : 'Registro libre activado'); pantallaInvitaciones().catch(fallo); }
    catch (err) { fallo(err); e.target.checked = !e.target.checked; }
  };
  if (cupo) $('#b-cupo').onclick = async () => {
    const max = Number($('#n-cupo').value);
    if (max === cupo.max) return;
    if (r.invitacion_obligatoria && max <= cupo.ocupadas && !confirm(`Ya hay ${cupo.ocupadas}: se desactivarán los códigos y todos recibirán el aviso «Ya somos ${cupo.ocupadas}». ¿Seguir?`)) return;
    try { await rpc('admin_cambiar_cupo', { p_max: max }); aviso('Límite cambiado'); pantallaInvitaciones().catch(fallo); } catch (e) { fallo(e); }
  };
  $('#b-crear').onclick = async () => {
    try { await rpc('admin_crear_invitaciones', { p_n: Number($('#n-inv').value) || 1 }); pantallaInvitaciones().catch(fallo); } catch (e) { fallo(e); }
  };
  $$('[data-comp]').forEach(b => b.onclick = async () => {
    const texto = `Te invito a Trukeka, para prestarnos puzzles y libros entre vecinos. Entra en ${APP} y usa el código ${b.dataset.comp}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Trukeka', text: texto });
      else { await navigator.clipboard.writeText(texto); aviso('Invitación copiada'); }
    } catch (e) { /* cancelado */ }
  });
}

/* ---------- créditos ---------- */
async function pantallaCreditos() {
  const [movs, usuarios] = await Promise.all([rpc('admin_movimientos'), rpc('admin_usuarios')]);
  const total = usuarios.reduce((s, u) => s + u.creditos, 0), ret = usuarios.reduce((s, u) => s + u.retenidos, 0);
  const orden = [...usuarios].sort((a, b) => (b.creditos - b.retenidos) - (a.creditos - a.retenidos));
  vista.innerHTML = `
    <h1>Créditos</h1>
    <div class="cifras">${cifra(total - ret, 'libres en total')}${cifra(ret, 'retenidos como fianza')}${cifra(usuarios.length ? ((total - ret) / usuarios.length).toFixed(1).replace('.', ',') : 0, 'libres por usuario (media)')}</div>
    <h2>Saldos</h2>
    <ul class="lista">${orden.map(u => `<li class="fila"><span class="crece"><b>${esc(u.nombre)}</b><br><small class="tenue">${u.creditos - u.retenidos} libres${u.retenidos ? ` · ${u.retenidos} retenidos` : ''}</small></span>
      <button class="boton discreto peque" data-cred="${u.id}">Ajustar</button></li>`).join('')}</ul>
    <h2>Últimos movimientos</h2>
    ${movs.length ? `<ul class="lista">${movs.map(m => `<li class="fila"><span class="crece">${esc(m.nombre)} · ${TXT_MOV[m.tipo] || esc(m.tipo)}${m.titulo ? ` <small>· ${esc(m.titulo)}</small>` : ''}<br><small class="tenue">${fechaHora(m.creado)}</small></span>
      <b>${m.cantidad > 0 ? '+' + m.cantidad : m.cantidad < 0 ? m.cantidad : (m.tipo === 'fianza' ? '🔒' : m.tipo === 'liberacion' ? '🔓' : '')}</b></li>`).join('')}</ul>` : '<p class="tenue">Sin movimientos.</p>'}`;
  $$('[data-cred]').forEach(b => b.onclick = () => dialogoCreditos(usuarios.find(u => u.id === b.dataset.cred), pantallaCreditos));
}

/* ---------- registro ---------- */
async function pantallaRegistro() {
  const reg = await rpc('admin_registro');
  vista.innerHTML = `
    <h1>Registro de decisiones</h1>
    <p class="ayuda">Todo lo que se hace desde este panel, con fecha. Sirve para demostrar cómo se atendió cada denuncia si alguien reclama. Últimas 500 entradas.</p>
    ${reg.length ? `<ul class="lista">${reg.map(r => `<li><b>${esc(ACCION[r.accion] || r.accion)}</b>${r.objetivo ? ` · ${esc(r.objetivo)}` : ''}${r.denuncia ? ` <small>(denuncia ${r.denuncia})</small>` : ''}
      ${r.detalle ? `<br>${esc(r.detalle)}` : ''}<br><small class="tenue">${fechaHora(r.creado)} · ${esc(r.admin || '—')}</small></li>`).join('')}</ul>` : '<p class="vacio">Aún no hay nada registrado.</p>'}`;
}

iniciar();
