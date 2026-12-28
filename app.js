/*
  Trukeka · app.js · v0.28 · 2026-12-28
  Explicación: lógica de la app. Enrutado por #, pantallas (catálogo, ficha, publicar,
  préstamos, bandeja, chat, avisos, perfil, cuenta) y llamadas a Supabase.
  v0.10: mínimos para la prueba. Aceptar normas y privacidad (18+) al crear la cuenta,
  contraseña de 8, información legal y borrar cuenta en Perfil, y botón Denunciar.
  v0.11: las denuncias se guardan en Supabase (con motivo) y llegan al panel de
  administración (admin/). Cuentas suspendidas: entran y leen, pero solo pueden reclamar
  (franja arriba y reclamación en Perfil). Artículos ocultos por moderación avisan a su
  dueño, que puede reclamar. Invitaciones de 24 h. Email visible en Mi cuenta. La app
  marca la última actividad (borrado por inactividad a los 2 años). Sin código en línea
  (onclick) para la política de seguridad de contenido.
  v0.15: ampliar un préstamo lo pide quien tiene el artículo y lo confirma el dueño
  (necesita supabase/migracion-v0.09.sql).
  v0.16: en la ficha la foto se ve completa y al pulsarla se abre a pantalla completa,
  con zoom (pellizco, doble toque o rueda) y paso de una foto a otra.
  v0.17: notificaciones al móvil (Web Push). Se activan en Avisos, Perfil o el catálogo
  (necesita supabase/v0.10 y la función «notificar»; sin ellas no se ofrecen).
  v0.18: el alta pide primero el código y, si vale, el resto de datos. Quien no tiene
  código puede dejar su email para un único aviso cuando se abra el registro; lo confirma
  con un código que le llega por correo
  (necesita supabase/migracion-v0.08.sql y la función «lista-avisos»).
  v0.19 y v0.20: al escribir el email y al pedir el código se avisa de mirar en spam.
  v0.21: la lista de quien no tiene código se llama «lista de espera» (en el código, lista de avisos).
  v0.22: el enlace de «He olvidado la contraseña» abre siempre la pantalla de contraseña
  nueva, también con la sesión iniciada o la app abierta, y avisa si está usado o caducado.
  v0.23: ojo para ver la contraseña en todos los campos de contraseña.
  v0.24: con el enlace de recuperación no se puede usar la app (ni se ve el menú) hasta
  guardar la contraseña nueva; cancelar cierra la sesión.
  v0.25: límite de personas durante la prueba. Con el cupo lleno, el alta y el Perfil lo
  explican y no se ofrecen códigos (necesita supabase/v0.11; sin él, todo sigue igual).
  Los códigos de invitación salen del Perfil a su propia pantalla (#/invitar): crear,
  activos e histórico. Un solo código activo por persona.
  v0.26: formulario de contacto (#/contacto). Los mensajes llegan al panel de
  administración (necesita supabase/v0.12).
  v0.27: en Contacto se ven los mensajes enviados y su respuesta, que llega con un aviso
  (necesita supabase/v0.13).
  v0.28: cada consulta de contacto es una conversación y se puede contestar (necesita supabase/v0.14).
*/
'use strict';

const VERSION = 'v0.28';
const NORMAS = 'v7 2026-12-28'; // versión de normas y privacidad que se acepta en el alta
const CONSENTIMIENTO_AVISO = 'aviso v1 2026-12-24'; // versión del texto de la lista de espera para entrar
const CONTACTO = (TRUKEKA.CONTACTO || '').trim();
// Enlace del correo de recuperación: Supabase vuelve con #access_token=…&type=recovery o, si
// está usado o caducado, con #error=…. Se mira antes de crear el cliente, que borra el #.
const VUELTA_CORREO = /[#&](access_token|error|error_code|error_description)=/;
const enlaceClave = (() => {
  if (!VUELTA_CORREO.test(location.hash)) return false;
  // Los correos anteriores a v0.22 vuelven con «#/nueva-clave#access_token=…»
  const datos = location.hash.replace(/^#\/nueva-clave[#&]/, '#');
  const p = new URLSearchParams(datos.slice(1));
  const valido = !!p.get('access_token');
  history.replaceState(null, '', valido ? datos : '#/enlace-caducado');
  return valido && p.get('type') === 'recovery';
})();
const sb = supabase.createClient(TRUKEKA.SUPABASE_URL, TRUKEKA.SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

const E = {
  yo: null,          // perfil del usuario
  sesion: null,
  canal: null,       // canal de tiempo real
  chatAbierto: null, // id de la conversación en pantalla
  instalar: null,    // evento beforeinstallprompt
  clavePush: null,   // clave pública de las notificaciones (null = aún no disponibles)
};

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const vista = $('#vista');

/* ---------- utilidades ---------- */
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
  const m = (e && (e.message || e.error_description)) || 'Algo ha fallado';
  aviso(traducir(m), 4500);
}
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
function traducir(m) {
  if (/Invalid login credentials/i.test(m)) return 'Email o contraseña incorrectos';
  if (/User already registered/i.test(m)) return 'No se ha podido crear la cuenta con ese email. Si ya tienes una, entra o recupera la contraseña';
  if (/Password should be at least/i.test(m)) return 'La contraseña debe tener al menos 8 caracteres';
  if (/Password should contain/i.test(m)) return 'La contraseña debe llevar letras y números';
  if (/should be different from the old/i.test(m)) return 'Esa ya es tu contraseña. Escribe una distinta';
  if (/Email not confirmed/i.test(m)) return 'Falta confirmar el email (revisa tu correo)';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Sin conexión. Prueba de nuevo en un momento';
  if (/Database error saving new user/i.test(m)) return 'No se ha podido crear la cuenta. Vuelve a comprobar el código';
  if (/banned/i.test(m)) return 'Tu cuenta está suspendida.' + (CONTACTO ? ` Para conocer el motivo o recurrir, escribe a ${CONTACTO}` : '');
  return m;
}
// Denunciar: pide el motivo y guarda la denuncia en Supabase. La revisa la administración
// en el panel (admin/) y avisa de la decisión dentro de la app.
// tipo: 'articulo' | 'usuario' | 'chat'; id: el del artículo, usuario o conversación.
function denunciar(tipo, id, nombre) {
  const que = { articulo: 'el artículo', usuario: 'al usuario', chat: 'la conversación con' }[tipo];
  const capa = hoja(`<h2 style="margin-top:0">Denunciar ${que} ${esc(nombre)}</h2>
    <p class="ayuda">Cuéntanos qué pasa. Lo revisaremos y te avisaremos de la decisión aquí, en Avisos.${tipo === 'chat' ? ' Para revisarla, la administración leerá solo esta conversación.' : ''}</p>
    <label>Motivo</label><textarea name="motivo" maxlength="1000" required minlength="3"></textarea>
    <p class="ayuda">Si es urgente o hay peligro, llama al 112.</p>
    <div class="botones"><button class="boton">Enviar denuncia</button><button type="button" class="boton secundario" data-x>Cancelar</button></div>`);
  const f = $('form', capa);
  $('[data-x]', capa).onclick = () => capa.remove();
  f.onsubmit = async ev => {
    ev.preventDefault();
    try {
      await rpc('denunciar', { p_tipo: tipo, p_id: id, p_motivo: f.motivo.value.trim() });
      capa.remove(); aviso('Denuncia enviada. Gracias por avisar.');
    } catch (e) { fallo(e); }
  };
}

async function rpc(nombre, args) {
  const { data, error } = await sb.rpc(nombre, args);
  if (error) throw error;
  return data;
}
async function q(promesa) {
  const { data, error } = await promesa;
  if (error) throw error;
  return data;
}
function fecha(d) {
  if (!d) return '';
  const x = new Date(d.length === 10 ? d + 'T12:00:00' : d);
  return x.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
}
function fechaHora(d) {
  const x = new Date(d), hoy = new Date();
  const mismoDia = x.toDateString() === hoy.toDateString();
  return mismoDia ? x.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
                  : x.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) + ' ' + x.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
}
function diasHasta(d) {
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  return Math.round((new Date(d + 'T00:00:00') - hoy) / 86400000);
}
const NOMBRE_OP = { prestamo: 'Préstamo', cesion: 'Para ti', intercambio: 'Intercambio' };
const NOMBRE_ESTADO = { disponible: 'Disponible', reservado: 'Reservado', prestado: 'Prestado', pausado: 'Pausado', retirado: 'Retirado' };
const ESTADO_OP = { pedida: 'Pedida', reservada: 'Reservada', en_curso: 'En curso', cerrada: 'Cerrada', no_devuelto: 'No devuelto', cancelada: 'Cancelada', rechazada: 'Rechazada', caducada: 'Caducada' };
function badge(estado) { return `<span class="estado ${esc(estado)}">${esc(NOMBRE_ESTADO[estado] || estado)}</span>`; }
function estrellas(a) {
  if (!a.estrellas_n) return '';
  return `★ ${(a.estrellas_suma / a.estrellas_n).toFixed(1).replace('.', ',')}`;
}
function foto(a) { return (a && a.fotos && a.fotos[0]) || ''; }
const ICONO_LUPA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M16 16l5 5M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM10.5 7.5v6M7.5 10.5h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
function cargando() { vista.innerHTML = '<p class="vacio">Cargando…</p>'; }
const ICONO_CORAZON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" fill="currentColor"/></svg>';

/* ---------- notificaciones al móvil ---------- */
const PUSH_DE = 'trukeka-push-de'; // cuenta que las activó en este móvil
const PUSH_NO = 'trukeka-push-no'; // pulsó «Ahora no» en el catálogo
const esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const instalada = () => matchMedia('(display-mode: standalone)').matches || !!navigator.standalone;
const hayPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const enBase64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deBase64 = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function suscripcionPush() {
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
// 'no' (no se ofrecen), 'instalar' (iPhone sin instalar), 'bloqueadas', 'activas' o 'inactivas'
async function estadoPush() {
  if (!E.clavePush) return 'no';
  if (!hayPush()) return esIOS && !instalada() ? 'instalar' : 'no';
  if (Notification.permission === 'denied') return 'bloqueadas';
  const activa = Notification.permission === 'granted' && localStorage.getItem(PUSH_DE) === E.yo.id && await suscripcionPush().catch(() => null);
  return activa ? 'activas' : 'inactivas';
}
async function suscribirPush() {
  const reg = await navigator.serviceWorker.ready;
  let s = await reg.pushManager.getSubscription();
  // si la clave ha cambiado, la suscripción anterior ya no sirve
  if (s && s.options.applicationServerKey && enBase64(s.options.applicationServerKey) !== E.clavePush) { await s.unsubscribe(); s = null; }
  s = s || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: deBase64(E.clavePush) });
  const { endpoint, keys } = s.toJSON();
  await rpc('push_activar', { p_punto: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth });
  localStorage.setItem(PUSH_DE, E.yo.id);
}
async function activarPush() {
  // el permiso se pide lo primero: el iPhone solo lo acepta justo al pulsar
  if (await Notification.requestPermission() !== 'granted') {
    aviso(Notification.permission === 'denied' ? 'Has bloqueado las notificaciones. Puedes permitirlas en los ajustes del móvil' : 'No se han activado', 4500);
    return;
  }
  await suscribirPush();
  aviso('Notificaciones activadas en este móvil');
}
async function desactivarPush() {
  localStorage.removeItem(PUSH_DE);
  if (!hayPush()) return;
  const s = await suscripcionPush();
  if (!s) return;
  await rpc('push_desactivar', { p_punto: s.endpoint }).catch(() => {});
  await s.unsubscribe();
}
// Al entrar: renueva las de esta cuenta y quita las que dejó otra cuenta en este móvil.
async function repasarPush() {
  if (!hayPush()) return;
  const de = localStorage.getItem(PUSH_DE);
  if (de && de !== E.yo.id) {
    localStorage.removeItem(PUSH_DE);
    const s = await suscripcionPush();
    if (s) await s.unsubscribe();
  } else if (de && E.clavePush && Notification.permission === 'granted') await suscribirPush();
}
// Tarjeta para activar o desactivar. En el catálogo (breve) solo sale si falta activarlas.
async function pintarPush(breve) {
  const donde = $('#push');
  if (!donde) return;
  const estado = await estadoPush();
  if (!donde.isConnected) return;
  if (estado === 'no' || (breve && (['activas', 'bloqueadas'].includes(estado) || localStorage.getItem(PUSH_NO)))) { donde.innerHTML = ''; return; }
  const texto = {
    instalar: 'Para recibirlas en el iPhone, primero instala Trukeka: en Safari, pulsa Compartir y luego «Añadir a pantalla de inicio». Ábrela desde ahí y actívalas.',
    bloqueadas: 'Están bloqueadas. Permite las notificaciones de Trukeka en los ajustes del móvil o del navegador.',
    activas: 'Activadas en este móvil. Te avisa cuando te escriben, te piden algo o hay novedades en tus préstamos.',
    inactivas: 'Entérate al momento cuando te escriban, te pidan algo o haya novedades en tus préstamos.',
  }[estado];
  donde.innerHTML = `<div class="tarjeta"><b>Notificaciones en el móvil</b><p class="ayuda">${texto}</p>
    ${estado === 'instalar' && !breve || estado === 'bloqueadas' ? '' : `<div class="botones">
      ${estado === 'inactivas' ? '<button class="boton" data-p="si">Activar</button>' : ''}
      ${estado === 'activas' ? '<button class="boton discreto" data-p="quitar">Desactivar</button>' : ''}
      ${breve ? '<button class="boton discreto" data-p="no">Ahora no</button>' : ''}</div>`}</div>`;
  $$('[data-p]', donde).forEach(b => b.onclick = async () => {
    b.disabled = true;
    try {
      if (b.dataset.p === 'si') await activarPush();
      else if (b.dataset.p === 'quitar') { await desactivarPush(); aviso('Notificaciones desactivadas en este móvil'); }
      else localStorage.setItem(PUSH_NO, '1');
    } catch (e) { fallo(e); }
    pintarPush(breve);
  });
}
// Al abrir una conversación se quita su notificación de la pantalla del móvil
async function quitarNotificacion(etiqueta) {
  const reg = 'serviceWorker' in navigator && await navigator.serviceWorker.getRegistration();
  if (reg && reg.getNotifications) (await reg.getNotifications({ tag: etiqueta })).forEach(n => n.close());
}
// Al pulsar una notificación con la app abierta, sw.js dice a qué pantalla ir
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', e => {
    const ir = e.data && e.data.ir;
    if (typeof ir !== 'string' || !ir.startsWith('#/')) return;
    if (location.hash === ir) { if (E.yo) enrutar(); } else location.hash = ir;
  });
}

/* ---------- arranque ---------- */
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); E.instalar = e; });
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

sb.auth.onAuthStateChange((evento, sesion) => {
  const antes = E.sesion?.user?.id;
  E.sesion = sesion;
  if ((sesion?.user?.id || null) !== (antes || null)) setTimeout(iniciar, 0);
});

