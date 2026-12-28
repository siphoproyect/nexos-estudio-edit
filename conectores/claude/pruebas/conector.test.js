// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// `node --test conectores/claude/pruebas/conector.test.js`: el conector contra un programa de
// mentira. Contra el de verdad, instalado, lo prueba real.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Conector } = require('../server/conector');
const { candidatos } = require('../server/buscar-programa');
const { buscarArchivos } = require('../server/archivos');
const { podar } = require('../server/fichas');
const textos = require('../server/textos.json');
const manifiesto = require('../manifest.json');

const pausa = (ms) => new Promise((listo) => setTimeout(listo, ms));
// En Windows no se puede encender un .js como si fuera un programa.
const soloUnix = { skip: process.platform === 'win32' };

function armar(t, { instalado = true, pantalla = false, ...opciones } = {}) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'nexos-'));
  const diario = path.join(casa, 'diario');
  fs.writeFileSync(diario, '');
  process.env.DIARIO = diario;
  if (pantalla) process.env.PANTALLA = '1';
  else delete process.env.PANTALLA;
  const recibidos = [];
  const estado = { instalado };
  const conector = new Conector({
    enviar: (mensaje) => recibidos.push(mensaje),
    registro: () => {},
    buscar: () => (estado.instalado ? { ruta: path.join(__dirname, 'motor-falso.js'), origen: 'prueba' } : null),
    ...opciones,
  });
  t.after(async () => {
    await conector.terminar();
    fs.rmSync(casa, { recursive: true, force: true });
  });
  let numero = 0;
  const pedir = async (method, params) => {
    numero += 1;
    const id = numero;
    await conector.recibir({ jsonrpc: '2.0', id, method, params });
    return recibidos.find((mensaje) => mensaje.id === id);
  };
  return {
    casa,
    conector,
    estado,
    recibidos,
    pedir,
    llamar: async (name, args = {}, _meta) => (await pedir('tools/call', { name, arguments: args, _meta })).result,
    diario: () => fs.readFileSync(diario, 'utf8').trim().split('\n').filter(Boolean).map((linea) => JSON.parse(linea)),
  };
}

test('se presenta y lista las herramientas en español', soloUnix, async (t) => {
  const { pedir } = armar(t);
  const { result } = await pedir('initialize', { protocolVersion: '2025-06-18', capabilities: {} });
  assert.equal(result.protocolVersion, '2025-06-18');
  assert.equal(result.serverInfo.title, 'Nexos Estudio Edit');
  const { result: lista } = await pedir('tools/list', {});
  const titulo = lista.tools.find(({ name }) => name === 'title_add');
  assert.equal(titulo.title, 'Poner un título');
  assert.equal(titulo.annotations.title, 'Poner un título');
  assert.equal(titulo.annotations.readOnlyHint, false);
  assert.match(titulo.description, /Pone un texto.*Places a title\./s);
  assert.ok(lista.tools.some(({ name }) => name === 'nexos_estado'));
});

