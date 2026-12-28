# Nexos Estudio Edit — guía para Claude

Copia propia del editor Concat (`jub0t/Concat`), en Rust + Slint, más una app Android en `android-native/`. El dueño no programa: háblale en español simple.

**Este repositorio es público.** Nada de claves, datos personales ni información del negocio en código, commits, PR o issues.

## Reglas

- **Nunca envíes nada a `jub0t/Concat`**: ni PR, ni issues, ni comentarios, ni menciones que enlacen allá. Solo se lee.
- Los cambios de Concat llegan cada día a la rama `sync/upstream` con un PR en este repositorio. No se integran hasta que el dueño diga «agrégalos». No trabajes en esa rama: se sobrescribe.
- **Antes de integrar algo de Concat, lee `.github/upstream-fuera.md`:** dice qué queda fuera a propósito y por qué (el Hub de cuentas y todo lo que baja estilos o efectos de sus servidores). Se resuelve dejándolo fuera, salvo que el dueño diga otra cosa, y al terminar se anota ahí lo nuevo.
- Para integrar, parte de `main` y no de `sync/upstream`, y mezcla commit por commit: así se ve de cuál viene cada choque. Un archivo que el fork borró y Concat cambió vuelve al árbol **sin marcas** `<<<<<<<`; búscalos en la lista de choques del commit de `sync/upstream`, no con grep.
- Los paquetes internos siguen llamándose `concat*` a propósito; no los renombres, porque cada sincronización chocaría. El programa sí se llama `nexosestudio`. Los cambios de marca repetidos van en `scripts/nexos/rebrand.py`.
- Mantén los cambios propios pequeños y en archivos propios cuando se pueda: menos conflictos con Concat.
- **El botón Claude edita el proyecto que está en pantalla.** Lo hacen `concat-api/src/live.rs` (la edición), `concat-server/src/screens.rs` (cómo encuentra el conector esa ventana) y `concat/src/studio/claude.rs` (la ventana). Concat planea algo parecido («live mode», su #337): si llega en una sincronización, hay que quedarse con uno solo.
- **Lo que Claude edita se ve hacer en la ventana.** Pedido del dueño: que trabaje el programa, a la vista, y no Claude por detrás. `concat-hand` convierte cada orden en lo que haría una mano (sin ventana, con pruebas), `concat/src/studio/hand.rs` busca los controles por su `accessible-id` y la mueve, y `claude-hand.slint` la dibuja. Es solo una actuación sobre el eco del documento: la edición real entra después, por `take_up`. Si cambias de nombre o de lugar un botón, un panel o una fila del inspector, revisa los nombres en `hand.rs`. Al abrir o crear un proyecto se abre una ventana; `CONCAT_MCP_WINDOW=0` lo evita en las pruebas.
- El conector (`conectores/claude`) va dentro del programa. Al cambiarlo, sube su versión en `manifest.json` y `conector.js`: es lo que hace que el botón ofrezca actualizarlo a quien ya lo tiene.
- `CONTRIBUTING.md` y `src/README.md` vienen de Concat. Sirven para lo técnico; sus trámites (firma, CLA, Discord) son para contribuir a Concat, no aquí.
- Subir una etiqueta `v*` compila todas las plataformas y crea un borrador de versión. Solo cuando el dueño lo pida.

## Compilar y probar

- Todo `cargo` se ejecuta desde `src/`, no desde la raíz.
- Requiere FFmpeg 7+ de desarrollo (`FFMPEG_DIR`), ONNX Runtime y paquetes del sistema. La receta exacta para Linux está en `.github/workflows/ci.yml`, pasos «System libraries» a «ONNX Runtime».
- **La ventana (`-p concat`) es enorme:** unos 7,5 GB de memoria y 17 minutos por compilación en CI. No la compiles dos veces a la vez ni uses `--all-targets` con ella. En una sesión en la nube, prueba solo los paquetes que tocaste (`cargo test -p concat-doc`) y deja la ventana al CI.
- Si cambiaste textos de la interfaz: `python3 scripts/locales.py --check`. Un texto nuevo va en **todos** los idiomas de `locales/`: el script solo avisa, pero una prueba del CI lo exige. Si cambiaste modelos: `python3 scripts/models.py --check`.
- **Para ver la ventana desde la nube**, si la tocaste: `CARGO_PROFILE_DEV_DEBUG=0 cargo build -p concat --bin nexosestudio` (10 minutos; pide unos 10 GB libres de disco y otros 10 de memoria de intercambio). Ábrela con `DISPLAY=:77` sobre `Xvfb :77` y `openbox`; `xdotool` aprieta e `import -window root foto.png` saca la foto. Ahí dibuja por software y avisa que no hay sonido, y es normal. El idioma se pone en `settings.json` (`"locale": "es"`).
- Lo que solo pasa en Windows se mira en las fotos que `conector-claude.yml` deja en su registro. Lo que no hayas visto, dilo: qué revisar en pantalla, en vez de afirmar que se ve bien.
