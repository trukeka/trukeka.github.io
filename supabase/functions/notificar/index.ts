/*
  Trukeka · supabase/functions/notificar/index.ts · v0.01 · 2026-12-24
  Explicación: envía al móvil los avisos y mensajes pendientes (tabla push_cola). La base la
  despierta con cada uno. No hace caso de lo que reciba: solo vacía la cola, así que llamarla
  desde fuera no sirve para enviar nada. Por eso se despliega con verify_jwt desactivado.
  No necesita secretos: la primera vez crea sus claves y las guarda en Vault.
*/
import * as webpush from 'npm:web-push@4.0.0';

type Movil = { endpoint: string; keys: { p256dh: string; auth: string } };
type Envio = { id: number; titulo: string; texto: string; enlace: string; etiqueta: string; moviles: Movil[] };
type Claves = { publica: string; privada: string };

function claveServidor(): string {
  const nuevas = Deno.env.get('SUPABASE_SECRET_KEYS');
  return (nuevas && JSON.parse(nuevas).default) || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
}

async function rpc<T>(nombre: string, args: unknown = {}): Promise<T> {
  const clave = claveServidor();
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/${nombre}`, {
    method: 'POST',
    // Las claves nuevas (sb_secret_…) van solo en apikey; las antiguas son un JWT y van también en Authorization
    headers: { apikey: clave, 'Content-Type': 'application/json', ...(clave.startsWith('ey') ? { Authorization: `Bearer ${clave}` } : {}) },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`${nombre}: ${r.status}`);
  const texto = await r.text();
  return (texto ? JSON.parse(texto) : null) as T;
}

async function obtenerClaves(): Promise<Claves> {
  const hay = await rpc<Claves | null>('push_claves');
  if (hay) return hay;
  const n = webpush.generateVAPIDKeys();
  return await rpc<Claves>('push_claves', { p_publica: n.publicKey, p_privada: n.privateKey });
}

// 'ok' = entregado al servicio del móvil; 'muerto' = ese móvil ya no existe; 'repetir' = fallo pasajero
async function enviar(movil: Movil, e: Envio, claves: Claves): Promise<'ok' | 'muerto' | 'repetir'> {
  try {
    const p = webpush.generateRequestDetails(movil, JSON.stringify({ titulo: e.titulo, texto: e.texto, enlace: e.enlace, etiqueta: e.etiqueta }), {
      vapidDetails: { subject: 'https://trukeka.github.io', publicKey: claves.publica, privateKey: claves.privada },
      TTL: 86400, urgency: 'high',
    });
    const r = await fetch(p.endpoint, { method: 'POST', headers: p.headers as Record<string, string>, body: p.body, redirect: 'manual', signal: AbortSignal.timeout(8000) });
    await r.body?.cancel();
    if (r.ok) return 'ok';
    console.error('notificar:', new URL(movil.endpoint).host, r.status);
    if (r.status === 404 || r.status === 410) return 'muerto';
    return r.status === 429 || r.status >= 500 ? 'repetir' : 'ok'; // otro error no se arregla repitiendo
  } catch (err) {
    console.error('notificar:', (err as Error).name);
    return 'repetir';
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  try {
    const claves = await obtenerClaves();
    const envios = await rpc<Envio[]>('push_tomar');
    const enviados: number[] = [], muertos = new Set<string>();
    await Promise.all(envios.map(async e => {
      const r = await Promise.all(e.moviles.map(async m => {
        const x = await enviar(m, e, claves);
        if (x === 'muerto') muertos.add(m.endpoint);
        return x;
      }));
      if (!r.includes('repetir')) enviados.push(e.id);
    }));
    if (envios.length) await rpc('push_terminar', { p_enviados: enviados, p_muertos: [...muertos] });
    return new Response(null, { status: 204 });
  } catch (err) {
    console.error('notificar:', (err as Error).message);
    return new Response(null, { status: 500 });
  }
});