test('habla también el protocolo de 2026, sin saludo', soloUnix, async (t) => {
  const { pedir } = armar(t);
  const _meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
  const { result } = await pedir('server/discover', { _meta });
  assert.ok(result.supportedVersions.includes('2026-07-28'));
  assert.equal(result.resultType, 'complete');
  assert.equal((await pedir('tools/list', { _meta })).result.ttlMs, 0);
  const malo = await pedir('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } });
  assert.equal(malo.error.code, -32022);
  assert.equal((await pedir('no/existe', {})).error.code, -32601);
});

test('sin el programa lo dice claro, y lo toma en cuanto se instala', soloUnix, async (t) => {
  const { pedir, llamar, estado, recibidos } = armar(t, { instalado: false });
  const { result } = await pedir('tools/list', {});
  assert.deepEqual(result.tools.map(({ name }) => name), ['nexos_estado', 'nexos_buscar_archivos', 'nexos_abrir_proyecto']);
  const sin = await llamar('nexos_estado');
  assert.equal(sin.structuredContent.instalado, false);
  assert.match(sin.structuredContent.aviso, /no está instalado/);
  const titulo = await llamar('title_add', { path: '/x' });
  assert.equal(titulo.isError, true);
  assert.match(titulo.content[0].text, /no está instalado/);
  estado.instalado = true;
  const con = await llamar('nexos_estado');
  assert.equal(con.structuredContent.version, '0.2.14');
  assert.ok(recibidos.some(({ method }) => method === 'notifications/tools/list_changed'));
  assert.equal((await pedir('tools/list', {})).result.tools.length, 6);
});

test('dice la carpeta del proyecto que creó, aunque el nombre tenga signos', soloUnix, async (t) => {
  const { llamar, casa } = armar(t);
  const creado = await llamar('project_create', { location: casa, name: 'Reel: ¿listo?' });
  const ruta = path.join(casa, 'Reel- ¿listo-');
  assert.equal(creado.structuredContent.path, ruta);
  assert.equal((await llamar('title_add', { path: ruta })).isError, false);
});

test('se apaga si no hay nada sin guardar, y reabre el proyecto solo', soloUnix, async (t) => {
  const { llamar, casa, diario } = armar(t, { reposo: 50, reposoVacio: 50 });
  const { path: ruta } = (await llamar('project_create', { location: casa, name: 'Uno' })).structuredContent;
  await llamar('title_add', { path: ruta });
  await pausa(300);
  assert.ok(!diario().some(({ apaga }) => apaga), 'con cambios sin guardar sigue encendido');
  await llamar('project_save', { path: ruta });
  await pausa(300);
  assert.ok(diario().some(({ apaga }) => apaga), 'guardado, se apaga y suelta la carpeta');
  assert.equal((await llamar('title_add', { path: ruta })).isError, false);
  assert.equal(diario().filter(({ enciende }) => enciende).length, 2);
});

test('una exportación en marcha no se corta por estar callados', soloUnix, async (t) => {
  const { llamar, casa, diario } = armar(t, { reposo: 50, reposoVacio: 50 });
  const { path: ruta } = (await llamar('project_create', { location: casa, name: 'Dos' })).structuredContent;
  await llamar('export_start', { path: ruta, output: path.join(casa, 'dos.mp4') });
  await pausa(300);
  const nombres = diario().map((linea) => linea.name || Object.keys(linea)[0]);
  assert.ok(nombres.indexOf('export_status') < nombres.indexOf('apaga'), nombres.join(' '));
});

test('si el programa se cae lo dice, y el siguiente pedido lo enciende de nuevo', soloUnix, async (t) => {
  const { llamar, casa } = armar(t);
  const { path: ruta } = (await llamar('project_create', { location: casa, name: 'Tres' })).structuredContent;
  const caida = await llamar('muere');
  assert.equal(caida.isError, true);
  assert.match(caida.content[0].text, /se cerró de golpe/);
  assert.equal((await llamar('title_add', { path: ruta })).isError, false);
});

test('abre en la ventana: guarda, suelta y enciende el programa con el proyecto', soloUnix, async (t) => {
  const { llamar, casa, diario } = armar(t);
  const { path: ruta } = (await llamar('project_create', { location: casa, name: 'Cuatro' })).structuredContent;
  await llamar('title_add', { path: ruta });
  const abierto = await llamar('nexos_abrir_proyecto', { path: ruta });
  assert.equal(abierto.structuredContent.abierto, true);
  const lineas = diario();
  assert.deepEqual(lineas.find(({ name }) => name === 'project_close').args, { path: ruta, save: true });
  assert.deepEqual(lineas.find(({ ventana }) => ventana), { ventana: ['--project', ruta] });
  assert.equal((await llamar('nexos_abrir_proyecto', { path: casa })).isError, true);
});

test('sigue editando en la ventana el proyecto que mostró, sin guardarlo ni reabrirlo', soloUnix, async (t) => {
  const { llamar, casa, diario } = armar(t, { pantalla: true, reposo: 50, reposoVacio: 50 });
  assert.equal((await llamar('nexos_estado')).structuredContent.editorEsperando, true);
  const { path: ruta } = (await llamar('project_create', { location: casa, name: 'Vivo' })).structuredContent;
  const mostrado = await llamar('nexos_abrir_proyecto', { path: ruta });
  assert.match(mostrado.structuredContent.aviso, /Sigue editándolo/);
  assert.equal((await llamar('title_add', { path: ruta })).isError, false);
  const estado = (await llamar('nexos_estado')).structuredContent;
  assert.deepEqual(estado.enPantalla, [ruta]);
  assert.equal(estado.editorEsperando, false);
  assert.deepEqual(estado.proyectosAbiertos, [], 'es de la ventana, no del conector');
  // Nada sin guardar que lo mantenga encendido, ni que reabrir después.
  await pausa(300);
  assert.ok(diario().some(({ apaga }) => apaga));
  assert.equal((await llamar('title_add', { path: ruta })).isError, false);
  assert.ok(!diario().some(({ name }) => name === 'project_open'));
});

test('con un editor que no presta la ventana, dice que hay que cerrarlo allá', soloUnix, async (t) => {
  const { llamar, casa } = armar(t);
  const { path: ruta } = (await llamar('project_create', { location: casa, name: 'Viejo' })).structuredContent;
  assert.match((await llamar('nexos_abrir_proyecto', { path: ruta })).structuredContent.aviso, /cerrarlo allá/);
  assert.deepEqual((await llamar('nexos_estado')).structuredContent.enPantalla, []);
});

test('le dice al editor quién es y con qué versión, y es la del manifiesto', soloUnix, async (t) => {
  const { llamar, diario } = armar(t);
  await llamar('nexos_estado');
  assert.deepEqual(diario().find(({ saluda }) => saluda).saluda, { name: 'nexos-estudio-edit-claude', version: manifiesto.version });
});

test('explica en español un proyecto ocupado por la ventana', soloUnix, async (t) => {
  const { llamar } = armar(t);
  const ocupado = await llamar('project_open', { path: '/ocupado' });
  assert.equal(ocupado.isError, true);
  assert.match(ocupado.content[0].text, /abierto en una ventana.*botón «Claude»/);
});

test('achica la imagen que no cabe y pasa el avance y las cancelaciones', soloUnix, async (t) => {
  const { conector, llamar, casa, recibidos, diario } = armar(t);
  const { path: ruta } = (await llamar('project_create', { location: casa, name: 'Cinco' })).structuredContent;
  const cuadro = await llamar('preview_frame', { path: ruta, time: 0 });
  assert.ok(cuadro.content[0].data.length <= 900000);
  const espera = await llamar('export_wait', { job: 'j1', timeoutSeconds: 600 }, { progressToken: 'p' });
  assert.equal(espera.structuredContent.timeoutSeconds, 90);
  assert.ok(recibidos.some(({ params }) => params?.progressToken === 'p' && params.progress === 50));
  conector.recibir({ jsonrpc: '2.0', id: 'larga', method: 'tools/call', params: { name: 'lenta', arguments: {} } });
  await pausa(100);
  await conector.recibir({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'larga' } });
  await pausa(100);
  assert.ok(diario().some(({ cancelado }) => cancelado));
  assert.ok(!recibidos.some(({ id }) => id === 'larga'));
});

