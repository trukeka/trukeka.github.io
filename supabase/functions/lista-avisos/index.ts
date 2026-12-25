/*
  Trukeka · supabase/functions/lista-avisos/index.ts · v0.02 · 2026-12-25
  Explicación: envía por correo el código para confirmar el email de la lista de avisos.
  Solo recibe un vale de un solo uso que da la base de datos (apuntarme_aviso) después de
  aplicar los límites: con él la base entrega el email y el código. Así nadie puede usarla
  para escribir a quien quiera ni cambiar el texto del correo.
  El texto del correo es de Jose. El código no va en el asunto, para que no parezca spam.
  Secretos (Supabase > Edge Functions > Secrets):
    CORREO_USUARIO: la cuenta de Gmail que envía.
    CORREO_CLAVE: contraseña de aplicación de Google (16 letras), nunca la de la cuenta.
    CORREO_SERVIDOR (opcional): otro servidor SMTP con TLS en el puerto 465.
  Se despliega con verify_jwt desactivado: lo que autoriza es el vale.
*/
import nodemailer from 'npm:nodemailer@10.6.0';

const ORIGEN = 'https://trukeka.github.io';
const CABECERAS = {
  'Access-Control-Allow-Origin': ORIGEN,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};
const responder = (estado: number, datos: unknown) => new Response(JSON.stringify(datos), { status: estado, headers: CABECERAS });

function claveServidor(): string {
  const nuevas = Deno.env.get('SUPABASE_SECRET_KEYS');
  return (nuevas && JSON.parse(nuevas).default) || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
}

// Cambia el vale por el email y el código. Devuelve null si no vale o ya se ha usado.
async function canjear(vale: string): Promise<{ email: string; codigo: string } | null> {
  const clave = claveServidor();
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/preparar_envio`, {
    method: 'POST',
    // Las claves nuevas (sb_secret_…) van solo en apikey; las antiguas son un JWT y van también en Authorization
    headers: { apikey: clave, 'Content-Type': 'application/json', ...(clave.startsWith('ey') ? { Authorization: `Bearer ${clave}` } : {}) },
    body: JSON.stringify({ p_vale: vale }),
  });
  if (!r.ok) throw new Error(`preparar_envio: ${r.status}`);
  return await r.json();
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CABECERAS });
  if (req.method !== 'POST') return responder(405, { error: 'Método no permitido' });
  try {
    const { vale } = await req.json().catch(() => ({}));
    if (typeof vale !== 'string' || !/^[0-9a-f-]{36}$/.test(vale)) return responder(400, { error: 'Petición no válida' });
    const usuario = Deno.env.get('CORREO_USUARIO'), clave = Deno.env.get('CORREO_CLAVE');
    if (!usuario || !clave) throw new Error('faltan CORREO_USUARIO o CORREO_CLAVE');
    const envio = await canjear(vale);
    if (!envio) return responder(400, { error: 'Petición no válida' });
    const correo = nodemailer.createTransport({
      host: Deno.env.get('CORREO_SERVIDOR') || 'smtp.gmail.com', port: 465, secure: true,
      auth: { user: usuario, pass: clave.replace(/\s+/g, '') },
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    });
    await correo.sendMail({
      from: { name: 'Trukeka', address: usuario },
      to: { name: '', address: envio.email },
      subject: 'Tu código para la lista de espera de Trukeka',
      text: `Hola:

Tu código para apuntarte a la lista de espera de Trukeka es: ${envio.codigo}

Escríbelo en la pantalla donde lo pediste. Es válido durante 30 minutos.

Si no lo has pedido tú, no hagas nada, el email se borra en un día.

Un saludo.
Jose.

Trukeka, préstamo de puzzles y libros entre vecinos
Privacidad: ${ORIGEN}/legal/privacidad.html#lista`,
    });
    return responder(200, { ok: true });
  } catch (e) {
    // Al registro va solo el tipo de fallo, sin emails
    const err = e as { code?: string; responseCode?: number; message?: string };
    console.error('lista-avisos:', err.code || '', err.responseCode || '', err.code ? '' : err.message);
    return responder(502, { error: 'No hemos podido enviar el correo. Prueba más tarde' });
  }
});
