// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// El programa instalado, corriendo sin ventana como `nexosestudio --mcp
// headless`, y la conversación con él: JSON-RPC, un mensaje por línea.
//
// Se enciende cuando hace falta y se apaga cuando nadie lo usa. Encendido
// tiene tomados el programa y las carpetas de los proyectos: Windows no
// podría actualizarlo, ni la persona abrir en la ventana lo que se editó.

const { spawn } = require('child_process');

class SinPrograma extends Error {}
class SeCerro extends Error {}
/** El programa contestó con un error del protocolo, que se pasa tal cual. */
class Rechazo extends Error {
  constructor(error) {
    super(error.message);
    this.error = error;
  }
}

const ARRANQUE = 60000;

class Motor {
  constructor({ buscar, registro = () => {}, version = '0' }) {
    this.buscar = buscar;
    this.registro = registro;
    this.version = version;
    this.programa = null;
    this.proceso = null;
    this.listo = null;
    this.despidiendose = null;
    this.numero = 0;
    this.pendientes = new Map();
    /** Se llama con `true` si se cayó solo, `false` si se apagó a propósito. */
    this.alCerrar = () => {};
  }

  get encendido() {
    return this.proceso !== null;
  }

  /** Lo enciende si no lo está, y espera a que conteste. */
  encender() {
    if (!this.listo) {
      this.listo = this.#encender().catch((error) => {
        this.listo = null;
        throw error;
      });
    }
    return this.listo;
  }

  async #encender() {
    // El anterior suelta sus proyectos al terminar, no antes.
    await this.despidiendose;
    const programa = this.buscar();
    if (!programa) throw new SinPrograma('Nexos Estudio Edit no está instalado');
    this.programa = programa;
    this.registro(`encendiendo ${programa.ruta}`);
    const proceso = spawn(programa.ruta, ['--mcp', 'headless'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.proceso = proceso;
    let cerrado = false;
    const cerrar = (motivo) => {
      if (cerrado) return;
      cerrado = true;
      if (this.proceso === proceso) {
        this.proceso = null;
        this.listo = null;
      }
      const aProposito = proceso.apagando === true;
      this.registro(`apagado: ${motivo}`);
      for (const [id, pendiente] of this.pendientes) {
        if (pendiente.proceso !== proceso) continue;
        this.pendientes.delete(id);
        pendiente.falla(new SeCerro(motivo));
      }
      this.alCerrar(!aProposito);
    };
    proceso.on('error', (error) => cerrar(error.message));
    proceso.on('close', (codigo, senal) => cerrar(senal ? `señal ${senal}` : `código ${codigo}`));
    proceso.stdin.on('error', () => {});
    proceso.stderr.setEncoding('utf8');
    proceso.stderr.on('data', (texto) => this.registro(texto.trimEnd()));
    let resto = '';
    proceso.stdout.setEncoding('utf8');
    proceso.stdout.on('data', (texto) => {
      const lineas = (resto + texto).split('\n');
      resto = lineas.pop();
      for (const linea of lineas) if (linea.trim()) this.#recibir(linea);
    });

    const plazo = setTimeout(() => proceso.kill(), ARRANQUE);
    try {
      await this.#pedir(proceso, 'initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        // Por aquí sabe el editor que Claude ya está conectado, y con qué
        // versión del conector; ver concat-host/src/claude.rs.
        clientInfo: { name: 'nexos-estudio-edit-claude', version: this.version },
      }).promesa;
    } finally {
      clearTimeout(plazo);
    }
    this.#escribir(proceso, { jsonrpc: '2.0', method: 'notifications/initialized' });
  }

  #escribir(proceso, mensaje) {
    proceso.stdin.write(`${JSON.stringify(mensaje)}\n`);
  }

  #pedir(proceso, metodo, params, alAvanzar) {
    this.numero += 1;
    const id = this.numero;
    if (alAvanzar) params = { ...params, _meta: { progressToken: id } };
    const promesa = new Promise((bien, falla) => {
      this.pendientes.set(id, { bien, falla, alAvanzar, proceso });
    });
    this.#escribir(proceso, { jsonrpc: '2.0', id, method: metodo, params });
    const cancelar = () => {
      if (!this.pendientes.delete(id)) return;
      this.#escribir(proceso, { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } });
    };
    return { promesa, cancelar };
  }

  #recibir(linea) {
    let mensaje;
    try {
      mensaje = JSON.parse(linea);
    } catch {
      this.registro(`línea que no se entiende: ${linea.slice(0, 200)}`);
      return;
    }
    if (mensaje.method === 'notifications/progress') {
      this.pendientes.get(mensaje.params?.progressToken)?.alAvanzar?.(mensaje.params);
      return;
    }
    const pendiente = this.pendientes.get(mensaje.id);
    if (!pendiente) return;
    this.pendientes.delete(mensaje.id);
    if (mensaje.error) pendiente.falla(new Rechazo(mensaje.error));
    else pendiente.bien(mensaje.result);
  }

  /** Un pedido al programa, encendiéndolo si hace falta. */
  async pedir(metodo, params, { alAvanzar, alCancelable } = {}) {
    await this.encender();
    const { promesa, cancelar } = this.#pedir(this.proceso, metodo, params, alAvanzar);
    alCancelable?.(cancelar);
    return promesa;
  }

  /** Lo apaga con calma: cierra su entrada y lo deja terminar. */
  apagar(plazo = 10000) {
    const proceso = this.proceso;
    if (!proceso) return this.despidiendose || Promise.resolve();
    proceso.apagando = true;
    // Desde ya no recibe pedidos: el próximo enciende uno nuevo.
    this.proceso = null;
    this.listo = null;
    this.despidiendose = new Promise((listo) => {
      const aLaFuerza = setTimeout(() => proceso.kill(), plazo);
      proceso.once('close', () => {
        clearTimeout(aLaFuerza);
        listo();
      });
      proceso.stdin.end();
    }).then(() => {
      this.despidiendose = null;
    });
    return this.despidiendose;
  }
}

module.exports = { Motor, SinPrograma, SeCerro, Rechazo };