let claveSinAbrir = enlaceClave;
// Cuenta que ha entrado con el enlace del correo y aún no ha guardado la contraseña nueva.
// Se guarda en el móvil para que cerrar y volver a abrir la app no se salte el paso.
const CLAVE_PENDIENTE = 'trukeka-clave-pendiente';
async function iniciar() {
  const { data: { session } } = await sb.auth.getSession();
  if (claveSinAbrir) {
    // Si el enlace falla puede seguir abierta otra sesión: no se debe cambiar su contraseña
    const { error } = await sb.auth.initialize();
    if (claveSinAbrir) {
      claveSinAbrir = false;
      if (error || !session) history.replaceState(null, '', '#/enlace-caducado');
      else localStorage.setItem(CLAVE_PENDIENTE, session.user.id);
    }
  }
  E.sesion = session;
  if (!session) {
    E.yo = null; pararTiempoReal();
    $('#cabecera').hidden = true; $('#barra').hidden = true;
    if (['#/nueva-clave', '#/enlace-caducado'].includes(location.hash)) return pantallaEnlaceCaducado();
    return pantallaEntrar();
  }
  if (localStorage.getItem(CLAVE_PENDIENTE) === session.user.id) {
    E.yo = null; pararTiempoReal();
    $('#cabecera').hidden = true; $('#barra').hidden = true; $('#franja').hidden = true;
    return pantallaNuevaClave();
  }
  try {
    [E.yo, E.clavePush] = await Promise.all([
      q(sb.from('perfiles').select('*').eq('id', session.user.id).single()),
      q(sb.from('ajustes').select('*').single()).then(a => a.clave_push || null, () => null),
    ]);
  } catch (e) {
    fallo(e); return pantallaEntrar();
  }
  rpc('estoy_aqui').catch(() => {});
  repasarPush().catch(e => console.warn(e));
  $('#cabecera').hidden = false; $('#barra').hidden = false;
  pintarCreditos();
  pintarFranja();
  arrancarTiempoReal();
  refrescarGlobos();
  enrutar();
}

async function recargarYo() {
  E.yo = await q(sb.from('perfiles').select('*').eq('id', E.yo.id).single());
  pintarCreditos(); pintarFranja();
}
// Cuenta suspendida: puede leer, pero no hacer nada salvo reclamar (lo impide el servidor).
function suspendida() { return !!(E.yo?.suspendido_hasta && new Date(E.yo.suspendido_hasta) > new Date()); }
function hastaSuspension() {
  const h = new Date(E.yo.suspendido_hasta);
  return h.getFullYear() - new Date().getFullYear() > 50 ? 'bloqueada' : `suspendida hasta el ${h.toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })}`;
}
function pintarFranja() {
  const f = $('#franja');
  f.hidden = !suspendida();
  if (!f.hidden) f.innerHTML = `Tu cuenta está ${hastaSuspension()}. Puedes leer, pero no publicar, pedir ni escribir. <a href="#/cuenta">Ver motivo o reclamar</a>`;
}
function dialogoReclamar(articulo, titulo) {
  const capa = hoja(`<h2 style="margin-top:0">${articulo ? `Reclamar por «${esc(titulo)}»` : 'Reclamar la suspensión'}</h2>
    <p class="ayuda">Explica por qué no estás de acuerdo. Lo revisaremos y te responderemos en Avisos.</p>
    <label>Tu reclamación</label><textarea name="texto" maxlength="1000" required minlength="3"></textarea>
    <div class="botones"><button class="boton">Enviar</button><button type="button" class="boton secundario" data-x>Cancelar</button></div>`);
  const f = $('form', capa);
  $('[data-x]', capa).onclick = () => capa.remove();
  f.onsubmit = async ev => {
    ev.preventDefault();
    try { await rpc('reclamar', { p_texto: f.texto.value.trim(), p_articulo: articulo || null }); capa.remove(); aviso('Reclamación enviada'); enrutar(); }
    catch (e) { fallo(e); }
  };
}
function pintarCreditos() {
  const libres = E.yo.creditos - E.yo.retenidos;
  $('#creditos').textContent = `${libres} crédito${libres === 1 ? '' : 's'}`;
}

/* ---------- tiempo real y globos ---------- */
function arrancarTiempoReal() {
  pararTiempoReal();
  E.canal = sb.channel('trukeka-' + E.yo.id)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'avisos', filter: 'usuario=eq.' + E.yo.id }, p => {
      aviso(p.new.texto);
      refrescarGlobos();
      recargarYo().catch(() => {});
      const r = ruta();
      if (r[0] === 'prestamos') pantallaPrestamos();
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mensajes' }, p => {
      const m = p.new;
      if (E.chatAbierto && m.conversacion === E.chatAbierto) {
        pintarMensaje(m, true);
        rpc('marcar_leidos', { p_conv: E.chatAbierto }).catch(() => {});
      } else {
        refrescarGlobos();
        if (ruta()[0] === 'bandeja') pantallaBandeja();
      }
    })
    .subscribe();
}
function pararTiempoReal() {
  if (E.canal) { sb.removeChannel(E.canal); E.canal = null; }
}
async function refrescarGlobos() {
  if (!E.yo) return;
  try {
    const [{ count: avisos }, bandeja, pendientes] = await Promise.all([
      sb.from('avisos').select('id', { count: 'exact', head: true }).eq('usuario', E.yo.id).eq('leido', false),
      rpc('bandeja'),
      q(sb.from('operaciones').select('id', { count: 'exact' }).eq('dueno', E.yo.id).or('estado.eq.pedida,and(estado.eq.en_curso,ampliacion.eq.pedida)')),
    ]);
    ponerGlobo('#globo-avisos', avisos || 0);
    ponerGlobo('#globo-bandeja', (bandeja || []).reduce((s, c) => s + Number(c.no_leidos || 0), 0));
    ponerGlobo('#globo-prestamos', (pendientes || []).length);
  } catch (e) { console.warn(e); }
}
function ponerGlobo(sel, n) {
  const el = $(sel); el.hidden = !n; el.textContent = n > 9 ? '9+' : n;
}

