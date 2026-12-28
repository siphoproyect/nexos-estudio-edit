// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// El conector contra el programa de verdad, instalado en este computador:
// lo que haría Claude con «quita la parte roja, ponle un título y expórtalo».
//
//   node real.js <carpeta del conector> <carpeta de trabajo> [--ventana]
//
// La carpeta de trabajo tiene que estar dentro de la carpeta personal.

const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const [conector, trabajo, ...opciones] = process.argv.slice(2);
fs.mkdirSync(trabajo, { recursive: true });
const video = path.join(trabajo, 'Grabación de prueba.mp4');
fs.copyFileSync(path.join(__dirname, 'azul-rojo-verde.mp4'), video);

const servidor = spawn(process.execPath, [path.join(conector, 'server', 'index.js')], { stdio: ['pipe', 'pipe', 'inherit'] });
const espera = new Map();
let resto = '';
let avances = 0;
servidor.stdout.setEncoding('utf8');
servidor.stdout.on('data', (texto) => {
  const lineas = (resto + texto).split('\n');
  resto = lineas.pop();
  for (const linea of lineas) {
    const mensaje = JSON.parse(linea);
    if (mensaje.method === 'notifications/progress') avances += 1;
    espera.get(mensaje.id)?.({ mensaje, bytes: Buffer.byteLength(linea) });
    espera.delete(mensaje.id);
  }
});
let numero = 0;
function pedir(method, params) {
  numero += 1;
  const id = numero;
  servidor.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  return new Promise((listo) => { espera.set(id, listo); });
}
async function usar(name, args = {}, { falla = false } = {}) {
  const antes = Date.now();
  const { mensaje, bytes } = await pedir('tools/call', { name, arguments: args, _meta: { progressToken: `p${numero}` } });
  assert.ok(mensaje.result, `${name}: ${JSON.stringify(mensaje.error)}`);
  const { result } = mensaje;
  const texto = result.content.map((parte) => parte.text || `[${parte.type}]`).join(' ');
  console.log(`${result.isError ? '✗' : '✓'} ${name}  ${Date.now() - antes} ms, ${bytes} bytes`);
  assert.equal(result.isError === true, falla, `${name}: ${texto}`);
  return falla ? texto : { ...result.structuredContent, contenido: result.content };
}

