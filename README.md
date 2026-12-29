<p align="center">
  <img src="assets/brand/nexosestudio-mark.png" alt="Nexos Estudio Edit" width="110" />
</p>

<h1 align="center">Nexos Estudio Edit</h1>
<h3 align="center">Editor de video libre, local y sin marca de agua.</h3>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/Licencia-AGPL%20v3-0568FD?style=flat" alt="AGPL-3.0-or-later" /></a>
  <a href="https://github.com/siphoproyect/nexos-estudio-edit/releases"><img src="https://img.shields.io/github/downloads/siphoproyect/nexos-estudio-edit/total?style=flat&label=Descargas" alt="Descargas" /></a>
</p>

---

## Qué es

Nexos Estudio Edit es un editor de video para macOS, Windows, Linux y Android. Corta,
rotula, subtitula solo, aísla voces, quita fondos y exporta en 4K. Todo ocurre en
tu máquina: no sube nada, no pide cuenta, no pone marca de agua y funciona sin
internet una vez bajados los modelos.

- 🚫 Sin marca de agua, sin cuenta, sin suscripción.
- 🔒 100 % local. La IA también. Funciona offline.
- 💬 Subtítulos automáticos en el idioma que hables.
- 🎤 Aislamiento de voz, texto a voz y clonación de voz.
- 🧍 Quitar fondo, chroma y máscaras con keyframes.
- ✨ Más de 100 efectos, filtros y transiciones.
- 🎞️ Keyframes, rampas de velocidad, multipista y multitimeline.
- 📤 Exporta H.264, HEVC y AV1 hasta 4K 60 con el codificador del equipo.
- 🤖 **Con Claude**: le dices lo que quieres y el programa lo hace a la vista. Ves la mano abrir paneles, cortar, arrastrar clips y escribir títulos.
- 🔌 Servidor MCP incorporado (`nexosestudio --mcp`), para otros agentes de IA.

## Descargar

Los instaladores de cada plataforma están en
[Releases](https://github.com/siphoproyect/nexos-estudio-edit/releases).

- **Windows** · `NexosEstudio-*-windows-x86_64-setup.exe`. Si SmartScreen lo frena: *Más información* › *Ejecutar de todas formas*.
- **macOS** · `NexosEstudio-*-macos-arm64.dmg` (Apple Silicon) o `-x86_64.dmg` (Intel). Si macOS se niega a abrirlo: `xattr -dr com.apple.quarantine "/Applications/Nexos Estudio Edit.app"`.
- **Linux** · `.deb`, `.rpm`, `.AppImage` y paquete de Arch.

Qué datos toca la app y cuándo se conecta a internet: [política de privacidad](PRIVACIDAD.md).

## Para agentes de IA (MCP)

**Con la app Claude para escritorio**, aprieta el botón **Claude** del editor y pídele en
español lo que quieres: [cómo funciona](docs/CONECTOR_CLAUDE.md).

Nexos Estudio Edit trae un servidor [MCP](https://modelcontextprotocol.io) dentro de la
app. Para otros programas, apunta tu cliente al binario con el argumento `--mcp` y el agente puede crear
proyectos, importar material, cortar, rotular, subtitular, aplicar efectos y
exportar. Los detalles están en [`docs/MCP.md`](docs/MCP.md).

```sh
claude mcp add nexosestudio -- "/Applications/Nexos Estudio Edit.app/Contents/MacOS/nexosestudio" --mcp
```

## Origen y licencia

**Nexos Estudio Edit es un fork de [Concat](https://github.com/jub0t/Concat)**, el editor
de video libre creado por **Jareer Abdullah** ([@jub0t](https://github.com/jub0t)).
Casi todo el mérito del código es suyo. Este fork cambia el nombre, el ícono, el
identificador de la aplicación y el canal de actualizaciones; lo demás viene de
Concat y se sincroniza con él.

El nombre y el logo de Concat **no** se usan aquí: su política de marca pide que un
build modificado lleve nombre e ícono propios, y eso es exactamente lo que hace
este repositorio.

Nexos Estudio Edit se distribuye bajo la **GNU Affero General Public License, versión 3 o
posterior** ([`LICENSE`](LICENSE)), igual que Concat. En concreto, eso significa:

- Puedes usarlo, estudiarlo, modificarlo, redistribuirlo y **cobrarlo**.
- A quien reciba el programa hay que **entregarle también el código fuente completo**
  bajo esta misma licencia, incluido si lo usa a través de la red.
- Quien lo reciba queda libre de volver a repartirlo, gratis o no.
- No se puede cerrar el código ni cambiarle la licencia.

Lo que no cubre la AGPL y conviene tener claro: los avisos de copyright de Jareer
Abdullah se conservan en cada archivo, y este proyecto **no** puede vender licencias
comerciales de Concat; esas solo las otorga su autor por escrito
([`LICENSING.md`](LICENSING.md)).

Los componentes de terceros mantienen sus propias licencias; están listados en
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). Ni la AGPL ni nada aquí otorga
derechos sobre patentes de códecs como H.264, HEVC o AAC.

## Cómo se mantiene al día

Un flujo de GitHub Actions ([`upstream-sync.yml`](.github/workflows/upstream-sync.yml))
revisa el repositorio de Concat todos los días, trae los cambios nuevos y abre un
Pull Request con ellos. Si no hay conflictos, se integra solo.
