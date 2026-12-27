/* Vende el Llavero de Nexos dentro de nexosestudio.cl. Basta esta línea antes de </body> en la portada:
     <script src="https://llavero.nexosestudio.cl/en-nexos.js" defer></script>
   Pone el precio en la galería, el botón de compra bajo su video y una franja en Precios. El precio y si la venta está abierta
   los dice el servidor del Llavero: mientras esté cerrada no se muestra nada. No lleva botón de Flow ni aviso por WhatsApp:
   se compra en llavero.nexosestudio.cl, que cobra con Flow y da el acceso solo. */
(function () {
  var yo = document.currentScript, base = (yo && yo.getAttribute('data-base')) || 'https://llavero.nexosestudio.cl/';
  function n(tag, clase, texto) { var e = document.createElement(tag); if (clase) e.className = clase; if (texto) e.textContent = texto; return e; }
  function compra(texto, clase) { var a = n('a', 'btn btn-p' + (clase ? ' ' + clase : ''), texto); a.href = base + '#comprar'; return a; }
  function pinta(precio) {
    var css = n('style'), video = document.querySelector('#galeria video[aria-label="Llavero de Nexos"]'), fig = video && video.closest('figure'),
      big = document.getElementById('gbig'), planes = document.querySelector('#precios .plans');
    css.textContent = '#galeria figure .ll-p{position:absolute;z-index:1;top:14px;right:14px;font-size:13px;color:#04110f;background:var(--acc);padding:5px 12px;border-radius:999px}' +
      '#gbig .ll-b{display:none}#gbig.ll-on{width:min(1000px,94vw,112vh);width:min(1000px,94vw,112dvh)}#gbig.ll-on .ll-b{display:flex;width:min(100%,420px);margin:14px auto 0;padding:13px 20px}' +
      '.plan.ll{grid-column:1/-1;flex-direction:row;align-items:center;gap:16px;padding:20px 24px;scroll-margin:96px}.plan.ll img{flex:none;width:52px;height:52px;border-radius:13px}' +
      '.plan.ll .amount{margin:3px 0 0;font-size:1.6rem;line-height:1.15}.plan.ll .btn{width:auto;min-width:200px;margin:0 0 0 auto}' +
      '@media(max-width:760px){#galeria figure .ll-p{top:8px;right:8px;font-size:11px;padding:4px 9px}}@media(max-width:600px){.plan.ll{flex-wrap:wrap;padding:20px}.plan.ll .btn{width:100%}}';
    document.head.appendChild(css);
    if (fig) fig.appendChild(n('b', 'll-p', precio));
    if (fig && big) {
      var abre = function () { if (big.open) big.classList.add('ll-on'); };
      big.appendChild(compra('Comprar · ' + precio, 'll-b'));
      fig.addEventListener('click', abre); fig.addEventListener('keydown', abre);
      big.addEventListener('close', function () { big.classList.remove('ll-on'); });
    }
    if (planes) {
      var c = n('div', 'plan ll'), i = n('img'), t = n('div'), m = n('div', 'amount', precio + ' ');
      i.src = base + 'icon-192.png'; i.width = i.height = 52; i.alt = ''; i.loading = 'lazy';
      m.appendChild(n('small', '', 'CLP · un solo pago')); t.appendChild(n('h3', '', 'Llavero de Nexos')); t.appendChild(m);
      c.id = 'llavero'; c.appendChild(i); c.appendChild(t); c.appendChild(compra('Comprar')); planes.appendChild(c);
      if (location.hash === '#llavero') c.scrollIntoView({ block: 'center' });
    }
  }
  if (window.fetch) fetch(base + 'api/tienda').then(function (r) { return r.json(); }).then(function (t) {
    if (t && t.abierta && t.precio && t.precio.monto > 0) pinta('$' + String(t.precio.monto).replace(/\B(?=(\d{3})+$)/g, '.'));
  }).catch(function () {});
})();
