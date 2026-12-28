// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// Encuentra Nexos Estudio Edit en este computador, sin preguntar nada.
//
// En Windows puede estar en cuatro sitios, según cómo se instaló: la carpeta
// del usuario (el instalador normal), Archivos de programa (instalado para
// todos, o el .msi), la carpeta que la persona eligió (queda anotada en el
// registro) o la tienda de Microsoft, que solo deja un acceso `nexosestudio`.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const CARPETA = 'Nexos Estudio Edit';
// El AppId de assets/windows/nexosestudio.iss, que no cambia nunca.
const CLAVE = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{7B1E5C3A-3B9E-4F0B-9C6D-2F1D0C0A0C47}_is1';

// lstat y no exists: el acceso de la tienda es un enlace especial que Node no
// sabe seguir, y existsSync dice que no está.
function hay(ruta) {
  try {
    return !fs.lstatSync(ruta).isDirectory();
  } catch {
    return false;
  }
}

function delRegistro(entorno) {
  const reg = path.win32.join(entorno.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
  for (const raiz of ['HKCU', 'HKLM']) {
    try {
      const salida = execFileSync(reg, ['query', `${raiz}\\${CLAVE}`, '/v', 'InstallLocation', '/reg:64'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const linea = /InstallLocation\s+REG_SZ\s+(.+?)\s*$/m.exec(salida);
      if (linea) return path.win32.join(linea[1], 'nexosestudio.exe');
    } catch {
      // No está anotado en esta raíz.
    }
  }
  return null;
}

/** Los sitios donde puede estar, del más probable al menos. */
function candidatos(plataforma = process.platform, entorno = process.env, casa = os.homedir()) {
  if (plataforma === 'win32') {
    const w = path.win32;
    const local = entorno.LOCALAPPDATA || w.join(casa, 'AppData', 'Local');
    return [
      { origen: 'instalador', ruta: w.join(local, 'Programs', CARPETA, 'nexosestudio.exe') },
      { origen: 'instalador', ruta: () => delRegistro(entorno) },
      ...[entorno.ProgramW6432, entorno.ProgramFiles]
        .filter(Boolean)
        .map((base) => ({ origen: 'instalador', ruta: w.join(base, CARPETA, 'nexosestudio.exe') })),
      { origen: 'tienda', ruta: w.join(local, 'Microsoft', 'WindowsApps', 'nexosestudio.exe') },
    ];
  }
  if (plataforma === 'darwin') {
    const dentro = path.posix.join(`${CARPETA}.app`, 'Contents', 'MacOS', 'nexosestudio');
    return ['/Applications', path.posix.join(casa, 'Applications')].map((base) => ({
      origen: 'aplicaciones',
      ruta: path.posix.join(base, dentro),
    }));
  }
  return [{ origen: 'sistema', ruta: '/usr/bin/nexosestudio' }];
}

/**
 * `{ ruta, origen }` del programa, o null si no está instalado.
 * NEXOS_ESTUDIO_EXE manda sobre todo lo demás, para quien compila el suyo.
 */
function buscarPrograma() {
  const elegido = process.env.NEXOS_ESTUDIO_EXE;
  if (elegido && hay(elegido)) return { ruta: elegido, origen: 'elegido' };
  for (const { origen, ruta } of candidatos()) {
    const real = typeof ruta === 'function' ? ruta() : ruta;
    if (real && hay(real)) return { ruta: real, origen };
  }
  return null;
}

module.exports = { buscarPrograma, candidatos };
