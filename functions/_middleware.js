// La administración del Llavero está en el panel de Nexos Control. ADMIN_HOST solo atiende sus pedidos; si alguien la abre, lo lleva al panel.
export async function onRequest(c) {
  const url = new URL(c.request.url);
  if (!c.env.ADMIN_HOST || url.host !== c.env.ADMIN_HOST || url.pathname.startsWith('/api/')) return c.next();
  return new Response(null, { status: 302, headers: { location: c.env.PANEL_ORIGEN + '/superadmin#llavero', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' } });
}