/* ---------- enrutado ---------- */
function ruta() { return (location.hash.replace(/^#\/?/, '') || 'catalogo').split('/'); }
window.addEventListener('hashchange', () => {
  // Con la app ya abierta, el enlace del correo solo cambia el #: se recarga para leerlo
  if (!claveSinAbrir && VUELTA_CORREO.test(location.hash)) return location.reload();
  if (E.yo) enrutar();
});

function enrutar() {
  const [r, id] = ruta();
  E.chatAbierto = null;
  $$('#barra a').forEach(a => a.classList.toggle('activa', a.dataset.tab === r || (r === 'articulo' && a.dataset.tab === 'catalogo') || (r === 'chat' && a.dataset.tab === 'bandeja') || (['creditos', 'invitar', 'contacto'].includes(r) && a.dataset.tab === 'cuenta')));
  window.scrollTo(0, 0);
  const pantallas = {
    catalogo: pantallaCatalogo, articulo: () => pantallaArticulo(id), publicar: () => pantallaPublicar(null),
    editar: () => pantallaPublicar(id), prestamos: pantallaPrestamos, bandeja: pantallaBandeja,
    chat: () => pantallaChat(id), avisos: pantallaAvisos, perfil: () => pantallaPerfil(id),
    cuenta: pantallaCuenta, creditos: pantallaCreditos, invitar: pantallaInvitar, contacto: () => pantallaContacto(id),
    'enlace-caducado': pantallaEnlaceCaducado,
  };
  (pantallas[r] || pantallaCatalogo)().catch(fallo);
}

/* ---------- entrar / registro ---------- */
function pantallaEntrar(modo = 'entrar') {
  vista.innerHTML = `
  <div class="entrar">
    <div class="logo">Trukeka</div>
    <p class="tenue">Puzzles y libros que pasan de mano en mano entre vecinos.</p>
    <div class="pestanas">
      <button data-m="entrar" class="${modo === 'entrar' ? 'activa' : ''}">Entrar</button>
      <button data-m="alta" class="${modo === 'alta' ? 'activa' : ''}">Crear cuenta</button>
    </div>
    <form id="f-entrar" ${modo === 'entrar' ? '' : 'hidden'}>
      <label>Email</label><input type="email" name="email" autocomplete="email" required>
      <label>Contraseña</label>${campoClave('autocomplete="current-password"')}
      <p class="error" hidden></p>
      <div class="botones"><button class="boton ancho">Entrar</button></div>
      <p class="ayuda"><a href="#" id="olvido">He olvidado la contraseña</a></p>
    </form>
    <div id="alta" ${modo === 'alta' ? '' : 'hidden'}></div>
    <p class="ayuda enlaces-legales"><a href="legal/normas.html">Normas de uso</a> · <a href="legal/privacidad.html">Privacidad</a> · <a href="legal/contacto.html">Contacto</a></p>
  </div>`;
  $$('.pestanas button').forEach(b => b.onclick = () => pantallaEntrar(b.dataset.m));
  if (modo === 'alta') empezarAlta();
  const fe = $('#f-entrar');
  fe.onsubmit = async ev => {
    ev.preventDefault();
    const err = $('.error', fe), btn = $('.boton', fe);
    err.hidden = true; btn.disabled = true;
    localStorage.removeItem(CLAVE_PENDIENTE);
    const { error } = await sb.auth.signInWithPassword({ email: fe.email.value.trim(), password: fe.clave.value });
    btn.disabled = false;
    if (error) { err.textContent = traducir(error.message); err.hidden = false; }
  };
  $('#olvido').onclick = async ev => {
    ev.preventDefault();
    const email = fe.email.value.trim();
    if (!email) { aviso('Escribe tu email arriba y vuelve a pulsar'); return; }
    try { await pedirEnlaceClave(email); } catch (e) { fallo(e); }
  };
}
// La dirección de vuelta va sin #, porque ahí pone Supabase los datos de la sesión
async function pedirEnlaceClave(email) {
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) throw error;
  aviso('Si el email existe, te llegará un enlace para cambiar la contraseña. Mira también en spam', 5000);
}

// Alta en dos pasos: primero el código y, si vale, los datos. Aquí solo se comprueba para
// no hacer escribir de más: el servidor vuelve a comprobar el código y lo gasta al crear la cuenta.
async function empezarAlta() {
  let hace = true;
  try { hace = await rpc('hace_falta_codigo'); } catch (e) { console.warn(e); }
  const lleno = hace ? await cupoLleno() : null;
  if (!$('#alta') || $('#alta').hidden) return; // ha cambiado de pestaña mientras tanto
  if (lleno) altaLlena(lleno); else if (hace) altaCodigo(); else altaDatos(null);
}

// Texto «Ya somos 10…» si la prueba está completa; null si hay sitio (o falta supabase/v0.11)
const cupoLleno = () => rpc('cupo_lleno').catch(() => null);

function altaLlena(texto) {
  $('#alta').innerHTML = `
    <div class="tarjeta" role="status"><p><b>${esc(texto)}</b></p>
      <p class="ayuda">Mientras tanto, los códigos de invitación están desactivados. Si quieres, te avisamos cuando se abra.</p></div>
    <button type="button" class="boton ancho" id="b-sin-codigo">Avisadme cuando se abra</button>`;
  $('#b-sin-codigo').onclick = altaSinCodigo;
}

// Envía un formulario: bloquea sus botones mientras tanto y muestra el error debajo
async function enviar(f, accion) {
  const err = $('.error', f), botones = $$('button', f);
  err.hidden = true; botones.forEach(b => { b.disabled = true; });
  try { await accion(); } catch (e) {
    err.textContent = traducir(e.message || String(e)); err.hidden = false;
  } finally { botones.forEach(b => { b.disabled = false; }); }
}

function altaCodigo(error = '') {
  $('#alta').innerHTML = `
    <form id="f-codigo">
      <label for="a-codigo">Código de invitación</label>
      <input type="text" id="a-codigo" name="codigo" placeholder="TK-XXXXXXXX" maxlength="20" autocapitalize="characters" autocomplete="off" spellcheck="false" required>
      <p class="ayuda">Te lo da un vecino que ya usa Trukeka, desde su Perfil, en «Invita a un vecino».</p>
      <p class="error" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p>
      <div class="botones"><button class="boton ancho">Continuar</button></div>
      <button type="button" class="boton discreto ancho" id="b-sin-codigo">No tengo código</button>
    </form>`;
  const f = $('#f-codigo');
  f.onsubmit = ev => {
    ev.preventDefault();
    const codigo = f.codigo.value.replace(/\s+/g, '').replace(/[‐‑–—]/g, '-').toUpperCase();
    enviar(f, async () => {
      const problema = await rpc('validar_codigo', { p_codigo: codigo });
      if (problema) {
        const lleno = await cupoLleno();
        if (lleno) return altaLlena(lleno);
        throw new Error(problema);
      }
      altaDatos(codigo);
    });
  };
  $('#b-sin-codigo').onclick = altaSinCodigo;
}

// codigo: el ya comprobado, o null si el registro es libre (entonces se puede poner uno, opcional)
function altaDatos(codigo) {
  $('#alta').innerHTML = `
    <form id="f-alta">
      ${codigo ? `<p class="fila"><span class="crece">Código <span class="codigo">${esc(codigo)}</span> correcto</span>
        <button type="button" class="boton discreto peque" id="b-otro">Cambiar</button></p>` : ''}
      <label for="a-nombre">Nombre de usuario (lo verán los demás)</label><input type="text" id="a-nombre" name="nombre" maxlength="30" autocomplete="nickname" required>
      <label for="a-pueblo">Pueblo</label><input type="text" id="a-pueblo" name="pueblo" maxlength="60" list="lista-pueblos" autocomplete="off" required>
      <datalist id="lista-pueblos"></datalist>
      <label for="a-email">Email</label><input type="email" id="a-email" name="email" autocomplete="email" required>
      <label for="a-clave">Contraseña (mínimo 8 caracteres)</label>${campoClave('id="a-clave" minlength="8" autocomplete="new-password"')}
      ${codigo ? '' : `<label for="a-opcional">Código de invitación (opcional)</label><input type="text" id="a-opcional" name="codigo" maxlength="20" autocapitalize="characters" autocomplete="off">`}
      <label class="casilla"><input type="checkbox" name="acepto" required>
        <span>Tengo 18 años o más y acepto las <a href="legal/normas.html" target="_blank" rel="noopener">normas de uso</a> y la <a href="legal/privacidad.html" target="_blank" rel="noopener">política de privacidad</a>.</span></label>
      <p class="error" role="alert" hidden></p>
      <div class="botones"><button class="boton ancho">Crear cuenta</button></div>
      <p class="ayuda">Al entrar recibes 3 créditos. Pedir algo retiene 1 crédito como fianza hasta que lo devuelves; prestar te hace ganar créditos.</p>
    </form>`;
  const f = $('#f-alta');
  if (codigo) { $('#b-otro').onclick = () => altaCodigo(); f.nombre.focus(); }
  sb.rpc('pueblos').then(({ data }) => {
    const dl = $('#lista-pueblos');
    if (dl && data) dl.innerHTML = data.map(p => `<option value="${esc(p)}">`).join('');
  });
  f.onsubmit = ev => {
    ev.preventDefault();
    enviar(f, async () => {
      const nombre = f.nombre.value.trim(), cod = codigo || f.codigo.value.trim().toUpperCase();
      const problema = await rpc('comprobar_alta', { p_nombre: nombre, p_codigo: cod });
      // El código ha caducado o lo ha gastado otro mientras se rellenaban los datos
      if (problema && codigo && /^Código/.test(problema)) return altaCodigo(problema);
      if (problema) throw new Error(problema);
      const { data, error } = await sb.auth.signUp({
        email: f.email.value.trim(), password: f.clave.value,
        options: { data: { nombre, pueblo: f.pueblo.value.trim(), codigo: cod, acepta: NORMAS, acepta_en: new Date().toISOString() }, emailRedirectTo: location.origin + location.pathname },
      });
      if (error) throw error;
      if (!data.session) {
        vista.innerHTML = `<div class="entrar"><div class="logo">Trukeka</div><div class="tarjeta"><p>Cuenta creada. Revisa tu correo y pulsa el enlace para confirmarla; después entra con tu email y contraseña.</p></div><button class="boton ancho" id="b-volver">Volver</button></div>`;
        $('#b-volver').onclick = () => location.reload();
      }
    });
  };
}

// La base de datos comprueba los límites y da un vale; con él, la función lista-avisos envía el código
async function enviarCodigoAviso(email) {
  const vale = await rpc('apuntarme_aviso', { p_email: email, p_consentimiento: CONSENTIMIENTO_AVISO });
  const { error } = await sb.functions.invoke('lista-avisos', { body: { vale } });
  if (error) { console.error(error); throw new Error('No hemos podido enviar el correo. Prueba más tarde'); }
}

// Sin código: deja su email para un único aviso cuando se abra el registro. Si cambia el
// texto de la casilla, sube CONSENTIMIENTO_AVISO y anótalo en el registro de actividades.
function altaSinCodigo() {
  $('#alta').innerHTML = `
    <form id="f-lista">
      <h2>¿Te avisamos cuando se abra?</h2>
      <p>Trukeka está en pruebas y ahora solo se entra con invitación. Déjanos tu email y te escribiremos una sola vez, cuando cualquiera pueda crear su cuenta.</p>
      <label for="a-aviso">Email</label><input type="email" id="a-aviso" name="email" maxlength="254" autocomplete="email" required>
      <p class="ayuda">Te enviaremos un código para confirmarlo. Si no te llega, revisa el spam por si acaso.</p>
      <label class="casilla"><input type="checkbox" name="acepto" required>
        <span>Tengo 18 años o más y quiero que Trukeka guarde mi email para avisarme de la apertura del registro.</span></label>
      <p class="ayuda"><b>Responsable:</b> Jose Luis Rivas. <b>Para qué:</b> solo ese aviso, sin publicidad. <b>Base legal:</b> tu consentimiento. <b>Hasta cuándo:</b> se borra después de avisarte y, como mucho, a los 12 meses. <b>Tus derechos:</b> puedes quitarte cuando quieras con el botón de abajo. Más en la <a href="legal/privacidad.html#lista" target="_blank" rel="noopener">política de privacidad</a>.</p>
      <p class="error" role="alert" hidden></p>
      <div class="botones"><button class="boton ancho">Enviarme un código para confirmar</button></div>
      <div class="botones">
        <button type="button" class="boton discreto peque" id="b-con-codigo">Ya tengo código</button>
        <button type="button" class="boton discreto peque" id="b-quitar">Quitar mi email de la lista</button>
      </div>
    </form>`;
  const f = $('#f-lista');
  const hecho = texto => {
    $('#alta').innerHTML = `<div class="tarjeta" role="status"><p>${texto}</p></div><button class="boton secundario ancho" id="b-con-codigo">Volver</button>`;
    $('#b-con-codigo').onclick = () => altaCodigo();
  };
  // Segundo paso: escribir el código que ha llegado al correo
  const confirmar = email => {
    $('#alta').innerHTML = `
      <form id="f-confirmar">
        <h2>Confirma tu email</h2>
        <p>Te hemos enviado un código de 6 cifras a <b>${esc(email)}</b>.</p>
        <p class="tarjeta"><b>¿No lo ves? Mira en spam o correo no deseado.</b> En Hotmail y Outlook suele llegar ahí. Si está en spam, márcalo como «No es spam» para que también te llegue el aviso de apertura.</p>
        <label for="a-confirmar">Código del correo</label>
        <input type="text" id="a-confirmar" name="codigo" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" title="6 cifras" required>
        <p class="ayuda">Vale 30 minutos. Hasta que lo confirmes no estás en la lista de espera.</p>
        <p class="error" role="alert" hidden></p>
        <div class="botones"><button class="boton ancho">Confirmar</button></div>
        <div class="botones">
          <button type="button" class="boton discreto peque" id="b-reenviar">Enviar otro código</button>
          <button type="button" class="boton discreto peque" id="b-cambiar">Cambiar email</button>
        </div>
      </form>`;
    const fc = $('#f-confirmar');
    fc.codigo.focus();
    fc.onsubmit = ev => {
      ev.preventDefault();
      enviar(fc, async () => {
        const problema = await rpc('confirmar_aviso', { p_email: email, p_codigo: fc.codigo.value.trim() });
        if (problema) throw new Error(problema);
        hecho('Email confirmado: ya estás en la lista de espera. Te escribiremos cuando se abra el registro. Si cambias de idea, vuelve a «No tengo código» y quita tu email de la lista.');
      });
    };
    $('#b-reenviar').onclick = () => enviar(fc, async () => { await enviarCodigoAviso(email); fc.codigo.value = ''; aviso('Te hemos enviado otro código'); });
    $('#b-cambiar').onclick = altaSinCodigo;
  };
  $('#b-con-codigo').onclick = () => altaCodigo();
  f.onsubmit = ev => {
    ev.preventDefault();
    enviar(f, async () => {
      const email = f.email.value.trim();
      await enviarCodigoAviso(email);
      confirmar(email);
    });
  };
  $('#b-quitar').onclick = () => {
    if (!f.email.reportValidity()) return;
    enviar(f, async () => {
      await rpc('quitarme_aviso', { p_email: f.email.value.trim() });
      hecho('Hecho. Si tu email estaba en la lista de espera, ya está borrado.');
    });
  };
}

function pantallaNuevaClave() {
  const { email, user_metadata: datos } = E.sesion.user;
  vista.innerHTML = `
  <div class="entrar">
    <div class="logo">Trukeka</div>
    <form id="f-clave">
      <p class="tenue">Escribe la contraseña nueva de la cuenta ${datos?.nombre ? `<b>${esc(datos.nombre)}</b> (${esc(email)})` : esc(email)}.</p>
      <label>Nueva contraseña</label>${campoClave('minlength="8" autocomplete="new-password"')}
      <p class="error" hidden></p>
      <div class="botones"><button class="boton ancho">Guardar</button></div>
      <div class="botones"><button type="button" class="boton discreto ancho" id="b-cancelar">Cancelar y salir</button></div>
    </form>
  </div>`;
  const f = $('#f-clave');
  $('#b-cancelar').onclick = async () => {
    // Solo en este móvil. La marca se quita al final: sin sesión ya no hace nada
    const { error } = await sb.auth.signOut({ scope: 'local' });
    if (error) return fallo(error);
    localStorage.removeItem(CLAVE_PENDIENTE);
    history.replaceState(null, '', location.pathname); iniciar();
  };
  f.onsubmit = ev => {
    ev.preventDefault();
    enviar(f, async () => {
      const { error } = await sb.auth.updateUser({ password: f.clave.value });
      if (error) throw error;
      localStorage.removeItem(CLAVE_PENDIENTE);
      aviso('Contraseña cambiada');
      history.replaceState(null, '', '#/catalogo'); iniciar();
    });
  };
}

async function pantallaEnlaceCaducado() {
  vista.innerHTML = `
  <div class="entrar">
    <div class="logo">Trukeka</div>
    <form id="f-otro">
      <p><b>Este enlace ya no sirve</b></p>
      <p class="tenue">Cada enlace vale para una sola vez y caduca al rato. Tu contraseña sigue igual. Pide otro y abre el último correo que te llegue.</p>
      <label>Email</label><input type="email" name="email" autocomplete="email" value="${esc(E.sesion?.user?.email || '')}" required>
      <p class="error" hidden></p>
      <div class="botones"><button class="boton ancho">Enviarme otro enlace</button></div>
      <p class="ayuda"><a href="#" id="b-volver">Volver a Trukeka</a></p>
    </form>
  </div>`;
  const f = $('#f-otro');
  f.onsubmit = ev => { ev.preventDefault(); enviar(f, () => pedirEnlaceClave(f.email.value.trim())); };
  $('#b-volver').onclick = ev => {
    ev.preventDefault();
    if (E.yo) { location.hash = '#/catalogo'; return; }
    history.replaceState(null, '', location.pathname); pantallaEntrar();
  };
}

/* ---------- catálogo ---------- */
const filtros = { texto: '', categoria: '', estado: '', operacion: '', piezas: '', pueblo: '' };
const normal = t => (t || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
let cacheCatalogo = null;

async function pantallaCatalogo() {
  vista.innerHTML = `
    <input type="search" id="buscar" placeholder="Buscar título, marca o autor" value="${esc(filtros.texto)}">
    <div class="filtros">
      <select id="f-pue"><option value="">Todos los pueblos</option></select>
      <select id="f-cat"><option value="">Todo</option><option value="puzzle">Puzzles</option><option value="libro">Libros</option></select>
      <select id="f-est"><option value="">Cualquier estado</option><option value="disponible">Disponibles</option><option value="reservado">Reservados</option><option value="prestado">Prestados</option></select>
      <select id="f-op"><option value="">Cualquier operación</option><option value="prestamo">Préstamo</option><option value="cesion">Para ti</option><option value="intercambio">Intercambio</option></select>
      <select id="f-pz"><option value="">Piezas</option><option value="0-499">Menos de 500</option><option value="500-1000">500 a 1000</option><option value="1001-99999">Más de 1000</option></select>
      <select id="f-fav"><option value="">Todos</option><option value="fav">Mis favoritos</option></select>
    </div>
    <div id="push"></div>
    <div id="lista" class="rejilla"><p class="vacio">Cargando…</p></div>`;
  pintarPush(true).catch(() => {});
  $('#f-cat').value = filtros.categoria; $('#f-est').value = filtros.estado;
  $('#f-op').value = filtros.operacion; $('#f-pz').value = filtros.piezas; $('#f-fav').value = filtros.fav || '';
  const cambia = () => {
    filtros.texto = $('#buscar').value.trim(); filtros.categoria = $('#f-cat').value; filtros.estado = $('#f-est').value;
    filtros.operacion = $('#f-op').value; filtros.piezas = $('#f-pz').value; filtros.fav = $('#f-fav').value; filtros.pueblo = $('#f-pue').value;
    pintarCatalogo();
  };
  $('#buscar').oninput = cambia; $$('.filtros select').forEach(s => s.onchange = cambia);

  const [articulos, favs, anuncios] = await Promise.all([
    q(sb.from('articulos').select('*, dueno_p:perfiles!articulos_dueno_fkey(nombre,pueblo)').in('estado', ['disponible', 'reservado', 'prestado']).order('creado', { ascending: false }).limit(1000)),
    q(sb.from('favoritos').select('articulo').eq('usuario', E.yo.id)),
    q(sb.from('anuncios').select('*')).catch(() => []),
  ]);
  cacheCatalogo = { articulos, favs: new Set(favs.map(f => f.articulo)), anuncios };
  // pueblos que tienen artículos, sin repetir aunque se escriban con o sin tilde
  const pueblos = new Map();
  articulos.forEach(a => { const p = (a.dueno_p?.pueblo || '').trim(); if (p && !pueblos.has(normal(p))) pueblos.set(normal(p), p); });
  const sp = $('#f-pue');
  if (sp) {
    sp.innerHTML = '<option value="">Todos los pueblos</option>' + [...pueblos.entries()].sort((x, y) => x[1].localeCompare(y[1], 'es'))
      .map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('');
    sp.value = pueblos.has(filtros.pueblo) ? filtros.pueblo : '';
  }
  pintarCatalogo();
}

function pintarCatalogo() {
  if (!cacheCatalogo) return;
  const { articulos, favs, anuncios } = cacheCatalogo;
  const t = filtros.texto.toLowerCase();
  const lista = articulos.filter(a => {
    if (filtros.categoria && a.categoria !== filtros.categoria) return false;
    if (filtros.estado && a.estado !== filtros.estado) return false;
    if (filtros.operacion && !a.operaciones.includes(filtros.operacion)) return false;
    if (filtros.fav && !favs.has(a.id)) return false;
    if (filtros.pueblo && normal(a.dueno_p?.pueblo) !== filtros.pueblo) return false;
    if (filtros.piezas) {
      const [min, max] = filtros.piezas.split('-').map(Number);
      if (a.categoria !== 'puzzle' || !a.piezas || a.piezas < min || a.piezas > max) return false;
    }
    if (t && ![a.titulo, a.marca, a.autor, a.descripcion].some(x => (x || '').toLowerCase().includes(t))) return false;
    return true;
  });
  const cont = $('#lista');
  if (!cont) return;
  if (!lista.length) {
    cont.innerHTML = `<p class="vacio" style="grid-column:1/-1">${articulos.length ? 'Nada con esos filtros.' : 'Aún no hay artículos. ¡Publica el primero!'}</p>`;
    return;
  }
  let html = '';
  lista.forEach((a, i) => {
    if (i > 0 && i % 10 === 0 && anuncios.length) {
      const an = anuncios[(i / 10 - 1) % anuncios.length];
      html += `<a class="articulo anuncio" ${an.enlace ? `href="${esc(an.enlace)}" target="_blank" rel="noopener"` : ''}>
        <div class="foto">${an.imagen ? `<img src="${esc(an.imagen)}" alt="" loading="lazy">` : esc(an.comercio)}</div>
        <div class="cuerpo"><div class="etiqueta">Comercio colaborador</div><div class="titulo">${esc(an.comercio)}</div><div class="meta">${esc(an.texto)}</div></div></a>`;
    }
    const mio = a.dueno === E.yo.id;
    html += `<a class="articulo" href="#/articulo/${a.id}">
      <div class="foto">${foto(a) ? `<img src="${esc(foto(a))}" alt="" loading="lazy">` : (a.categoria === 'puzzle' ? 'Puzzle' : 'Libro')}</div>
      ${mio ? '' : `<button class="corazon ${favs.has(a.id) ? 'si' : ''}" data-fav="${a.id}" aria-label="Favorito">${ICONO_CORAZON}</button>`}
      <div class="cuerpo">
        <div class="titulo">${esc(a.titulo)}</div>
        <div class="meta">${badge(a.estado)} ${a.categoria === 'puzzle' && a.piezas ? `· ${a.piezas} pzs` : ''} ${estrellas(a) ? '· ' + estrellas(a) : ''}</div>
        <div class="meta">${a.veces_prestado ? `Prestado ${a.veces_prestado} ${a.veces_prestado === 1 ? 'vez' : 'veces'} · ` : ''}${mio ? 'Tuyo' : esc(a.dueno_p?.nombre || '')}${a.dueno_p?.pueblo ? ' · ' + esc(a.dueno_p.pueblo) : ''}</div>
      </div></a>`;
  });
  cont.innerHTML = html;
  $$('[data-fav]', cont).forEach(b => b.onclick = async ev => {
    ev.preventDefault(); ev.stopPropagation();
    const id = b.dataset.fav;
    try {
      await alternarFavorito(id, favs.has(id));
      if (favs.has(id)) favs.delete(id); else favs.add(id);
      b.classList.toggle('si', favs.has(id));
    } catch (e) { fallo(e); }
  });
}

async function alternarFavorito(id, quitar) {
  if (quitar) await q(sb.from('favoritos').delete().eq('usuario', E.yo.id).eq('articulo', id));
  else await q(sb.from('favoritos').insert({ usuario: E.yo.id, articulo: id }));
}

/* ---------- ficha del artículo ---------- */
async function pantallaArticulo(id) {
  cargando();
  const [a, ops, props, vals, esperas, fav] = await Promise.all([
    q(sb.from('articulos').select('*, dueno_p:perfiles!articulos_dueno_fkey(id,nombre,pueblo,positivos,negativos)').eq('id', id).maybeSingle()),
    q(sb.from('operaciones').select('*, rec:perfiles!operaciones_receptor_fkey(nombre), due:perfiles!operaciones_dueno_fkey(nombre)').eq('articulo', id).order('pedida_en', { ascending: false })),
    q(sb.from('propietarios').select('*, u:perfiles(nombre)').eq('articulo', id).order('desde')),
    q(sb.from('val_articulos').select('*, u:perfiles(nombre)').eq('articulo', id).order('creado', { ascending: false })),
    q(sb.from('espera').select('usuario, creado, prioridad_hasta').eq('articulo', id).order('creado')),
    q(sb.from('favoritos').select('articulo').eq('usuario', E.yo.id).eq('articulo', id)),
  ]);
  if (!a) { vista.innerHTML = '<p class="vacio">Este artículo ya no existe.</p>'; return; }
  const mio = a.dueno === E.yo.id;
  const esFav = fav.length > 0;
  const enEspera = esperas.some(e => e.usuario === E.yo.id);
  const posEspera = esperas.findIndex(e => e.usuario === E.yo.id) + 1;
  const activa = ops.find(o => ['reservada', 'en_curso'].includes(o.estado));
  const miPeticion = ops.find(o => o.receptor === E.yo.id && ['pedida', 'reservada', 'en_curso'].includes(o.estado));
  const libres = E.yo.creditos - E.yo.retenidos;
  const prioridadOtro = esperas.some(e => e.usuario !== E.yo.id && e.prioridad_hasta && new Date(e.prioridad_hasta) > new Date());

  let datos = `<dl class="datos">`;
  if (a.categoria === 'puzzle') {
    if (a.marca) datos += `<dt>Marca</dt><dd>${esc(a.marca)}</dd>`;
    if (a.piezas) datos += `<dt>Piezas</dt><dd>${a.piezas}</dd>`;
    if (a.estado_puzzle) datos += `<dt>Puzzle</dt><dd>${esc(a.estado_puzzle)}</dd>`;
    if (a.estado_caja) datos += `<dt>Caja</dt><dd>${esc(a.estado_caja)}</dd>`;
    datos += `<dt>Piezas completas</dt><dd>${a.faltan_piezas ? 'Faltan piezas' : 'Sí'}</dd>`;
    if (a.en_plancha) datos += `<dt>Devolución</dt><dd>Se devuelve montado en la plancha (forro)</dd>`;
  } else {
    if (a.autor) datos += `<dt>Autor</dt><dd>${esc(a.autor)}</dd>`;
    if (a.editorial) datos += `<dt>Editorial</dt><dd>${esc(a.editorial)}</dd>`;
    if (a.idioma) datos += `<dt>Idioma</dt><dd>${esc(a.idioma)}</dd>`;
    if (a.estado_libro) datos += `<dt>Estado</dt><dd>${esc(a.estado_libro)}</dd>`;
  }
  datos += `<dt>Prestado</dt><dd>${a.veces_prestado} ${a.veces_prestado === 1 ? 'vez' : 'veces'}</dd>`;
  if (a.veces_cambiado) datos += `<dt>Cambios de dueño</dt><dd>${a.veces_cambiado}</dd>`;
  datos += `</dl>`;

  let acciones = '';
  if (mio) {
    acciones = `<div class="botones">
      <a class="boton secundario" href="#/editar/${a.id}">Editar</a>
      ${a.estado === 'disponible' ? `<button class="boton discreto" data-est="pausado">Pausar</button>` : ''}
      ${['pausado', 'retirado'].includes(a.estado) ? `<button class="boton discreto" data-est="disponible">Volver a ofrecerlo</button>` : ''}
      ${['disponible', 'pausado'].includes(a.estado) ? `<button class="boton peligro" data-est="retirado">Retirar</button>` : ''}
    </div>`;
    if (activa) acciones += `<p class="ayuda">${activa.estado === 'reservada' ? 'Reservado para' : 'Lo tiene'} ${esc(activa.rec?.nombre)}${activa.vence ? `, vuelve el ${fecha(activa.vence)}` : ''}. Gestiónalo en <a href="#/prestamos">Préstamos</a>.</p>`;
  } else if (miPeticion) {
    acciones = `<div class="tarjeta">Tu petición está <b>${ESTADO_OP[miPeticion.estado].toLowerCase()}</b>. <a href="#/prestamos">Ver en Préstamos</a></div>`;
  } else if (a.estado === 'disponible') {
    if (prioridadOtro) {
      acciones = `<p class="ayuda">Otro vecino de la lista de espera tiene prioridad unas horas para pedirlo.</p>`;
    } else {
      acciones = `<div class="botones">`;
      if (a.operaciones.includes('prestamo')) acciones += `<button class="boton" data-pedir="prestamo" ${libres < 1 ? 'disabled' : ''}>Pedir prestado</button>`;
      if (a.operaciones.includes('cesion')) acciones += `<button class="boton ${a.operaciones.includes('prestamo') ? 'secundario' : ''}" data-pedir="cesion" ${libres < 2 ? 'disabled' : ''}>Quedármelo (2 créditos)</button>`;
      if (a.operaciones.includes('intercambio')) acciones += `<button class="boton secundario" data-pedir="intercambio">Proponer intercambio</button>`;
      acciones += `</div>`;
      if (a.operaciones.includes('prestamo')) acciones += `<p class="ayuda">Préstamo: se retiene 1 crédito como fianza y lo devuelves en 21 días; entonces el crédito pasa al dueño.</p>`;
      if (a.operaciones.includes('cesion')) acciones += `<p class="ayuda">Para ti: te lo quedas para siempre y pagas 2 créditos cuando te lo entregan.</p>`;
      if (a.operaciones.includes('intercambio')) acciones += `<p class="ayuda">Intercambio: cada uno se queda el artículo del otro; no se mueven créditos.</p>`;
      if (libres < 2 && !a.operaciones.every(o => o === 'intercambio')) acciones += `<p class="error">Tienes ${libres} crédito${libres === 1 ? '' : 's'} libre${libres === 1 ? '' : 's'}. Presta algo para ganar más.</p>`;
    }
  } else if (['reservado', 'prestado'].includes(a.estado)) {
    acciones = `<div class="botones"><button class="boton ${enEspera ? 'discreto' : ''}" id="b-espera">${enEspera ? `Salir de la lista de espera (vas ${posEspera}º)` : 'Apuntarme a la lista de espera'}</button></div>
      <p class="ayuda">${activa?.vence ? `Vuelve aproximadamente el ${fecha(activa.vence)}. ` : ''}Al quedar libre, el primero de la lista recibe un aviso y tiene 48 horas de prioridad. ${esperas.length ? `En espera: ${esperas.length}.` : ''}</p>`;
  } else {
    acciones = `<p class="ayuda">El dueño lo tiene en pausa ahora mismo.</p>`;
  }

  const historial = ops.filter(o => ['en_curso', 'cerrada', 'no_devuelto'].includes(o.estado));
  vista.innerHTML = `
    <div class="galeria">${a.fotos.length ? a.fotos.map((f, i) => `<button type="button" data-foto="${i}" aria-label="Ampliar foto ${i + 1} de ${a.fotos.length}"><img src="${esc(f)}" alt=""><span class="lupa">${ICONO_LUPA}</span></button>`).join('') : `<div class="vacia">Sin foto</div>`}</div>
    <div class="fila" style="margin-top:.8rem">
      <h1 class="crece" style="margin:0">${esc(a.titulo)}</h1>
      ${mio ? '' : `<button class="corazon ${esFav ? 'si' : ''}" id="b-fav" style="position:static" aria-label="Favorito">${ICONO_CORAZON}</button>`}
    </div>
    <p>${badge(a.estado)} ${a.operaciones.map(o => `<span class="chip">${NOMBRE_OP[o]}</span>`).join('')} ${estrellas(a) ? `<span class="tenue">${estrellas(a)} (${a.estrellas_n})</span>` : ''}</p>
    ${a.oculto && mio ? `<div class="tarjeta"><b>Oculto por moderación.</b> Nadie más lo ve en el catálogo.${a.motivo_oculto ? ` Motivo: ${esc(a.motivo_oculto)}` : ''}
      <div class="botones"><button class="boton secundario peque" id="b-reclamar-art">Reclamar</button></div></div>` : ''}
    ${acciones}
    ${a.descripcion ? `<p style="white-space:pre-wrap">${esc(a.descripcion)}</p>` : ''}
    ${datos}
    <h2>Dueño</h2>
    <div class="tarjeta fila">
      <div class="crece"><a href="#/perfil/${a.dueno}"><b>${esc(a.dueno_p.nombre)}</b></a><br><small>${esc(a.dueno_p.pueblo)} · ${a.dueno_p.positivos} 👍 · ${a.dueno_p.negativos} 👎</small></div>
      ${mio ? '' : `<button class="boton secundario peque" id="b-escribir">Escribir</button>`}
    </div>
    ${mio ? '' : `<p class="ayuda"><a href="#" id="b-denunciar">Denunciar este artículo</a></p>`}
    <h2>Valoraciones del artículo</h2>
    ${vals.length ? `<ul class="lista">${vals.map(v => `<li>${'★'.repeat(v.estrellas)}${'☆'.repeat(5 - v.estrellas)} · <b>${esc(v.u?.nombre)}</b><br>${esc(v.comentario)}</li>`).join('')}</ul>` : '<p class="tenue">Todavía sin valoraciones.</p>'}
    <h2>Historial</h2>
    <ul class="lista">
      ${props.map(p => `<li>Dueño: <b>${esc(p.u?.nombre)}</b> <small>desde ${fecha(p.desde)}${p.hasta ? ' hasta ' + fecha(p.hasta) : ''}</small></li>`).join('')}
      ${historial.map(o => `<li>${NOMBRE_OP[o.tipo]} a <b>${esc(o.rec?.nombre)}</b> <small>${fecha(o.entregada_en || o.pedida_en)}${o.devuelta_en ? ' → ' + fecha(o.devuelta_en) : ''} · ${ESTADO_OP[o.estado]}${o.completo === false ? ' · faltaban piezas' : ''}${o.nota_devolucion ? ' · ' + esc(o.nota_devolucion) : ''}</small></li>`).join('')}
    </ul>`;

  $$('[data-foto]').forEach(b => b.onclick = () => abrirVisor(a.fotos, +b.dataset.foto));
  $$('[data-est]').forEach(b => b.onclick = async () => {
    const est = b.dataset.est;
    if (est === 'retirado' && !confirm('¿Retirar el artículo? Dejará de verse en el catálogo. Puedes volver a ofrecerlo luego.')) return;
    try { await rpc('cambiar_estado_articulo', { p_id: a.id, p_estado: est }); aviso('Hecho'); pantallaArticulo(a.id); } catch (e) { fallo(e); }
  });
  $$('[data-pedir]').forEach(b => b.onclick = () => pedir(a, b.dataset.pedir));
  const be = $('#b-espera');
  if (be) be.onclick = async () => {
    try { await rpc('apuntarse_espera', { p_articulo: a.id, p_apuntar: !enEspera }); aviso(enEspera ? 'Has salido de la lista' : 'Te avisaremos cuando quede libre'); pantallaArticulo(a.id); } catch (e) { fallo(e); }
  };
  const bf = $('#b-fav');
  if (bf) bf.onclick = async () => {
    try { await alternarFavorito(a.id, esFav); pantallaArticulo(a.id); } catch (e) { fallo(e); }
  };
  const bw = $('#b-escribir');
  if (bw) bw.onclick = async () => {
    try { const c = await rpc('abrir_conversacion', { p_otro: a.dueno, p_articulo: a.id }); location.hash = '#/chat/' + c; } catch (e) { fallo(e); }
  };
  const bd = $('#b-denunciar');
  if (bd) bd.onclick = ev => { ev.preventDefault(); denunciar('articulo', a.id, a.titulo); };
  const brA = $('#b-reclamar-art');
  if (brA) brA.onclick = () => dialogoReclamar(a.id, a.titulo);
}

// Visor de fotos a pantalla completa. Pellizco, doble toque o rueda para ampliar; con la
// foto ampliada se arrastra para recorrerla y sin ampliar se desliza para pasar a otra.
// Se cierra con la X, con Escape o con el botón Atrás del móvil.
function abrirVisor(fotos, inicio) {
  const MAX = 5, varias = fotos.length > 1;
  const flecha = d => `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const capa = document.createElement('dialog');
  capa.className = 'visor';
  capa.setAttribute('aria-label', 'Foto ampliada');
  capa.innerHTML = `<div class="visor-zona"><img alt=""></div>
    <button type="button" class="visor-cerrar" aria-label="Cerrar">${flecha('M6 6l12 12M18 6L6 18')}</button>
    ${varias ? `<button type="button" class="visor-ant" aria-label="Foto anterior">${flecha('M15 5l-7 7 7 7')}</button>
    <button type="button" class="visor-sig" aria-label="Foto siguiente">${flecha('M9 5l7 7-7 7')}</button>
    <span class="visor-cuenta" role="status"></span>` : ''}`;
  const zona = $('.visor-zona', capa), img = $('img', capa);
  let i = inicio, k = 1, x = 0, y = 0; // foto actual, aumento y desplazamiento desde el centro

  const pintar = () => { img.style.transform = `translate(${x}px, ${y}px) scale(${k})`; };
  // No deja arrastrar la foto más allá de sus bordes
  const limitar = () => {
    const W = zona.clientWidth, H = zona.clientHeight;
    const r = Math.min(W / (img.naturalWidth || W), H / (img.naturalHeight || H));
    const mx = Math.max(0, ((img.naturalWidth || W) * r * k - W) / 2);
    const my = Math.max(0, ((img.naturalHeight || H) * r * k - H) / 2);
    x = Math.max(-mx, Math.min(mx, x)); y = Math.max(-my, Math.min(my, y));
  };
  // Amplía dejando quieto el punto (px, py) que se está tocando
  const ampliar = (nuevo, px = 0, py = 0) => {
    nuevo = Math.max(1, Math.min(MAX, nuevo));
    x = px - (px - x) * nuevo / k; y = py - (py - y) * nuevo / k; k = nuevo;
    limitar(); pintar();
  };
  const ver = n => {
    i = Math.max(0, Math.min(fotos.length - 1, n));
    k = 1; x = 0; y = 0; pintar();
    img.alt = ''; img.src = fotos[i];
    if (varias) {
      $('.visor-ant', capa).hidden = i === 0;
      $('.visor-sig', capa).hidden = i === fotos.length - 1;
      $('.visor-cuenta', capa).textContent = `${i + 1} de ${fotos.length}`;
    }
  };

  const dedos = new Map();
  let pellizco = null, gesto = null, toque = null;
  const punto = ev => {
    const c = zona.getBoundingClientRect();
    return { x: ev.clientX - c.left - c.width / 2, y: ev.clientY - c.top - c.height / 2 };
  };
  const medir = () => {
    const [a, b] = [...dedos.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  zona.onpointerdown = ev => {
    if (ev.button || dedos.size === 2) return;
    zona.setPointerCapture(ev.pointerId);
    const p = punto(ev);
    dedos.set(ev.pointerId, p);
    if (dedos.size === 1) gesto = { x: p.x, y: p.y, movido: false, varios: false };
    else { gesto.varios = true; pellizco = medir(); if (k === 1) x = 0; }
  };
  zona.onpointermove = ev => {
    const antes = dedos.get(ev.pointerId);
    if (!antes) return;
    const p = punto(ev);
    dedos.set(ev.pointerId, p);
    if (dedos.size === 2) {
      const m = medir();
      x += m.x - pellizco.x; y += m.y - pellizco.y;
      ampliar(k * m.d / pellizco.d, m.x, m.y);
      pellizco = m;
      return;
    }
    if (Math.hypot(p.x - gesto.x, p.y - gesto.y) > 10) gesto.movido = true;
    if (k > 1) { x += p.x - antes.x; y += p.y - antes.y; limitar(); pintar(); }
    else if (varias && gesto.movido && !gesto.varios) { x = p.x - gesto.x; pintar(); }
  };
  zona.onpointerup = zona.onpointercancel = ev => {
    if (!dedos.delete(ev.pointerId)) return;
    pellizco = null;
    if (dedos.size) return;
    const p = punto(ev), dx = p.x - gesto.x, dy = p.y - gesto.y;
    const cancelado = ev.type === 'pointercancel';
    if (k === 1) {
      const pasar = !cancelado && !gesto.varios && varias && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy);
      const n = i + (dx < 0 ? 1 : -1);
      if (pasar && fotos[n]) { toque = null; ver(n); return; }
      x = 0; y = 0; pintar();
    }
    if (cancelado || gesto.movido || gesto.varios) { toque = null; return; }
    if (toque && ev.timeStamp - toque.t < 350 && Math.hypot(p.x - toque.x, p.y - toque.y) < 40) {
      toque = null;
      ampliar(k > 1 ? 1 : 2.5, p.x, p.y);
    } else toque = { t: ev.timeStamp, x: p.x, y: p.y };
  };
  zona.addEventListener('wheel', ev => {
    ev.preventDefault();
    const p = punto(ev);
    ampliar(k * Math.exp(-ev.deltaY / 400), p.x, p.y);
  }, { passive: false });

  // Al abrir se añade un paso al historial para que Atrás cierre el visor y no la ficha
  let cerrando = false;
  const cerrar = () => { if (!cerrando) { cerrando = true; history.back(); } };
  const alGirar = () => { limitar(); pintar(); };
  const quitar = () => {
    cerrando = true;
    window.removeEventListener('popstate', quitar);
    window.removeEventListener('resize', alGirar);
    capa.close(); capa.remove();
  };
  capa.addEventListener('cancel', ev => { ev.preventDefault(); cerrar(); });
  capa.addEventListener('close', cerrar);
  capa.addEventListener('keydown', ev => {
    if (ev.key === 'ArrowLeft') ver(i - 1);
    else if (ev.key === 'ArrowRight') ver(i + 1);
    else if (ev.key === '+') ampliar(k * 1.5);
    else if (ev.key === '-') ampliar(k / 1.5);
  });
  $('.visor-cerrar', capa).onclick = cerrar;
  if (varias) {
    $('.visor-ant', capa).onclick = () => ver(i - 1);
    $('.visor-sig', capa).onclick = () => ver(i + 1);
  }
  img.onerror = () => { img.alt = 'No se ha podido cargar la foto'; };
  window.addEventListener('resize', alGirar);
  document.body.appendChild(capa);
  capa.showModal();
  history.pushState({ visor: true }, '');
  window.addEventListener('popstate', quitar);
  ver(inicio);
}

async function pedir(a, tipo) {
  let cambio = null;
  if (tipo === 'intercambio') {
    const mios = await q(sb.from('articulos').select('id,titulo').eq('dueno', E.yo.id).eq('estado', 'disponible').order('titulo'));
    if (!mios.length) { aviso('Necesitas tener publicado algún artículo disponible para ofrecerlo a cambio', 4500); return; }
    cambio = await elegir('¿Qué ofreces a cambio?', mios.map(m => ({ valor: m.id, texto: m.titulo })));
    if (!cambio) return;
  } else {
    const txt = tipo === 'prestamo'
      ? `Pedir «${a.titulo}» prestado.\nSe retiene 1 crédito como fianza hasta que lo devuelvas.`
      : `Quedarte «${a.titulo}» para siempre.\nSe retienen 2 créditos y pasan al dueño cuando te lo entregue.`;
    if (!confirm(txt)) return;
  }
  try {
    await rpc('pedir', { p_articulo: a.id, p_tipo: tipo, p_articulo_cambio: cambio });
    await recargarYo();
    aviso('Petición enviada. El dueño la verá en sus avisos.');
    const c = await rpc('abrir_conversacion', { p_otro: a.dueno, p_articulo: a.id }).catch(() => null);
    location.hash = c ? '#/chat/' + c : '#/prestamos';
  } catch (e) { fallo(e); }
}

// pequeño selector en una hoja modal
function elegir(titulo, opciones) {
  return new Promise(res => {
    const capa = document.createElement('div');
    capa.style.cssText = 'position:fixed;inset:0;background:rgba(46,46,46,.35);z-index:60;display:flex;align-items:flex-end;justify-content:center';
    capa.innerHTML = `<div class="tarjeta" style="width:100%;max-width:520px;margin:0;border-radius:14px 14px 0 0;max-height:75vh;overflow:auto;padding-bottom:calc(1rem + env(safe-area-inset-bottom))">
      <h2 style="margin-top:0">${esc(titulo)}</h2>
      <ul class="lista">${opciones.map((o, i) => `<li><button class="boton discreto ancho" data-i="${i}">${esc(o.texto)}</button></li>`).join('')}</ul>
      <button class="boton secundario ancho" data-x style="margin-top:.6rem">Cancelar</button></div>`;
    document.body.appendChild(capa);
    capa.onclick = ev => {
      const b = ev.target.closest('button');
      if (ev.target === capa || (b && b.hasAttribute('data-x'))) { capa.remove(); res(null); }
      else if (b && b.dataset.i) { capa.remove(); res(opciones[+b.dataset.i].valor); }
    };
  });
}

/* ---------- publicar / editar ---------- */
async function pantallaPublicar(id) {
  let a = { categoria: 'puzzle', titulo: '', descripcion: '', fotos: [], operaciones: ['prestamo'], faltan_piezas: false, en_plancha: false };
  if (id) {
    a = await q(sb.from('articulos').select('*').eq('id', id).single());
    if (a.dueno !== E.yo.id) { vista.innerHTML = '<p class="vacio">Solo el dueño puede editarlo.</p>'; return; }
  }
  let fotos = [...a.fotos];
  const sel = (nombre, valores, actual) => `<select name="${nombre}"><option value="">—</option>${valores.map(v => `<option ${v === actual ? 'selected' : ''}>${v}</option>`).join('')}</select>`;
  const ESTADOS = ['Nuevo', 'Como nuevo', 'Bueno', 'Usado', 'Con desgaste'];
  vista.innerHTML = `
    <h1>${id ? 'Editar artículo' : 'Publicar un artículo'}</h1>
    <form id="f-pub">
      <label>Fotos (hasta 4)</label>
      <div class="fotos-subidas" id="fotos"></div>
      <input type="file" id="camara" accept="image/*" capture="environment" hidden>
      <input type="file" id="archivo" accept="image/*" hidden multiple>
      <div class="botones" id="b-fotos">
        <button type="button" class="boton secundario" id="b-camara">Hacer foto</button>
        <button type="button" class="boton discreto" id="b-foto">De la galería</button>
      </div>
      <label>Categoría</label>
      <div class="segmentos">
        <label><input type="radio" name="categoria" value="puzzle" ${a.categoria === 'puzzle' ? 'checked' : ''} ${id ? 'disabled' : ''}><span>Puzzle</span></label>
        <label><input type="radio" name="categoria" value="libro" ${a.categoria === 'libro' ? 'checked' : ''} ${id ? 'disabled' : ''}><span>Libro</span></label>
      </div>
      <label>Título</label><input type="text" name="titulo" maxlength="120" required value="${esc(a.titulo)}">
      <div id="campos-puzzle">
        <label>Marca</label><input type="text" name="marca" value="${esc(a.marca || '')}">
        <label>Número de piezas</label><input type="number" name="piezas" min="1" inputmode="numeric" value="${a.piezas || ''}">
        <label>Estado del puzzle</label>${sel('estado_puzzle', ESTADOS, a.estado_puzzle)}
        <label>Estado de la caja</label>${sel('estado_caja', ESTADOS, a.estado_caja)}
        <label class="check"><input type="checkbox" name="faltan_piezas" ${a.faltan_piezas ? 'checked' : ''}> Faltan piezas</label>
        <label class="check"><input type="checkbox" name="en_plancha" ${a.en_plancha ? 'checked' : ''}> Se devuelve montado en la plancha (forro)</label>
      </div>
      <div id="campos-libro">
        <label>ISBN (código de barras de la contraportada)</label>
        <div class="fila">
          <input type="text" id="isbn" inputmode="numeric" placeholder="978…" class="crece">
          <button type="button" class="boton secundario peque" id="b-isbn-foto">Escanear</button>
          <button type="button" class="boton discreto peque" id="b-isbn">Buscar</button>
        </div>
        <input type="file" id="isbn-camara" accept="image/*" capture="environment" hidden>
        <p class="ayuda" id="isbn-ayuda">Rellena título, autor, editorial e idioma automáticamente.</p>
        <label>Autor</label><input type="text" name="autor" value="${esc(a.autor || '')}">
        <label>Editorial</label><input type="text" name="editorial" value="${esc(a.editorial || '')}">
        <label>Idioma</label>${sel('idioma', ['Castellano', 'Euskera', 'Catalán', 'Gallego', 'Inglés', 'Francés', 'Otro'], a.idioma)}
        <label>Estado</label>${sel('estado_libro', ESTADOS, a.estado_libro)}
      </div>
      <label>Descripción (opcional)</label><textarea name="descripcion" maxlength="1000">${esc(a.descripcion)}</textarea>
      <label>Qué aceptas</label>
      <label class="check"><input type="checkbox" name="op" value="prestamo" ${a.operaciones.includes('prestamo') ? 'checked' : ''}> Préstamo: devolución en 21 días (ganas 1 crédito)</label>
      <label class="check"><input type="checkbox" name="op" value="cesion" ${a.operaciones.includes('cesion') ? 'checked' : ''}> Para ti: quédatelo por 2 créditos (no vuelve; ganas 2)</label>
      <label class="check"><input type="checkbox" name="op" value="intercambio" ${a.operaciones.includes('intercambio') ? 'checked' : ''}> Intercambio: por otro artículo, mutuo (sin créditos)</label>
      <p class="error" hidden></p>
      <div class="botones"><button class="boton ancho">${id ? 'Guardar cambios' : 'Publicar'}</button></div>
    </form>`;
  const f = $('#f-pub');
  const verCampos = () => {
    const cat = f.querySelector('input[name=categoria]:checked').value;
    $('#campos-puzzle').hidden = cat !== 'puzzle'; $('#campos-libro').hidden = cat !== 'libro';
  };
  $$('input[name=categoria]', f).forEach(r => r.onchange = verCampos); verCampos();
  const ayudaIsbn = t => { $('#isbn-ayuda').textContent = t; };
  const buscarIsbn = async () => {
    const isbn = $('#isbn').value.replace(/[^0-9Xx]/g, '');
    if (isbn.length !== 10 && isbn.length !== 13) { ayudaIsbn('El ISBN tiene 10 o 13 cifras.'); return; }
    ayudaIsbn('Buscando…');
    try {
      const d = await datosLibro(isbn);
      if (!d) { ayudaIsbn('No lo encuentro. Rellena los datos a mano.'); return; }
      if (d.titulo && !f.titulo.value.trim()) f.titulo.value = d.titulo;
      if (d.autor) f.autor.value = d.autor;
      if (d.editorial) f.editorial.value = d.editorial;
      if (d.idioma) f.idioma.value = d.idioma;
      ayudaIsbn('Datos rellenados. Revísalos antes de publicar.');
    } catch (e) { ayudaIsbn('No se pudo buscar ahora. Rellena los datos a mano.'); }
  };
  $('#b-isbn').onclick = buscarIsbn;
  $('#b-isbn-foto').onclick = () => {
    if (!('BarcodeDetector' in window)) { ayudaIsbn('Este móvil no lee códigos de barras desde la app; escribe el ISBN y pulsa Buscar.'); $('#isbn').focus(); return; }
    $('#isbn-camara').click();
  };
  $('#isbn-camara').onchange = async ev => {
    const ar = ev.target.files[0]; ev.target.value = '';
    if (!ar) return;
    ayudaIsbn('Leyendo el código…');
    try {
      const bmp = await createImageBitmap(ar);
      const cods = await new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a'] }).detect(bmp);
      const c = cods.find(x => /^97[89]/.test(x.rawValue)) || cods[0];
      if (!c) { ayudaIsbn('No veo el código. Haz la foto más cerca y recta, o escribe el ISBN.'); return; }
      $('#isbn').value = c.rawValue;
      buscarIsbn();
    } catch (e) { ayudaIsbn('No se pudo leer. Escribe el ISBN y pulsa Buscar.'); }
  };
  const pintarFotos = () => {
    $('#fotos').innerHTML = fotos.map((u, i) => `<div class="mini"><img src="${esc(u)}" alt=""><button type="button" data-q="${i}" aria-label="Quitar">×</button></div>`).join('');
    $$('[data-q]').forEach(b => b.onclick = () => { fotos.splice(+b.dataset.q, 1); pintarFotos(); });
    $('#b-fotos').hidden = fotos.length >= 4;
  };
  pintarFotos();
  $('#b-foto').onclick = () => $('#archivo').click();
  $('#b-camara').onclick = () => $('#camara').click();
  $('#camara').onchange = $('#archivo').onchange = async ev => {
    const archivos = Array.from(ev.target.files).slice(0, 4 - fotos.length);
    ev.target.value = '';
    for (const ar of archivos) {
      try {
        aviso('Subiendo foto…', 10000);
        fotos.push(await subirFoto(ar));
        pintarFotos();
        aviso('Foto subida', 1500);
      } catch (e) { fallo(e); }
    }
  };
  f.onsubmit = async ev => {
    ev.preventDefault();
    const err = $('.error', f), btn = $('.botones button', f);
    err.hidden = true;
    const ops = $$('input[name=op]:checked', f).map(x => x.value);
    if (!ops.length) { err.textContent = 'Marca al menos una operación'; err.hidden = false; return; }
    const cat = f.querySelector('input[name=categoria]:checked').value;
    const datos = {
      categoria: cat, titulo: f.titulo.value.trim(), descripcion: f.descripcion.value.trim(), fotos, operaciones: ops,
      marca: cat === 'puzzle' ? f.marca.value.trim() : '', piezas: cat === 'puzzle' ? f.piezas.value : '',
      estado_puzzle: cat === 'puzzle' ? f.estado_puzzle.value : '', estado_caja: cat === 'puzzle' ? f.estado_caja.value : '',
      faltan_piezas: cat === 'puzzle' && f.faltan_piezas.checked, en_plancha: cat === 'puzzle' && f.en_plancha.checked,
      autor: cat === 'libro' ? f.autor.value.trim() : '', editorial: cat === 'libro' ? f.editorial.value.trim() : '',
      idioma: cat === 'libro' ? f.idioma.value : '', estado_libro: cat === 'libro' ? f.estado_libro.value : '',
    };
    btn.disabled = true;
    try {
      let nuevo = id;
      if (id) await rpc('editar_articulo', { p_id: id, p: datos });
      else nuevo = await rpc('publicar_articulo', { p: datos });
      cacheCatalogo = null;
      aviso(id ? 'Cambios guardados' : 'Publicado');
      location.hash = '#/articulo/' + nuevo;
    } catch (e) { err.textContent = traducir(e.message); err.hidden = false; }
    finally { btn.disabled = false; }
  };
}

// Busca un libro por ISBN en Google Books y, si no está, en Open Library (ambos gratis)
const IDIOMAS = { es: 'Castellano', spa: 'Castellano', eu: 'Euskera', baq: 'Euskera', eus: 'Euskera', ca: 'Catalán', cat: 'Catalán',
  gl: 'Gallego', glg: 'Gallego', en: 'Inglés', eng: 'Inglés', fr: 'Francés', fre: 'Francés', fra: 'Francés' };
async function datosLibro(isbn) {
  try {
    const r = await fetch('https://www.googleapis.com/books/v1/volumes?q=isbn:' + isbn);
    const j = await r.json();
    const v = j.items && j.items[0] && j.items[0].volumeInfo;
    if (v) return {
      titulo: [v.title, v.subtitle].filter(Boolean).join(': '), autor: (v.authors || []).join(', '),
      editorial: v.publisher || '', idioma: v.language ? (IDIOMAS[v.language] || 'Otro') : '',
    };
  } catch (e) { /* probamos la otra */ }
  const r = await fetch(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
  const j = await r.json();
  const v = j['ISBN:' + isbn];
  if (!v) return null;
  return {
    titulo: v.title || '', autor: (v.authors || []).map(x => x.name).join(', '),
    editorial: (v.publishers || []).map(x => x.name).join(', '), idioma: '',
  };
}

// Reduce la foto en el móvil (lado mayor 1280 px, ~200 KB) y la sube a Supabase
async function subirFoto(archivo) {
  const img = await new Promise((res, rej) => {
    const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('No se pudo leer la imagen'));
    i.src = URL.createObjectURL(archivo);
  });
  const max = 1280, k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(img.src);
  let calidad = 0.8, blob;
  do {
    blob = await new Promise(r => c.toBlob(r, 'image/jpeg', calidad));
    calidad -= 0.1;
  } while (blob.size > 230000 && calidad > 0.35);
  const ruta = `${E.yo.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
  const { error } = await sb.storage.from('fotos').upload(ruta, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
  if (error) throw error;
  return sb.storage.from('fotos').getPublicUrl(ruta).data.publicUrl;
}

/* ---------- préstamos ---------- */
async function pantallaPrestamos() {
  if (ruta()[0] !== 'prestamos') return;
  const sel = '*, art:articulos!operaciones_articulo_fkey(id,titulo,fotos,categoria,en_plancha), cambio:articulos!operaciones_articulo_cambio_fkey(id,titulo), due:perfiles!operaciones_dueno_fkey(id,nombre), rec:perfiles!operaciones_receptor_fkey(id,nombre)';
  const [ops, misVals, misArts] = await Promise.all([
    q(sb.from('operaciones').select(sel).or(`dueno.eq.${E.yo.id},receptor.eq.${E.yo.id}`).order('pedida_en', { ascending: false }).limit(300)),
    q(sb.from('val_usuarios').select('operacion').eq('autor', E.yo.id)),
    q(sb.from('articulos').select('id,titulo,estado,categoria,fotos,piezas,autor').eq('dueno', E.yo.id).order('creado', { ascending: false })),
  ]);
  if (ruta()[0] !== 'prestamos') return;
  const valoradas = new Set(misVals.map(v => v.operacion));
  const yo = E.yo.id;
  const recibidas = ops.filter(o => o.dueno === yo && o.estado === 'pedida');
  const tengo = ops.filter(o => o.receptor === yo && ['reservada', 'en_curso'].includes(o.estado));
  const fuera = ops.filter(o => o.dueno === yo && ['reservada', 'en_curso'].includes(o.estado));
  const ampliaciones = fuera.filter(o => o.estado === 'en_curso' && o.ampliacion === 'pedida');
  const enviadas = ops.filter(o => o.receptor === yo && o.estado === 'pedida');
  const porValorar = ops.filter(o => ['cerrada', 'no_devuelto'].includes(o.estado) && !valoradas.has(o.id));
  const pasadas = ops.filter(o => ['cerrada', 'no_devuelto', 'cancelada', 'rechazada', 'caducada'].includes(o.estado));

  const tarjeta = (o, botones, extra = '') => {
    const soyDueno = o.dueno === yo, otro = soyDueno ? o.rec : o.due;
    return `<div class="tarjeta">
      <div class="fila">
        ${foto(o.art) ? `<img src="${esc(foto(o.art))}" alt="" style="width:56px;height:56px;object-fit:cover;border-radius:8px">` : ''}
        <div class="crece">
          <a href="#/articulo/${o.articulo}"><b>${esc(o.art?.titulo)}</b></a><br>
          <small>${NOMBRE_OP[o.tipo]} · ${soyDueno ? 'a' : 'de'} <a href="#/perfil/${otro?.id}">${esc(otro?.nombre)}</a> · ${ESTADO_OP[o.estado]}</small>
          ${o.tipo === 'intercambio' && o.cambio ? `<br><small>A cambio de «${esc(o.cambio.titulo)}»</small>` : ''}
        </div>
      </div>
      ${extra}
      <div class="botones">${botones}<button class="boton discreto peque" data-chat="${o.id}" data-otro="${otro?.id}" data-art="${o.articulo}">Chat</button></div>
    </div>`;
  };
  const plazo = o => {
    if (o.estado !== 'en_curso' || !o.vence) return o.estado === 'reservada' ? `<p class="ayuda">Reservado desde el ${fecha(o.aceptada_en)}. Caduca a los 7 días si no hay entrega.</p>` : '';
    const d = diasHasta(o.vence);
    return `<p class="ayuda">${d > 0 ? `Quedan ${d} días (vence el ${fecha(o.vence)})` : d === 0 ? 'Vence hoy' : `Venció hace ${-d} días`}${o.ampliada ? ' · ampliado' : ''}</p>`;
  };
  // Fecha a la que pasaría el préstamo si el dueño acepta (si ya venció, cuenta desde hoy; igual que en el servidor)
  const fechaAmpliada = o => {
    const d = new Date(); d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + Math.max(diasHasta(o.vence), 0) + 21);
    return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  };
  const notaAmpliacion = o => {
    if (o.estado !== 'en_curso' || !o.ampliacion) return '';
    const mio = o.dueno === yo;
    if (o.ampliacion === 'pedida') return `<p class="ayuda">${mio ? 'Te ha pedido 21 días más. Responde arriba, en «Peticiones para ti».' : `Has pedido 21 días más. Falta que ${esc(o.due?.nombre)} lo confirme; hasta entonces la fecha no cambia.`}</p>`;
    return `<p class="ayuda">${mio ? 'No has aceptado ampliarlo.' : `${esc(o.due?.nombre)} no ha aceptado ampliarlo.`}</p>`;
  };
  const botonEntrega = o => {
    if (o.estado !== 'reservada') return '';
    if (!o.entrega_marcada_por) return `<button class="boton peque" data-acc="entregado" data-op="${o.id}">Marcar entregado</button>`;
    if (o.entrega_marcada_por === yo) return `<span class="ayuda">Esperando a que la otra persona confirme la entrega</span>`;
    return `<button class="boton peque" data-acc="entregado" data-op="${o.id}">Confirmar entrega</button>`;
  };

  let html = `<h1>Préstamos</h1>`;
  if (recibidas.length || ampliaciones.length) html += `<h2>Peticiones para ti</h2>` + ampliaciones.map(o => tarjeta(o,
    `<button class="boton peque" data-acc="ampliar-si" data-op="${o.id}">Aceptar</button><button class="boton peligro peque" data-acc="ampliar-no" data-op="${o.id}">Rechazar</button>`,
    `<p><b>Pide 21 días más.</b> Ahora vence el ${fecha(o.vence)}; si aceptas, pasa al ${fechaAmpliada(o)}.</p>`)).join('') + recibidas.map(o => tarjeta(o,
    `<button class="boton peque" data-acc="aceptar" data-op="${o.id}">Aceptar</button><button class="boton peligro peque" data-acc="rechazar" data-op="${o.id}">Rechazar</button>`)).join('');
  if (porValorar.length) html += `<h2>Por valorar</h2>` + porValorar.map(o => tarjeta(o, `<button class="boton peque" data-acc="valorar" data-op="${o.id}">Valorar</button>`)).join('');
  html += `<h2>De otros</h2>` + (tengo.length ? tengo.map(o => tarjeta(o,
    botonEntrega(o) +
    (o.estado === 'en_curso' && o.tipo === 'prestamo' && !o.ampliada && !o.ampliacion ? `<button class="boton secundario peque" data-acc="ampliar" data-op="${o.id}">Pedir 21 días más</button>` : '') +
    (o.estado === 'reservada' ? `<button class="boton peligro peque" data-acc="cancelar" data-op="${o.id}">Cancelar</button>` : ''),
    plazo(o) + notaAmpliacion(o) + (o.art?.en_plancha && o.estado === 'en_curso' ? '<p class="ayuda">Recuerda devolverlo montado en la plancha (forro).</p>' : ''))).join('') : '<p class="tenue">Nada ahora mismo.</p>');
  html += `<h2>Lo mío fuera</h2>` + (fuera.length ? fuera.map(o => tarjeta(o,
    botonEntrega(o) +
    (o.estado === 'en_curso' ? `<button class="boton peque" data-acc="devuelto" data-op="${o.id}" data-puzzle="${o.art?.categoria === 'puzzle' ? 1 : ''}">Confirmar devolución</button>` : '') +
    (o.estado === 'en_curso' && diasHasta(o.vence) < 0 ? `<button class="boton peligro peque" data-acc="nodevuelto" data-op="${o.id}">No devuelto</button>` : ''),
    plazo(o) + notaAmpliacion(o))).join('') : '<p class="tenue">Nada prestado ni reservado.</p>');
  const filaArt = a => `<a class="tarjeta fila" href="#/articulo/${a.id}" style="color:inherit">
      ${foto(a) ? `<img src="${esc(foto(a))}" alt="" style="width:48px;height:48px;object-fit:cover;border-radius:8px">` : ''}
      <span class="crece"><b>${esc(a.titulo)}</b><br><small class="tenue">${a.categoria === 'puzzle' ? (a.piezas ? a.piezas + ' piezas' : 'Puzzle') : (a.autor || 'Libro')}</small></span>${badge(a.estado)}</a>`;
  const publicados = misArts.filter(a => a.estado === 'disponible');
  const pausados = misArts.filter(a => ['pausado', 'retirado'].includes(a.estado));
  html += `<h2>Publicados (${publicados.length})</h2>` + (publicados.length ? publicados.map(filaArt).join('') : '<p class="tenue">Nada disponible ahora. <a href="#/publicar">Publicar</a></p>');
  if (pausados.length) html += `<h2>Pausados (${pausados.length})</h2>` + pausados.map(filaArt).join('');
  if (enviadas.length) html += `<h2>Mis peticiones pendientes</h2>` + enviadas.map(o => tarjeta(o, `<button class="boton peligro peque" data-acc="cancelar" data-op="${o.id}">Cancelar</button>`, '<p class="ayuda">Esperando respuesta del dueño.</p>')).join('');
  if (pasadas.length) html += `<details><summary>Historial (${pasadas.length})</summary>` + pasadas.map(o => tarjeta(o, '')).join('') + `</details>`;
  vista.innerHTML = html;

  $$('[data-chat]').forEach(b => b.onclick = async () => {
    try {
      const c = await rpc('abrir_conversacion', { p_otro: b.dataset.otro, p_articulo: b.dataset.art });
      location.hash = '#/chat/' + c;
    } catch (e) { fallo(e); }
  });
  $$('[data-acc]').forEach(b => b.onclick = () => accionOperacion(b.dataset.acc, b.dataset.op, b.dataset.puzzle === '1', ops.find(o => o.id === b.dataset.op)));
}

async function accionOperacion(acc, op, esPuzzle, o) {
  try {
    if (acc === 'aceptar') { await rpc('responder_peticion', { p_op: op, p_aceptar: true }); aviso('Aceptada. Quedad para la entrega en mano.'); }
    else if (acc === 'rechazar') { if (!confirm('¿Rechazar la petición?')) return; await rpc('responder_peticion', { p_op: op, p_aceptar: false }); aviso('Rechazada'); }
    else if (acc === 'cancelar') { if (!confirm('¿Cancelar la petición? Se libera tu crédito.')) return; await rpc('cancelar_peticion', { p_op: op }); aviso('Cancelada'); }
    else if (acc === 'entregado') {
      const r = await rpc('marcar_entregado', { p_op: op });
      aviso(r === 'marcado' ? 'Marcado. Falta que la otra persona lo confirme.' : 'Entrega confirmada');
    }
    else if (acc === 'ampliar') { await rpc('ampliar_prestamo', { p_op: op }); aviso('Ampliación pedida. Falta que el dueño la confirme.'); }
    else if (acc === 'ampliar-si') { await rpc('responder_ampliacion', { p_op: op, p_aceptar: true }); aviso('Préstamo ampliado 21 días'); }
    else if (acc === 'ampliar-no') { if (!confirm('¿Rechazar la ampliación? La fecha de devolución no cambia.')) return; await rpc('responder_ampliacion', { p_op: op, p_aceptar: false }); aviso('Ampliación rechazada'); }
    else if (acc === 'devuelto') { const ok = await dialogoDevolucion(op, esPuzzle); if (!ok) return; }
    else if (acc === 'nodevuelto') {
      if (!confirm('¿Cerrar como NO devuelto? Te quedas el crédito de fianza y el artículo deja de ofrecerse.')) return;
      await rpc('cerrar_no_devuelto', { p_op: op }); aviso('Cerrado como no devuelto');
    }
    else if (acc === 'valorar') { const ok = await dialogoValorar(o); if (!ok) return; }
    await recargarYo(); refrescarGlobos(); cacheCatalogo = null;
    pantallaPrestamos();
  } catch (e) { fallo(e); }
}

function hoja(html) {
  const capa = document.createElement('div');
  capa.style.cssText = 'position:fixed;inset:0;background:rgba(46,46,46,.35);z-index:60;display:flex;align-items:flex-end;justify-content:center';
  capa.innerHTML = `<form class="tarjeta" style="width:100%;max-width:520px;margin:0;border-radius:14px 14px 0 0;max-height:85vh;overflow:auto;padding-bottom:calc(1rem + env(safe-area-inset-bottom))">${html}</form>`;
  document.body.appendChild(capa);
  return capa;
}

function dialogoDevolucion(op, esPuzzle) {
  return new Promise(res => {
    const capa = hoja(`<h2 style="margin-top:0">Confirmar devolución</h2>
      ${esPuzzle ? `<div class="segmentos"><label><input type="radio" name="completo" value="1" checked><span>Está completo</span></label><label><input type="radio" name="completo" value="0"><span>Faltan piezas</span></label></div>` : ''}
      <label>Nota (opcional, queda en el historial)</label><input type="text" name="nota" maxlength="200">
      <div class="botones"><button class="boton">Confirmar</button><button type="button" class="boton secundario" data-x>Cancelar</button></div>`);
    const f = $('form', capa);
    $('[data-x]', capa).onclick = () => { capa.remove(); res(false); };
    f.onsubmit = async ev => {
      ev.preventDefault();
      const completo = esPuzzle ? f.querySelector('input[name=completo]:checked').value === '1' : null;
      try {
        await rpc('confirmar_devolucion', { p_op: op, p_completo: completo, p_nota: f.nota.value });
        capa.remove(); aviso('Devolución confirmada. Has ganado 1 crédito.'); res(true);
      } catch (e) { fallo(e); }
    };
  });
}

function dialogoValorar(o) {
  const recibi = (o.receptor === E.yo.id && o.estado === 'cerrada') || (o.dueno === E.yo.id && o.tipo === 'intercambio' && o.estado === 'cerrada');
  const otro = o.dueno === E.yo.id ? o.rec : o.due;
  return new Promise(res => {
    const capa = hoja(`<h2 style="margin-top:0">Valorar a ${esc(otro?.nombre)}</h2>
      <div class="segmentos"><label><input type="radio" name="pos" value="1" checked><span>👍 Bien</span></label><label><input type="radio" name="pos" value="0"><span>👎 Mal</span></label></div>
      <label>Comentario (opcional, público)</label><input type="text" name="com" maxlength="300">
      ${recibi ? `<h3>Valora el artículo</h3>
      <div class="segmentos">${[1, 2, 3, 4, 5].map(n => `<label><input type="radio" name="est" value="${n}" ${n === 5 ? 'checked' : ''}><span>${n}★</span></label>`).join('')}</div>
      <label>Comentario del artículo (opcional)</label><input type="text" name="comart" maxlength="300">` : ''}
      <div class="botones"><button class="boton">Enviar</button><button type="button" class="boton secundario" data-x>Más tarde</button></div>`);
    const f = $('form', capa);
    $('[data-x]', capa).onclick = () => { capa.remove(); res(false); };
    f.onsubmit = async ev => {
      ev.preventDefault();
      try {
        await rpc('valorar', {
          p_op: o.id, p_positivo: f.querySelector('input[name=pos]:checked').value === '1', p_comentario: f.com.value,
          p_estrellas: recibi ? +f.querySelector('input[name=est]:checked').value : null, p_comentario_articulo: recibi ? f.comart.value : '',
        });
        capa.remove(); aviso('Gracias por valorar'); res(true);
      } catch (e) { fallo(e); }
    };
  });
}

/* ---------- bandeja y chat ---------- */
async function pantallaBandeja() {
  const convs = await rpc('bandeja');
  if (ruta()[0] !== 'bandeja') return;
  vista.innerHTML = `<h1>Bandeja</h1>` + (convs.length ? `<ul class="lista">${convs.map(c => `
    <li><a href="#/chat/${c.id}" class="aviso ${Number(c.no_leidos) ? 'nuevo' : ''}">
      <div class="fila"><div class="crece"><b>${esc(c.otro_nombre)}</b>${c.articulo_titulo ? ` <small>· ${esc(c.articulo_titulo)}</small>` : ''}</div>
      <small>${fechaHora(c.ultimo_en)}</small>${Number(c.no_leidos) ? `<span class="globo" style="position:static">${c.no_leidos}</span>` : ''}</div>
      <small class="tenue" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.ultimo || '')}</small>
    </a></li>`).join('')}</ul>` : `<p class="vacio">Aún no tienes conversaciones. Se abren al pedir un artículo o al escribir a un dueño.</p>`);
}

async function pantallaChat(id) {
  cargando();
  const c = await q(sb.from('conversaciones').select('*, art:articulos(id,titulo,fotos,estado), pa:perfiles!conversaciones_a_fkey(id,nombre), pb:perfiles!conversaciones_b_fkey(id,nombre)').eq('id', id).maybeSingle());
  if (!c) { vista.innerHTML = '<p class="vacio">Conversación no encontrada.</p>'; return; }
  const otro = c.a === E.yo.id ? c.pb : c.pa;
  const [msgs, op] = await Promise.all([
    q(sb.from('mensajes').select('*').eq('conversacion', id).order('creado').limit(500)),
    c.operacion ? q(sb.from('operaciones').select('*').eq('id', c.operacion).maybeSingle()) : null,
  ]);
  E.chatAbierto = id;
  let accion = '';
  if (op) {
    if (op.estado === 'pedida' && op.dueno === E.yo.id) accion = `<button class="boton peque" data-acc="aceptar">Aceptar petición</button><button class="boton peligro peque" data-acc="rechazar">Rechazar</button>`;
    else if (op.estado === 'reservada' && op.entrega_marcada_por !== E.yo.id) accion = `<button class="boton peque" data-acc="entregado">${op.entrega_marcada_por ? 'Confirmar entrega' : 'Marcar entregado'}</button>`;
  }
  vista.innerHTML = `
    <div class="tarjeta chat-cabeza">
      ${c.art && foto(c.art) ? `<img src="${esc(foto(c.art))}" alt="">` : ''}
      <div class="crece">
        <a href="#/perfil/${otro.id}"><b>${esc(otro.nombre)}</b></a>
        ${c.art ? `<br><a href="#/articulo/${c.art.id}"><small>${esc(c.art.titulo)}</small></a> ${badge(c.art.estado)}` : ''}
        ${op ? `<br><small class="tenue">${NOMBRE_OP[op.tipo]} · ${ESTADO_OP[op.estado]}</small>` : ''}
      </div>
      <button class="boton discreto peque" id="b-denunciar">Denunciar</button>
    </div>
    ${accion ? `<div class="botones">${accion}</div>` : ''}
    <div class="mensajes" id="mensajes"></div>
    <form class="escribir" id="f-msg">
      <textarea name="t" placeholder="Escribe para quedar…" rows="1" maxlength="2000" required></textarea>
      <button class="boton" aria-label="Enviar">Enviar</button>
    </form>`;
  $('#b-denunciar').onclick = () => denunciar('chat', id, otro.nombre);
  msgs.forEach(m => pintarMensaje(m, false));
  window.scrollTo(0, document.body.scrollHeight);
  rpc('marcar_leidos', { p_conv: id }).then(refrescarGlobos).catch(() => {});
  quitarNotificacion('chat-' + id).catch(() => {});
  $$('[data-acc]').forEach(b => b.onclick = async () => {
    await accionOperacion(b.dataset.acc, op.id, false, op);
    if (ruta()[0] === 'chat') pantallaChat(id);
  });
  const f = $('#f-msg');
  f.t.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.shiftKey && !('ontouchstart' in window)) { ev.preventDefault(); f.requestSubmit(); } });
  f.onsubmit = async ev => {
    ev.preventDefault();
    const texto = f.t.value.trim();
    if (!texto) return;
    f.t.value = '';
    try {
      const m = await q(sb.from('mensajes').insert({ conversacion: id, autor: E.yo.id, texto }).select().single());
      if (!$(`[data-m="${m.id}"]`)) pintarMensaje(m, true);
    } catch (e) { f.t.value = texto; fallo(e); }
  };
}

