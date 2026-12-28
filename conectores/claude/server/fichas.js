// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// `edit_apply` acepta cualquier edición, y su esquema las describe todas: es
// la mayor parte de lo que pesa la lista de herramientas, y Claude la carga en
// cada conversación aunque no la use. Aquí se guarda aparte, y se entrega la
// ficha de una edición cuando se pide (nexos_ficha_edicion).

const alternativas = (esquema) => esquema?.oneOf || esquema?.anyOf || [];
const operacion = (variante) => variante.properties?.op?.const ?? variante.properties?.op?.enum?.[0];

/** Las definiciones que nombra `valor`, y las que nombran ellas. */
function nombradas(valor, todas, juntas = {}) {
  if (Array.isArray(valor)) valor.forEach((parte) => nombradas(parte, todas, juntas));
  else if (valor && typeof valor === 'object') {
    const nombre = /^#\/\$defs\/(.+)$/.exec(valor.$ref || '')?.[1];
    // Un lote lleva dentro cualquier edición: seguirlo sería traerlas todas.
    if (nombre && nombre !== 'Command' && todas[nombre] && !juntas[nombre]) {
      juntas[nombre] = todas[nombre];
      nombradas(todas[nombre], todas, juntas);
    }
    Object.values(valor).forEach((parte) => nombradas(parte, todas, juntas));
  }
  return juntas;
}

/**
 * Parte `edit_apply` en la herramienta liviana y sus fichas. Si el programa la
 * describe de otra forma que la conocida, queda como vino, sin fichas.
 */
function aligerar(herramienta) {
  const esquema = herramienta.inputSchema || {};
  const definiciones = esquema.$defs || {};
  const fichas = new Map();
  for (const variante of alternativas(definiciones.Command)) {
    const op = operacion(variante);
    if (op) fichas.set(op, variante);
  }
  if (!fichas.size || !esquema.properties?.command) return { herramienta, fichas: null };
  return {
    herramienta: {
      ...herramienta,
      description: `${herramienta.description} Only the names of the commands are listed here: ask nexos_ficha_edicion for the fields of the ones you need before using them.`,
      inputSchema: {
        ...Object.fromEntries(Object.entries(esquema).filter(([clave]) => clave !== '$defs')),
        properties: {
          ...esquema.properties,
          command: {
            type: 'object',
            description: 'One edit command: its `op`, and its fields beside it.',
            properties: { op: { type: 'string', enum: [...fichas.keys()] } },
            required: ['op'],
          },
        },
      },
    },
    fichas: { variantes: fichas, definiciones },
  };
}

/** Lo que hay que saber para usar las ediciones `ops`; sin ellas, qué hace cada una. */
function ficha(fichas, ops) {
  if (!ops?.length) {
    return { ediciones: Object.fromEntries([...fichas.variantes].map(([op, { description }]) => [op, description || ''])) };
  }
  const faltan = ops.filter((op) => !fichas.variantes.has(op));
  if (faltan.length) throw new Error(`No existe la edición ${faltan.join(', ')}. Pide nexos_ficha_edicion sin \`ops\` para ver las que hay.`);
  const ediciones = Object.fromEntries(ops.map((op) => [op, fichas.variantes.get(op)]));
  return { ediciones, $defs: nombradas(ediciones, fichas.definiciones) };
}

// Trozos de esquema que ya están enteros en otra herramienta.
const REPETIDOS = {
  captions_add: { style: 'As `style` in title_add; its `content` is ignored.' },
  clip_update: {
    text: "A title's whole look, as `style` in title_add; null to remove.",
    masks: 'As `masks` in clip_masks.',
  },
};

/** Lo mismo, sin lo que se repite ni las marcas que Claude no necesita. */
function podar(herramienta) {
  const repetidos = REPETIDOS[herramienta.name] || {};
  // Dentro de `properties` las claves son nombres de campos, no del esquema.
  const limpiar = (valor, esMapa) => {
    if (Array.isArray(valor)) return valor.map((parte) => limpiar(parte, false));
    if (!valor || typeof valor !== 'object') return valor;
    const limpio = {};
    for (const [clave, parte] of Object.entries(valor)) {
      if (esMapa && repetidos[clave] && parte && typeof parte === 'object') {
        limpio[clave] = { description: repetidos[clave] };
      } else if (esMapa) limpio[clave] = limpiar(parte, false);
      else if (clave === 'format' || (clave === 'default' && (parte === null || typeof parte === 'object'))) continue;
      else if (clave === 'default' || clave === 'const' || clave === 'enum' || clave === 'required') limpio[clave] = parte;
      else limpio[clave] = limpiar(parte, clave === 'properties' || clave === '$defs');
    }
    return limpio;
  };
  return { ...herramienta, inputSchema: limpiar(herramienta.inputSchema || {}, false) };
}

module.exports = { aligerar, ficha, podar };