test('edit_apply viaja liviana, y sus ediciones se consultan aparte', soloUnix, async (t) => {
  const { pedir, llamar } = armar(t);
  const { tools } = (await pedir('tools/list', {})).result;
  const editar = tools.find(({ name }) => name === 'edit_apply').inputSchema;
  assert.equal(editar.$defs, undefined);
  assert.deepEqual(editar.required, ['path', 'command']);
  assert.deepEqual(editar.properties.command.properties.op.enum, ['addTrack', 'batch']);
  assert.deepEqual((await llamar('nexos_ficha_edicion')).structuredContent.ediciones, { addTrack: 'Adds a lane.', batch: 'Several at once.' });
  const pista = (await llamar('nexos_ficha_edicion', { ops: ['addTrack'] })).structuredContent;
  assert.deepEqual(Object.keys(pista.$defs).sort(), ['Color', 'Look']);
  const mala = await llamar('nexos_ficha_edicion', { ops: ['nada'] });
  assert.equal(mala.isError, true);
});

test('poda lo repetido sin tocar los nombres de los campos', () => {
  const { inputSchema } = podar({
    name: 'captions_add',
    inputSchema: {
      type: 'object',
      required: ['format'],
      properties: {
        format: { type: 'string', enum: ['srt'] },
        at: { type: 'number', format: 'double', default: null },
        size: { type: 'number', format: 'double', default: 0.04 },
        style: { type: 'object', properties: { color: { type: 'string' } } },
      },
    },
  });
  assert.deepEqual(inputSchema, {
    type: 'object',
    required: ['format'],
    properties: {
      format: { type: 'string', enum: ['srt'] },
      at: { type: 'number' },
      size: { type: 'number', default: 0.04 },
      style: { description: 'As `style` in title_add; its `content` is ignored.' },
    },
  });
});