function pintarMensaje(m, desplazar) {
  const cont = $('#mensajes');
  if (!cont || $(`[data-m="${m.id}"]`, cont)) return;
  const d = document.createElement('div');
  d.className = 'msg ' + (m.autor === null ? 'sistema' : m.autor === E.yo.id ? 'mio' : '');
  d.dataset.m = m.id;
  d.innerHTML = `${esc(m.texto)}${m.autor === null ? '' : `<time>${fechaHora(m.creado)}</time>`}`;
  cont.appendChild(d);
  if (desplazar) window.scrollTo(0, document.body.scrollHeight);
}

/* ---------- avisos ---------- */
async function pantallaAvisos() {
  const avisos = await q(sb.from('avisos').select('*').eq('usuario', E.yo.id).order('creado', { ascending: false }).limit(100));
  vista.innerHTML = `<h1>Avisos</h1><div id="push"></div>` + (avisos.length ? `<ul class="lista">${avisos.map(a => `
    <li><a class="aviso ${a.leido ? '' : 'nuevo'}" href="${esc(a.enlace || '#/avisos')}">${esc(a.texto)}<br><small class="tenue">${fechaHora(a.creado)}</small></a></li>`).join('')}</ul>`
    : `<p class="vacio">Sin avisos todavía.</p>`);
  pintarPush().catch(() => {});
  if (avisos.some(a => !a.leido)) {
    await q(sb.from('avisos').update({ leido: true }).eq('usuario', E.yo.id).eq('leido', false));
    refrescarGlobos();
  }
}

