// La administración vive en su propia dirección (ADMIN_HOST). En la dirección del llavero no existe.
import { administracion } from './api/[[ruta]].js';
export async function onRequest(c) {
  const url = new URL(c.request.url);
  if (c.env.ADMIN_HOST && url.host === c.env.ADMIN_HOST) return url.pathname.startsWith('/api/') ? c.next() : administracion(c, url);
  if (url.pathname.startsWith('/interno')) return new Response('No existe.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex' } });
  return c.next();
}
