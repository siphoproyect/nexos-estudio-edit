// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// Lo que Claude enciende: une la entrada y la salida del proceso con el
// conector. Por la salida solo va el protocolo; lo demás, por la de errores,
// que Claude guarda como registro.

const { Conector } = require('./conector');

const conector = new Conector({
  enviar: (mensaje) => process.stdout.write(`${JSON.stringify(mensaje)}\n`),
  registro: (texto) => process.stderr.write(`[nexos] ${texto}\n`),
});

let resto = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (texto) => {
  const lineas = (resto + texto).split('\n');
  resto = lineas.pop();
  for (const linea of lineas) {
    if (!linea.trim()) continue;
    let mensaje;
    try {
      mensaje = JSON.parse(linea);
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'not JSON' } })}\n`);
      continue;
    }
    conector.recibir(mensaje);
  }
});

let terminando = false;
async function terminar() {
  if (terminando) return;
  terminando = true;
  await conector.terminar();
  process.exit(0);
}
process.stdin.on('end', terminar);
process.stdin.on('close', terminar);
process.on('SIGTERM', terminar);
process.on('SIGINT', terminar);