/* ---------- perfil público ---------- */
async function pantallaPerfil(id) {
  if (!id) id = E.yo.id;
  cargando();
  const [p, arts, vals, bloq] = await Promise.all([
    q(sb.from('perfiles').select('*').eq('id', id).maybeSingle()),
    q(sb.from('articulos').select('*').eq('dueno', id).neq('estado', 'retirado').order('creado', { ascending: false })),
    q(sb.from('val_usuarios').select('*, u:perfiles!val_usuarios_autor_fkey(nombre)').eq('valorado', id).order('creado', { ascending: false }).limit(50)),
    q(sb.from('bloqueos').select('bloqueado').eq('quien', E.yo.id).eq('bloqueado', id)),
  ]);
  if (!p) { vista.innerHTML = '<p class="vacio">Usuario no encontrado.</p>'; return; }
  p.aval = p.invitado_por ? await q(sb.from('perfiles').select('id,nombre').eq('id', p.invitado_por).maybeSingle()) : null;
  const yo = id === E.yo.id, bloqueado = bloq.length > 0;
  vista.innerHTML = `
    <h1>${esc(p.nombre)}</h1>
    <p class="tenue">${esc(p.pueblo)} · en Trukeka desde ${new Date(p.creado).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })}</p>
    <p><span class="cifra">${p.positivos}</span> 👍 &nbsp; <span class="cifra">${p.negativos}</span> 👎</p>
    ${p.aval ? `<p>Avalado por <a href="#/perfil/${p.aval.id}">${esc(p.aval.nombre)}</a></p>` : ''}
    ${yo ? `<div class="botones"><a class="boton secundario" href="#/cuenta">Mi cuenta</a></div>` : `<div class="botones">
      ${bloqueado ? '' : `<button class="boton" id="b-esc">Escribir</button>`}
      <button class="boton ${bloqueado ? 'secundario' : 'discreto'}" id="b-bloq">${bloqueado ? 'Desbloquear' : 'Bloquear'}</button>
      <button class="boton discreto" id="b-denunciar">Denunciar</button></div>`}
    <h2>Artículos (${arts.length})</h2>
    ${arts.length ? `<div class="rejilla">${arts.map(a => `<a class="articulo" href="#/articulo/${a.id}">
      <div class="foto">${foto(a) ? `<img src="${esc(foto(a))}" alt="" loading="lazy">` : (a.categoria === 'puzzle' ? 'Puzzle' : 'Libro')}</div>
      <div class="cuerpo"><div class="titulo">${esc(a.titulo)}</div><div class="meta">${badge(a.estado)}</div></div></a>`).join('')}</div>` : '<p class="tenue">Ninguno publicado.</p>'}
    <h2>Comentarios recibidos</h2>
    ${vals.filter(v => v.comentario).length ? `<ul class="lista">${vals.filter(v => v.comentario).map(v => `<li>${v.positivo ? '👍' : '👎'} <b>${esc(v.u?.nombre)}</b>: ${esc(v.comentario)}</li>`).join('')}</ul>` : '<p class="tenue">Sin comentarios.</p>'}`;
  const be = $('#b-esc');
  if (be) be.onclick = async () => { try { location.hash = '#/chat/' + await rpc('abrir_conversacion', { p_otro: id, p_articulo: null }); } catch (e) { fallo(e); } };
  const bd = $('#b-denunciar');
  if (bd) bd.onclick = () => denunciar('usuario', id, p.nombre);
  const bb = $('#b-bloq');
  if (bb) bb.onclick = async () => {
    try {
      if (bloqueado) await q(sb.from('bloqueos').delete().eq('quien', E.yo.id).eq('bloqueado', id));
      else { if (!confirm(`¿Bloquear a ${p.nombre}? No podréis escribiros ni pediros cosas.`)) return; await q(sb.from('bloqueos').insert({ quien: E.yo.id, bloqueado: id })); }
      pantallaPerfil(id);
    } catch (e) { fallo(e); }
  };
}