test('un error del protocolo llega tal cual', soloUnix, async (t) => {
  const { pedir } = armar(t);
  assert.equal((await pedir('tools/call', { name: 'no_existe', arguments: {} })).error.code, -32602);
});

test('busca el programa donde lo dejan el instalador, el .msi y la tienda', () => {
  const rutas = candidatos('win32', { LOCALAPPDATA: 'C:\\Users\\Ana\\AppData\\Local', ProgramFiles: 'C:\\Program Files' }, 'C:\\Users\\Ana')
    .map(({ ruta }) => ruta)
    .filter((ruta) => typeof ruta === 'string');
  assert.deepEqual(rutas, [
    'C:\\Users\\Ana\\AppData\\Local\\Programs\\Nexos Estudio Edit\\nexosestudio.exe',
    'C:\\Program Files\\Nexos Estudio Edit\\nexosestudio.exe',
    'C:\\Users\\Ana\\AppData\\Local\\Microsoft\\WindowsApps\\nexosestudio.exe',
  ]);
  assert.equal(candidatos('darwin', {}, '/Users/ana')[0].ruta, '/Applications/Nexos Estudio Edit.app/Contents/MacOS/nexosestudio');
});

test('busca archivos por nombre, sin tildes, y no entra a los proyectos', async (t) => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'nexos-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  for (const ruta of ['Cumpleaños/Canción final.MP4', 'Cumpleaños/foto.jpg', 'notas.txt', 'Proyecto/concat.json', 'Proyecto/cache/copia.mp4']) {
    fs.mkdirSync(path.dirname(path.join(casa, ruta)), { recursive: true });
    fs.writeFileSync(path.join(casa, ruta), 'x');
  }
  const videos = await buscarArchivos({ carpeta: casa, texto: 'cancion cumpleanos', tipo: 'video' });
  assert.deepEqual(videos.archivos.map(({ ruta }) => path.relative(casa, ruta)), [path.join('Cumpleaños', 'Canción final.MP4')]);
  assert.equal((await buscarArchivos({ carpeta: casa })).encontrados, 2);
  await assert.rejects(buscarArchivos({ carpeta: path.join(casa, 'nada') }), /No existe/);
});

test('el manifiesto y los textos nombran las mismas herramientas que el programa', () => {
  assert.deepEqual(manifiesto.tools.map(({ name }) => name), Object.keys(textos));
  const fuente = fs.readFileSync(path.join(__dirname, '../../../src/crates/concat-mcp/src/tools.rs'), 'utf8');
  const catalogo = fuente.slice(fuente.indexOf('pub fn catalogue'), fuente.indexOf('pub struct Outcome'));
  const nombres = [...catalogo.matchAll(/(?:name: |method\(\s*|command\(\s*)"([a-z_]+)"/g)].map(([, nombre]) => nombre);
  assert.ok(nombres.length > 40);
  assert.deepEqual(nombres.filter((nombre) => !textos[nombre]), [], 'falta su texto en español');
});