(async () => {
  const saludo = await pedir('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'prueba', version: '1' } });
  assert.equal(saludo.mensaje.result.serverInfo.name, 'nexos-estudio-edit');
  const lista = await pedir('tools/list', {});
  const { tools } = lista.mensaje.result;
  console.log(`✓ ${tools.length} herramientas, ${lista.bytes} bytes`);
  assert.ok(tools.length > 40, 'están las del programa');
  // Se cargan en cada conversación: lo que pesan lo paga quien usa Claude.
  assert.ok(lista.bytes < 80000, `la lista pesa ${lista.bytes} bytes`);
  const ediciones = await usar('nexos_ficha_edicion', { ops: ['addTrack', 'batch', 'setCaptionLook'] });
  assert.ok(ediciones.ediciones.batch.properties.commands, 'las ediciones se consultan aparte');

  const estado = await usar('nexos_estado');
  console.log(JSON.stringify({ ...estado, contenido: undefined }));
  assert.equal(estado.instalado, true);

  const hallado = await usar('nexos_buscar_archivos', { texto: 'grabacion prueba', tipo: 'video', carpeta: trabajo });
  assert.equal(hallado.archivos[0].ruta, video);
  const revisado = await usar('media_probe', { path: video });
  console.log(JSON.stringify({ ...revisado, contenido: undefined }).slice(0, 600));

  const { path: proyecto } = await usar('project_create', {
    location: trabajo,
    name: 'Mi primer video: ¿listo?',
    video: { width: 1280, height: 720, rateNum: 30, rateDen: 1 },
  });
  assert.ok(fs.existsSync(proyecto), proyecto);
  const { createdId: medio } = await usar('media_import', { path: proyecto, file: video });
  const vacia = await usar('timeline_read', { path: proyecto });
  await usar('clip_add', { path: proyecto, mediaId: medio, trackId: vacia.timeline.tracks.at(-1).id, start: 0 });

  // Quitar la parte roja, del segundo 3 al 6.
  const clips = async () => (await usar('timeline_read', { path: proyecto })).timeline.clips.filter(({ kind }) => kind !== 'text');
  for (const time of [3, 6]) await usar('clips_split', { path: proyecto, clipIds: (await clips()).map(({ id }) => id), time });
  const rojo = (await clips()).filter(({ start }) => Math.abs(start - 3) < 0.05).map(({ id }) => id);
  assert.ok(rojo.length >= 1);
  await usar('clips_remove', { path: proyecto, clipIds: rojo, ripple: true });

  await usar('title_add', { path: proyecto, start: 0.5, duration: 2, above: true, style: { content: '¡Mañana en acción!', fontSize: 0.14 } });
  await usar('captions_add', { path: proyecto, captions: [{ start: 3.2, end: 4.6, text: 'Así de fácil' }] });
  await usar('edit_apply', { path: proyecto, command: { op: 'batch', commands: [{ op: 'addTrack' }, { op: 'addTrack', bottom: true }] } });
  await usar('edit_undo', { path: proyecto });
  const final = await usar('timeline_read', { path: proyecto });
  console.log(JSON.stringify(final.timeline));
  assert.ok(Math.abs(final.timeline.duration - 5) < 0.1, 'quedan 5 segundos');

  for (const time of [1.5, 4]) {
    const cuadro = await usar('preview_frame', { path: proyecto, time });
    const imagen = cuadro.contenido.find(({ type }) => type === 'image');
    fs.writeFileSync(path.join(trabajo, `cuadro-${time}.png`), Buffer.from(imagen.data, 'base64'));
  }
  await usar('project_save', { path: proyecto });

  const salida = path.join(trabajo, 'final.mp4');
  const { job } = await usar('export_start', { path: proyecto, output: salida });
  let fin;
  do fin = await usar('export_wait', { job }); while (fin.state === 'running');
  assert.equal(fin.state, 'done', JSON.stringify(fin));
  assert.ok(avances > 0, 'avisa cómo va');
  assert.ok(fs.statSync(salida).size > 10000);
  assert.equal(fs.statSync(video).size, fs.statSync(path.join(__dirname, 'azul-rojo-verde.mp4')).size, 'el original sigue igual');

  await usar('project_create', { location: path.parse(trabajo).root, name: 'afuera' }, { falla: true });

  // Antes de la 0.2.16 el editor no prestaba lo que tiene en pantalla.
  const [, menor, parche] = estado.version.split('.').map(Number);
  const presta = menor > 2 || parche >= 16;
  if (opciones.includes('--ventana') && !presta) {
    const mostrado = await usar('nexos_abrir_proyecto', { path: proyecto });
    assert.match(mostrado.aviso, /cerrarlo allá/);
    await new Promise((listo) => setTimeout(listo, 25000));
    const ocupado = await usar('project_open', { path: proyecto }, { falla: true });
    console.log(ocupado);
    assert.match(ocupado, /abierto en una ventana/);
  }
  if (opciones.includes('--ventana') && presta) {
    // En la ventana de verdad, y se sigue editando ahí.
    const mostrado = await usar('nexos_abrir_proyecto', { path: proyecto });
    console.log(mostrado.aviso);
    assert.match(mostrado.aviso, /Sigue editándolo/);
    const { enPantalla, proyectosAbiertos } = await usar('nexos_estado');
    assert.deepEqual([enPantalla, proyectosAbiertos], [[proyecto], []]);
    const antes = await usar('timeline_read', { path: proyecto });
    assert.equal(antes.timeline.clips.length, final.timeline.clips.length, 'es el mismo proyecto');
    await usar('title_add', { path: proyecto, start: 3, duration: 1.5, above: true, style: { content: 'Puesto por Claude', fontSize: 0.1 } });
    const despues = await usar('timeline_read', { path: proyecto });
    assert.equal(despues.timeline.clips.length, antes.timeline.clips.length + 1);
    await usar('edit_undo', { path: proyecto });
    assert.equal((await usar('timeline_read', { path: proyecto })).timeline.clips.length, antes.timeline.clips.length);
    await usar('edit_redo', { path: proyecto });
    const vivo = path.join(trabajo, 'en-vivo.mp4');
    const { job: otro } = await usar('export_start', { path: proyecto, output: vivo });
    do fin = await usar('export_wait', { job: otro }); while (fin.state === 'running');
    assert.equal(fin.state, 'done', JSON.stringify(fin));
    assert.ok(fs.statSync(vivo).size > 10000);
    // No lo cierra: sigue en pantalla. Y la ventana lo guarda sola.
    await usar('project_close', { path: proyecto });
    assert.deepEqual((await usar('nexos_estado')).enPantalla, [proyecto]);
    await new Promise((listo) => setTimeout(listo, 5000));
    assert.match(fs.readFileSync(path.join(proyecto, 'project.concat'), 'utf8'), /Puesto por Claude/);
  }
  // Con la ventana abierta: si se quedara con sus tuberías, no terminaría nunca.
  const cierra = new Promise((listo) => { servidor.on('close', () => listo(true)); });
  servidor.stdin.end();
  const plazo = new Promise((listo) => { setTimeout(listo, 20000, false); });
  assert.ok(await Promise.race([cierra, plazo]), 'el conector termina aunque el editor siga abierto');
  console.log('✓ todo bien');
  process.exit(0);
})().catch((error) => {
  console.error(error);
  servidor.kill();
  process.exit(1);
});