/* ---------- créditos ---------- */
const TXT_MOV = { bienvenida: 'Bienvenida', fianza: 'Fianza retenida', liberacion: 'Fianza liberada', cobro: 'Cobro por prestar o dar', pago: 'Pago', ajuste: 'Ajuste de la administración' };
async function pantallaCreditos() {
  await recargarYo();
  const movs = await q(sb.from('movimientos').select('*, op:operaciones(articulo, importe, art:articulos!operaciones_articulo_fkey(titulo))').eq('usuario', E.yo.id).order('creado', { ascending: false }).limit(200));
  const y = E.yo, libres = y.creditos - y.retenidos;
  vista.innerHTML = `
    <h1>Créditos</h1>
    <div class="tarjeta fila">
      <div class="crece"><div class="cifra">${libres}</div><small>libres</small></div>
      <div class="crece"><div class="cifra">${y.retenidos}</div><small>retenidos como fianza</small></div>
      <div class="crece"><div class="cifra">${y.creditos}</div><small>total</small></div>
    </div>
    <p class="ayuda">Ganas 1 crédito cada vez que te devuelven algo prestado y 2 cuando das algo «para ti».</p>
    <h2>Movimientos</h2>
    ${movs.length ? `<ul class="lista">${movs.map(m => `<li class="fila"><span class="crece">${TXT_MOV[m.tipo] || m.tipo}${m.op?.art ? ` <small>· ${esc(m.op.art.titulo)}</small>` : ''}<br><small class="tenue">${fechaHora(m.creado)}</small></span><b>${m.cantidad > 0 ? '+' + m.cantidad : m.cantidad < 0 ? m.cantidad : (m.tipo === 'fianza' ? '🔒 ' + (m.op?.importe || 1) : m.tipo === 'liberacion' ? '🔓 ' + (m.op?.importe || 1) : '')}</b></li>`).join('')}</ul>` : '<p class="tenue">Sin movimientos.</p>'}
    ${movs.length === 200 ? '<p class="ayuda">Se muestran los 200 últimos.</p>' : ''}`;
}

