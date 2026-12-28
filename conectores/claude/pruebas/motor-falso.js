#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// Hace de `nexosestudio --mcp headless` en las pruebas: lleva la cuenta de qué
// proyectos tiene abiertos y deja escrito lo que le pidieron. Con PANTALLA
// hace del que, además, edita lo que está en una ventana.

const fs = require('fs');
const path = require('path');

const diario = process.env.DIARIO;
const anota = (que) => fs.appendFileSync(diario, `${JSON.stringify(que)}\n`);
if (process.argv[2] !== '--mcp') {
  anota({ ventana: process.argv.slice(2) });
  // La ventana toma el proyecto, y se ve en la carpeta.
  if (process.argv[2] === '--project') fs.writeFileSync(path.join(process.argv[3], 'concat.lock'), '1\nwindow\n0\n');
  process.exit(0);
}
anota({ enciende: process.argv.slice(2) });

const EDITAR = {
  name: 'edit_apply',
  description: 'Applies any one edit command.',
  inputSchema: {
    type: 'object',
    properties: { path: { type: 'string' }, command: { $ref: '#/$defs/Command' } },
    required: ['path', 'command'],
    $defs: {
      Command: {
        oneOf: [
          { type: 'object', description: 'Adds a lane.', properties: { op: { const: 'addTrack' }, look: { $ref: '#/$defs/Look' } } },
          { type: 'object', description: 'Several at once.', properties: { op: { const: 'batch' }, commands: { type: 'array', items: { $ref: '#/$defs/Command' } } } },
        ],
      },
      Look: { type: 'object', properties: { color: { $ref: '#/$defs/Color' } } },
      Color: { type: 'string' },
      Otra: { type: 'string' },
    },
  },
};

const abiertos = new Set();
/** Los proyectos que salieron nombrados y están en una ventana. */
const nombrados = new Set();
const enPantalla = () =>
  [...nombrados].filter((ruta) => fs.existsSync(path.join(ruta, 'concat.lock'))).map((project) => ({ project }));
const manda = (mensaje) => process.stdout.write(`${JSON.stringify(mensaje)}\n`);
const bien = (dato) => ({ content: [{ type: 'text', text: JSON.stringify(dato) }], structuredContent: dato, isError: false });
const mal = (texto) => ({ content: [{ type: 'text', text: texto }], isError: true });

function herramienta(name, args, token) {
  anota({ name, args });
  const { path: ruta } = args;
  if (ruta) nombrados.add(ruta);
  const windows = process.env.PANTALLA ? (enPantalla().length ? enPantalla() : [{ project: null }]) : undefined;
  switch (name) {
    case 'concat_version':
      return bien({ apiVersion: '0.2', concat: '0.2.14', capabilities: ['mcp'], mcp: { mode: 'headless', windows } });
    case 'project_create': {
      const nueva = path.join(args.location, args.name.replace(/[:?]/g, '-'));
      fs.mkdirSync(nueva, { recursive: true });
      fs.writeFileSync(path.join(nueva, 'concat.json'), '{}');
      abiertos.add(nueva);
      nombrados.add(nueva);
      return bien({ project: { name: args.name } });
    }
    case 'project_open':
      if (ruta.includes('ocupado')) {
        return mal(`${ruta} is open in a window. To work on it from an agent, turn on Settings > Automation in that window and run the agent with \`concat --mcp window\` (code: refused)`);
      }
      abiertos.add(ruta);
      return bien({ project: {} });
    case 'project_close':
      abiertos.delete(ruta);
      return bien({});
    case 'muere':
      process.exit(3);
      break;
    case 'export_wait':
      manda({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: 50, total: 100 } });
      return bien({ job: args.job, state: 'done', timeoutSeconds: args.timeoutSeconds });
    case 'export_status':
      return bien({ job: args.job, state: 'done' });
    case 'preview_frame': {
      const width = args.width || 1280;
      const height = args.height || 720;
      return {
        content: [{ type: 'image', mimeType: 'image/png', data: 'x'.repeat(width * height * 2) }],
        structuredContent: { width, height },
        isError: false,
      };
    }
    default:
      if (ruta && !abiertos.has(ruta) && !enPantalla().some(({ project }) => project === ruta)) return mal(`${ruta} is not open`);
      return bien({ hecho: name, job: 'j1' });
  }
}

let resto = '';
process.stdin.on('data', (texto) => {
  const lineas = (resto + texto).split('\n');
  resto = lineas.pop();
  for (const linea of lineas) {
    const { id, method, params } = JSON.parse(linea);
    if (id === undefined) {
      if (method === 'notifications/cancelled') anota({ cancelado: params.requestId });
      continue;
    }
    if (method === 'initialize') anota({ saluda: params.clientInfo });
    if (method === 'initialize') manda({ jsonrpc: '2.0', id, result: { protocolVersion: params.protocolVersion } });
    else if (method === 'tools/list') {
      manda({ jsonrpc: '2.0', id, result: { tools: [{ name: 'title_add', title: 'Add a title', description: 'Places a title.', inputSchema: { type: 'object' }, annotations: { title: 'Add a title', readOnlyHint: false } }, EDITAR] } });
    } else if (params.name === 'lenta') {
      anota({ name: 'lenta' });
    } else if (params.name === 'no_existe') {
      manda({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown tool' } });
    } else {
      manda({ jsonrpc: '2.0', id, result: herramienta(params.name, params.arguments, params._meta?.progressToken) });
    }
  }
});
process.stdin.on('end', () => {
  anota({ apaga: true });
  process.exit(0);
});
