// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// Encuentra videos, audios e imágenes por su nombre, para que la persona pueda
// decir «el video de ayer» en vez de escribir una ruta. Solo mira nombres,
// tamaños y fechas: no abre ningún archivo.

const fs = require('fs');
const os = require('os');
const path = require('path');

const TIPOS = {
  video: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mts', 'm2ts', '3gp', 'wmv', 'mpg', 'mpeg'],
  audio: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma'],
  imagen: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'heic'],
};
const HONDO = 5;
const ENTRADAS = 40000;
const MILISEGUNDOS = 6000;
const SALTAR = new Set(['node_modules', 'appdata', 'library', '$recycle.bin', 'system volume information']);

const sinTildes = (texto) => texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function tipoDe(nombre) {
  const extension = path.extname(nombre).slice(1).toLowerCase();
  return Object.keys(TIPOS).find((tipo) => TIPOS[tipo].includes(extension)) || null;
}

/** Las carpetas donde la gente deja sus videos, las que existan. */
function carpetas(casa = os.homedir()) {
  const nombres = ['Videos', 'Movies', 'Downloads', 'Desktop', 'Documents', 'Pictures', 'Music'];
  // OneDrive se lleva estas carpetas, y las nombra en el idioma de Windows.
  const enNube = [...nombres, 'Vídeos', 'Escritorio', 'Documentos', 'Imágenes', 'Música'];
  let nubes = [];
  try {
    nubes = fs.readdirSync(casa).filter((nombre) => /^OneDrive/i.test(nombre));
  } catch {
    // Sin carpeta personal legible no hay nada que buscar.
  }
  const todas = [
    ...nombres.map((nombre) => path.join(casa, nombre)),
    ...nubes.flatMap((nube) => enNube.map((nombre) => path.join(casa, nube, nombre))),
  ];
  const vistas = new Set();
  return todas.filter((ruta) => {
    try {
      const real = fs.realpathSync(ruta);
      if (vistas.has(real) || !fs.statSync(real).isDirectory()) return false;
      vistas.add(real);
      return true;
    } catch {
      return false;
    }
  });
}

async function buscarArchivos({ texto = '', tipo = 'todos', carpeta = null, maximo = 25 } = {}) {
  const raices = carpeta ? [carpeta] : carpetas();
  if (carpeta) {
    if (!path.isAbsolute(carpeta)) throw new Error('`carpeta` tiene que ser una ruta completa.');
    let esCarpeta = false;
    try {
      esCarpeta = fs.statSync(carpeta).isDirectory();
    } catch {
      // Se dice abajo.
    }
    if (!esCarpeta) throw new Error(`No existe la carpeta ${carpeta}.`);
  }
  const palabras = sinTildes(texto).split(/\s+/).filter(Boolean);
  const hasta = Date.now() + MILISEGUNDOS;
  const hallados = [];
  const vistos = new Set();
  let entradas = 0;
  let completo = true;
  // Por niveles: lo que está a mano se encuentra antes que lo enterrado.
  let nivel = raices.map((ruta) => ruta);
  for (let hondo = 0; nivel.length && hondo <= HONDO; hondo += 1) {
    const siguiente = [];
    for (const lugar of nivel) {
      if (entradas > ENTRADAS || Date.now() > hasta) {
        completo = false;
        break;
      }
      let contenido;
      try {
        contenido = await fs.promises.readdir(lugar, { withFileTypes: true });
      } catch {
        continue;
      }
      // Un proyecto del editor guarda sus propias copias y miniaturas.
      if (contenido.some((entrada) => entrada.name === 'concat.json')) continue;
      entradas += contenido.length;
      for (const entrada of contenido) {
        if (entrada.name.startsWith('.') || SALTAR.has(entrada.name.toLowerCase())) continue;
        const ruta = path.join(lugar, entrada.name);
        if (entrada.isDirectory()) {
          siguiente.push(ruta);
          continue;
        }
        const suTipo = tipoDe(entrada.name);
        if (!suTipo || (tipo !== 'todos' && tipo !== suTipo) || vistos.has(ruta)) continue;
        const donde = sinTildes(path.relative(raices.find((raiz) => ruta.startsWith(raiz)) || lugar, ruta));
        if (!palabras.every((palabra) => donde.includes(palabra))) continue;
        vistos.add(ruta);
        try {
          const datos = await fs.promises.stat(ruta);
          hallados.push({
            ruta,
            tipo: suTipo,
            megas: Math.round(datos.size / 1e5) / 10,
            modificado: datos.mtime.toISOString(),
          });
        } catch {
          // Se borró mientras se miraba.
        }
      }
    }
    nivel = siguiente;
  }
  hallados.sort((a, b) => b.modificado.localeCompare(a.modificado));
  return {
    archivos: hallados.slice(0, maximo),
    encontrados: hallados.length,
    busquedaCompleta: completo,
    carpetasMiradas: raices,
  };
}

module.exports = { buscarArchivos, carpetas, tipoDe };