/* ---------- invitar a un vecino ---------- */
async function pantallaInvitar() {
  const [invs, ajustes, lleno] = await Promise.all([
    q(sb.from('invitaciones').select('*, u:perfiles!invitaciones_usado_por_fkey(nombre)').eq('creado_por', E.yo.id).order('creado', { ascending: false })),
    q(sb.from('ajustes').select('*').single()),
    cupoLleno(),
  ]);
  // Si quien lo usó borró su cuenta, usado_por queda vacío y usado_en se conserva
  const usado = i => i.usado_por || i.usado_en;
  const activo = i => !usado(i) && (!i.caduca || new Date(i.caduca) > new Date());
  const activos = invs.filter(activo), historico = invs.filter(i => !activo(i));
  vista.innerHTML = `
    <h1>Invita a un vecino</h1>
    ${lleno ? `<div class="tarjeta"><b>${esc(lleno)}</b><p class="ayuda">Por ahora los códigos de invitación están desactivados.</p></div>`
      : `<p class="ayuda">${ajustes.invitacion_obligatoria ? 'Durante la prueba solo se entra con un código. ' : ''}Cada código sirve para una sola persona y dura 24 horas.</p>
    ${activos.length ? '<p class="ayuda">Podrás crear otro cuando el que tienes activo se use o caduque.</p>' : '<div class="botones"><button class="boton ancho" id="b-inv">Crear código</button></div>'}`}
    ${activos.length ? `<h2>${lleno ? 'Sin usar' : activos.length > 1 ? 'Activos' : 'Activo'}</h2>
    <ul class="lista">${activos.map(i => `<li class="fila"><span class="crece"><span class="codigo">${esc(i.codigo)}</span><br><small class="tenue">${i.caduca ? `vale hasta ${fechaHora(i.caduca)}` : 'no caduca'}</small></span>${lleno ? '<small class="tenue">desactivado</small>' : `<button class="boton secundario peque" data-comp="${esc(i.codigo)}">Compartir</button>`}</li>`).join('')}</ul>` : ''}
    <h2>Histórico</h2>
    ${historico.length ? `<ul class="lista">${historico.map(i => `<li><span class="codigo">${esc(i.codigo)}</span><br><small class="tenue">${usado(i) ? `usado por ${esc(i.u?.nombre || 'una cuenta borrada')}${i.usado_en ? ` · ${fechaHora(i.usado_en)}` : ''}` : `caducado · ${fechaHora(i.caduca)}`}</small></li>`).join('')}</ul>` : '<p class="tenue">Aquí verás los códigos usados y caducados.</p>'}`;
  const b = $('#b-inv');
  if (b) b.onclick = async () => {
    b.disabled = true;
    try { await rpc('crear_invitacion'); await pantallaInvitar(); } catch (e) { fallo(e); b.disabled = false; }
  };
  $$('[data-comp]').forEach(b => b.onclick = async () => {
    const codigo = b.dataset.comp, url = location.origin + location.pathname;
    const plazo = activos.find(i => i.codigo === codigo).caduca ? ' (vale 24 horas)' : '';
    const texto = `Te invito a Trukeka, para prestarnos puzzles y libros entre vecinos. Entra en ${url} y usa el código ${codigo}${plazo}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Trukeka', text: texto });
      else { await navigator.clipboard.writeText(texto); aviso('Invitación copiada'); }
    } catch (e) { /* cancelado */ }
  });
}

/* ---------- contacto ---------- */
const MOTIVOS_CONTACTO = { duda: 'Tengo una duda', fallo: 'Algo no funciona', sugerencia: 'Tengo una sugerencia', otro: 'Otro asunto' };
function fichaConsulta(m) {
  const estado = m.atendido_en ? 'Cerrada' : m.respondida ? 'Respondida' : 'Pendiente';
  const linea = x => `<div class="${x.de_admin ? 'respuesta' : 'propio'}"><small class="tenue">${x.de_admin ? 'Trukeka' : 'Tú'} · ${fechaHora(x.creado)}</small><p class="texto">${esc(x.texto)}</p></div>`;
  return `<details class="tarjeta contacto" data-id="${m.id}" ${m.atendido_en ? '' : 'open'}>
    <summary><span class="chip">${estado}</span> <b>${MOTIVOS_CONTACTO[m.motivo]}</b> <small class="tenue">${fechaHora(m.ultimo)}</small></summary>
    ${linea(m)}${m.mensajes.map(linea).join('')}
    <form class="f-seguir" data-id="${m.id}">
      <label for="seguir-${m.id}">${m.atendido_en ? 'Escribe para reabrirla' : m.respondida ? 'Contestar' : 'Añadir algo más'}</label>
      <textarea id="seguir-${m.id}" name="texto" rows="2" minlength="3" maxlength="2000" required></textarea>
      <div class="botones"><button class="boton secundario peque">Enviar</button></div>
    </form></details>`;
}
async function pantallaContacto(ir) {
  const mios = await rpc('mis_contactos').catch(e => { console.warn(e); return null; }); // null = no se han podido leer
  vista.innerHTML = `
    <h1>Contacto</h1>
    <form id="f-contacto">
      <label for="c-motivo">Asunto</label>
      <select id="c-motivo" name="motivo" required><option value="">Elige uno</option>${Object.entries(MOTIVOS_CONTACTO).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
      <label for="c-texto">Mensaje</label>
      <textarea id="c-texto" name="texto" rows="6" minlength="3" maxlength="2000" required></textarea>
      <p class="ayuda" id="c-pista" hidden>Cuéntanos qué hacías y qué ha pasado.</p>
      <p class="ayuda">Te responderemos aquí mismo, normalmente en 7 días, y te llegará un aviso.</p>
      <div class="botones"><button class="boton ancho">Enviar</button></div>
    </form>
    <p class="ayuda">Para avisar de un artículo, una persona o una conversación, usa su botón «Denunciar».${CONTACTO ? ` Si lo prefieres, escribe a <a href="mailto:${esc(CONTACTO)}">${esc(CONTACTO)}</a>.` : ''} <a href="legal/privacidad.html">Privacidad</a></p>
    <h2>Tus consultas</h2>
    ${!mios ? '<p class="tenue">No se han podido cargar. Prueba más tarde.</p>' : mios.length ? mios.map(fichaConsulta).join('') : '<p class="tenue">Aquí verás lo que nos escribas y nuestras respuestas.</p>'}`;
  const verConsulta = id => {
    const c = id === 'mensajes' ? $('.contacto') : $(`.contacto[data-id="${Number(id)}"]`);
    if (c) { c.open = true; c.scrollIntoView({ block: 'center' }); }
  };
  if (ir) verConsulta(ir); // viene del aviso
  $$('.f-seguir').forEach(fs => fs.onsubmit = async ev => {
    ev.preventDefault();
    const b = $('.boton', fs), id = Number(fs.dataset.id); b.disabled = true;
    try {
      await rpc('contacto_escribir', { p_id: id, p_texto: fs.texto.value.trim() });
      aviso('Mensaje enviado');
      if (ruta()[0] === 'contacto') await pantallaContacto(id);
    } catch (e) { fallo(e); b.disabled = false; }
  });
  const f = $('#f-contacto');
  f.motivo.onchange = () => { $('#c-pista').hidden = f.motivo.value !== 'fallo'; };
  f.onsubmit = async ev => {
    ev.preventDefault();
    const b = $('.boton', f); b.disabled = true;
    try {
      await rpc('contactar', { p_motivo: f.motivo.value, p_texto: f.texto.value.trim(), p_version: VERSION });
      if (ruta()[0] !== 'contacto') return aviso('Mensaje enviado');
      aviso('Mensaje enviado. Te avisaremos cuando respondamos.', 4500);
      await pantallaContacto('mensajes');
    } catch (e) { fallo(e); b.disabled = false; }
  };
}

/* ---------- mi cuenta ---------- */
async function pantallaCuenta() {
  await recargarYo();
  const [favs, esAdmin, recl] = await Promise.all([
    q(sb.from('favoritos').select('articulo, a:articulos(id,titulo,estado)').eq('usuario', E.yo.id)),
    rpc('soy_admin').catch(() => false),
    suspendida() ? rpc('mi_reclamacion', { p_articulo: null }).catch(() => null) : null,
  ]);
  const y = E.yo, libres = y.creditos - y.retenidos;
  vista.innerHTML = `
    <h1>${esc(y.nombre)}</h1>
    ${suspendida() ? `<div class="tarjeta"><b>Tu cuenta está ${hastaSuspension()}.</b>
      ${y.motivo_suspension ? `<p>Motivo: ${esc(y.motivo_suspension)}</p>` : ''}
      <p class="ayuda">Puedes leer y terminar las entregas y devoluciones en marcha, pero no publicar, pedir, valorar ni escribir.</p>
      ${recl && recl.estado === 'pendiente' ? `<p>Tu reclamación del ${new Date(recl.creado).toLocaleDateString('es-ES')} está pendiente de revisar.</p>`
        : `${recl ? `<p class="ayuda">Tu última reclamación se revisó: ${esc(recl.explicacion || '')}</p>` : ''}<div class="botones"><button class="boton secundario" id="b-reclamar">Reclamar</button></div>`}
    </div>` : ''}
    <p class="tenue">${esc(y.pueblo)} · ${y.positivos} 👍 · ${y.negativos} 👎 · <a href="#/perfil/${y.id}">Ver mi perfil público</a></p>
    <a class="tarjeta fila" href="#/creditos" style="color:inherit">
      <div class="crece"><div class="cifra">${libres}</div><small>créditos libres</small></div>
      <div class="crece"><div class="cifra">${y.retenidos}</div><small>retenidos como fianza</small></div>
      <small>Movimientos ›</small>
    </a>
    ${instalada() ? '' : `<div class="tarjeta"><b>Instala Trukeka en el móvil</b>
      <p class="ayuda">${esIOS ? 'En Safari, pulsa Compartir y luego «Añadir a pantalla de inicio».' : 'Se abrirá como una app, sin barra del navegador.'}</p>
      ${E.instalar ? '<button class="boton" id="b-instalar">Instalar</button>' : ''}</div>`}
    <div id="push"></div>
    <div class="botones"><a class="boton secundario ancho" href="#/invitar">Invita a un vecino</a></div>
    <h2>Favoritos</h2>
    ${favs.length ? `<ul class="lista">${favs.filter(f => f.a).map(f => `<li><a href="#/articulo/${f.a.id}">${esc(f.a.titulo)}</a> ${badge(f.a.estado)}</li>`).join('')}</ul>` : '<p class="tenue">Marca con el corazón lo que te interese y te avisaremos cuando esté libre.</p>'}
    <h2>Mis datos</h2>
    <form id="f-datos">
      <label>Email de la cuenta</label><input type="email" value="${esc(E.sesion?.user?.email || '')}" readonly disabled>
      <p class="ayuda">Solo lo ves tú. Sirve para entrar y recuperar la contraseña.</p>
      <label>Nombre de usuario</label><input type="text" name="nombre" maxlength="30" value="${esc(y.nombre)}" required>
      <label>Pueblo</label><input type="text" name="pueblo" maxlength="60" value="${esc(y.pueblo)}">
      <div class="botones"><button class="boton secundario">Guardar datos</button></div>
    </form>
    <form id="f-clave2">
      <label>Nueva contraseña</label>${campoClave('minlength="8" autocomplete="new-password"')}
      <div class="botones"><button class="boton secundario">Cambiar contraseña</button></div>
    </form>
    <div class="botones"><button class="boton discreto ancho" id="b-salir">Cerrar sesión</button></div>
    <h2>Información legal</h2>
    <ul class="lista">
      <li><a href="legal/normas.html">Normas de uso</a></li>
      <li><a href="legal/privacidad.html">Política de privacidad</a></li>
      <li><a href="#/contacto">Contacto</a></li>
    </ul>
    ${esAdmin ? '<h2>Administración</h2><ul class="lista"><li><a href="admin/">Panel de administración</a></li></ul>' : ''}
    <div class="botones"><button class="boton peligro ancho" id="b-borrar">Borrar mi cuenta</button></div>
    <p class="ayuda" style="text-align:center">Trukeka ${VERSION} · la app solo pone en contacto a los vecinos; atendemos denuncias.</p>`;
  pintarPush().catch(() => {});
  const brc = $('#b-reclamar');
  if (brc) brc.onclick = () => dialogoReclamar(null);
  const bi = $('#b-instalar');
  if (bi) bi.onclick = async () => { E.instalar.prompt(); await E.instalar.userChoice; E.instalar = null; pantallaCuenta(); };
  $('#f-datos').onsubmit = async ev => {
    ev.preventDefault();
    try {
      await q(sb.from('perfiles').update({ nombre: ev.target.nombre.value.trim(), pueblo: ev.target.pueblo.value.trim() }).eq('id', y.id));
      aviso('Datos guardados'); pantallaCuenta();
    } catch (e) { fallo(/duplicate|unique/i.test(e.message) ? new Error('Ese nombre ya existe') : e); }
  };
  $('#f-clave2').onsubmit = async ev => {
    ev.preventDefault();
    const { error } = await sb.auth.updateUser({ password: ev.target.clave.value });
    if (error) fallo(error); else { aviso('Contraseña cambiada'); ev.target.reset(); }
  };
  $('#b-salir').onclick = async () => { await desactivarPush().catch(() => {}); await sb.auth.signOut(); location.hash = ''; };
  $('#b-borrar').onclick = () => borrarCuenta();
}

// Borrar la cuenta: comprueba que no haya nada en marcha, borra las fotos del usuario
// y después la cuenta con todo lo suyo (función borrar_cuenta de Supabase).
async function borrarCuenta() {
  try { await rpc('borrar_cuenta', { p_comprobar: true }); } catch (e) { fallo(e); return; }
  const texto = prompt('Se borrarán tu cuenta, tus artículos con sus fotos, préstamos, valoraciones, conversaciones y créditos. No se puede deshacer.\n\nEscribe BORRAR para confirmar.');
  if ((texto || '').trim().toUpperCase() !== 'BORRAR') { if (texto !== null) aviso('No se ha borrado nada'); return; }
  cargando();
  try {
    const { data: fotos } = await sb.storage.from('fotos').list(E.yo.id, { limit: 1000 });
    if (fotos && fotos.length) await sb.storage.from('fotos').remove(fotos.map(f => `${E.yo.id}/${f.name}`));
    await rpc('borrar_cuenta', { p_comprobar: false });
    await desactivarPush().catch(() => {});
    await sb.auth.signOut().catch(() => {});
    vista.innerHTML = `<div class="entrar"><div class="logo">Trukeka</div><div class="tarjeta"><p>Tu cuenta y todos tus datos se han borrado. Gracias por haber participado.</p></div><button class="boton ancho" id="b-fin">Salir</button></div>`;
    $('#b-fin').onclick = () => { location.hash = ''; location.reload(); };
  } catch (e) { fallo(e); pantallaCuenta(); }
}

iniciar();
