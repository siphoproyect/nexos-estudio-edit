// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// El programa se abre solo, una y otra vez. Lo primero que se le pide llega
// cuando la ventana recién está apareciendo, y ahí es donde puede fallar.
//
//   node arranques.js <carpeta del conector> <carpeta de trabajo> [veces]

const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const [conector, trabajo, veces = '8'] = process.argv.slice(2);
const casa = os.homedir();
const carpeta = (mac, windows, xdg, linux) => path.join({
  darwin: path.join(casa, 'Library', mac),
  win32: process.env[windows],
}[process.platform] || process.env[xdg] || path.join(casa, linux), 'cl.nexosestudio.app');
const ajustes = carpeta('Application Support', 'APPDATA', 'XDG_CONFIG_HOME', '.config');
const datos = carpeta('Application Support', 'LOCALAPPDATA', 'XDG_DATA_HOME', '.local/share');
const ventanas = () => {
  try {
    return fs.readdirSync(path.join(ajustes, 'windows')).map((nombre) => parseInt(nombre, 10));
  } catch {
    return [];
  }
};
// Lo último que escribió la ventana más nueva: el programa guarda pocos registros.
const registro = () => {
  const lugar = path.join(datos, 'logs');
  const hay = fs.readdirSync(lugar).filter((nombre) => /^concat-\d/.test(nombre)).sort();
  if (!hay.length) return '';
  return fs.readFileSync(path.join(lugar, hay.at(-1)), 'utf8').split('\n').filter((linea) => !linea.includes('audio stream')).slice(-120).join('\n');
};
const pausa = (ms) => new Promise((listo) => { setTimeout(listo, ms); });

function encender() {
  const servidor = spawn(process.execPath, [path.join(conector, 'server', 'index.js')], { stdio: ['pipe', 'pipe', 'inherit'] });
  const espera = new Map();
  let resto = '';
  let numero = 0;
  servidor.stdout.setEncoding('utf8');
  servidor.stdout.on('data', (texto) => {
    const lineas = (resto + texto).split('\n');
    resto = lineas.pop();
    for (const linea of lineas) {
      const mensaje = JSON.parse(linea);
      espera.get(mensaje.id)?.(mensaje);
      espera.delete(mensaje.id);
    }
  });
  const pedir = (method, params) => {
    numero += 1;
    servidor.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: numero, method, params })}\n`);
    return new Promise((listo) => { espera.set(numero, listo); });
  };
  return { servidor, pedir };
}

(async () => {
  fs.mkdirSync(trabajo, { recursive: true });
  const video = path.join(trabajo, 'Grabación de prueba.mp4');
  fs.copyFileSync(path.join(__dirname, 'azul-rojo-verde.mp4'), video);
  let fallas = 0;
  for (let vez = 1; vez <= Number(veces); vez += 1) {
    const { servidor, pedir } = encender();
    await pedir('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'prueba', version: '1' } });
    const usar = async (name, args = {}) => {
      const antes = Date.now();
      const { result, error } = await pedir('tools/call', { name, arguments: args });
      assert.ok(result, `${name}: ${JSON.stringify(error)}`);
      return { ...result.structuredContent, ms: Date.now() - antes, mal: result.isError ? result.content[0].text : null };
    };
    const nombre = `Arranque ${vez} ${Date.now()}`;
    const { path: proyecto, ms: abre } = await usar('project_create', { location: trabajo, name: nombre });
    const { ms: importa, mal } = await usar('media_import', { path: proyecto, file: video });
    const { enPantalla } = await usar('nexos_estado');
    const bien = !mal && enPantalla.includes(proyecto);
    console.log(`${bien ? '✓' : '✗'} arranque ${vez}: se abre en ${abre} ms, importa en ${importa} ms${bien ? '' : `. En pantalla: ${JSON.stringify(enPantalla)}. ${mal ?? ''}`}`);
    if (!bien) {
      fallas += 1;
      console.log(registro());
    }
    servidor.stdin.end();
    await Promise.race([new Promise((listo) => { servidor.on('close', listo); }), pausa(10000)]);
    for (const pid of ventanas()) {
      try { process.kill(pid); } catch { /* ya se había cerrado */ }
    }
    await pausa(1500);
    // Cerrada así, la próxima se abriría con cuidado y sin la tarjeta de video.
    fs.rmSync(path.join(datos, 'startup'), { recursive: true, force: true });
  }
  assert.equal(fallas, 0, `${fallas} de ${veces} arranques salieron mal`);
  console.log('✓ todo bien');
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
