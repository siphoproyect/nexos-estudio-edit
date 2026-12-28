# Edita tus videos hablando con Claude

Le pides a Claude lo que quieres, con tus palabras, y el video se edita en Nexos Estudio Edit, en tu computador y a la vista: el programa se abre solo y ves cada paso.

## Empezar

En Nexos Estudio Edit, aprieta **Claude**, arriba a la derecha. La primera vez te pide conectarlo: pulsa **Conectar** y, en la ventana que te muestra Claude, **Instalar**.

Desde ahí, el botón abre Claude con tu proyecto ya escrito en el mensaje. Dile lo que quieres y envíalo.

También puedes empezar desde Claude, sin abrir nada: pídele un video y Nexos Estudio Edit se abre en tu pantalla con el proyecto.

## Mientras edita

Una mano que dice **Claude** trabaja en la ventana: abre los paneles, lleva los clips a la línea de tiempo, corta, escribe los títulos y exporta. Arriba, una barra dice qué está haciendo.

- **¿Va lento?** Haz clic en cualquier parte del editor y ese paso termina al instante.
- **¿No es lo que querías?** Pulsa **Detener**, en la barra. El paso que iba a medias no se hace.
- **Ctrl+Z** deshace lo que hizo, paso por paso.

## Qué necesitas

- **Nexos Estudio Edit** instalado, versión 0.2.17 o más nueva para verlo trabajar. La 0.2.16 tiene el botón, pero los cambios aparecen de golpe. Con la 0.2.14 y la 0.2.15 el conector funciona, pero se instala como se explica abajo y no edita el proyecto que tienes abierto.
- **La app Claude para escritorio**, en el mismo computador. No funciona desde el teléfono ni desde la página web.

## Instalarlo sin el botón, en Windows

Primero ten la [app Claude de escritorio](https://claude.com/download) instalada y abierta con tu cuenta.

1. Abre `Conector-Claude-Nexos.zip` con doble clic.
2. Haz doble clic en el programa que viene adentro, `Poner-Nexos-Estudio-Edit-en-Claude`, y pulsa **Continuar**.
3. Claude se abre y te muestra el conector. Pulsa **Instalar** (puede decir **Install**).

No hay que configurar nada más: el conector encuentra solo el editor. La primera vez que use cada función, Claude te pedirá permiso.

**Si Windows muestra «Windows protegió su PC»:** pulsa **Más información** y luego **Ejecutar de todas formas**. Sale porque el programa no lleva firma digital de pago.

**Si Claude no muestra nada:** espera a que termine de abrirse y pulsa **Mostrar otra vez** en el instalador.

## Instalarlo sin el botón, en Mac

Haz doble clic en `Nexos-Estudio-Edit-para-Claude.mcpb` y pulsa **Instalar** en la ventana de Claude. En Windows ese archivo no se abre con doble clic, porque la app Claude no se anota para abrirlo; por eso existe el instalador.

## Qué le puedes pedir

- «Busca el video que grabé ayer y quítale los primeros 5 segundos.»
- «Une estos tres videos en uno vertical para TikTok, con una transición suave.»
- «Ponle al principio un título que diga "Cambio de pantalla en 20 minutos".»
- «Ponle estos subtítulos: …» y pegas el texto.
- «Agrega la música que está en Descargas, bajita, y que termine de a poco.»
- «Pon en cámara lenta del segundo 8 al 12.»
- «Muéstrame cómo se ve en el segundo 3.»
- «Expórtalo a mi carpeta de Videos.»
- «Ábrelo en el editor, que lo termino yo.»

Si algo no te gusta, dile «deshaz eso».

## Lo que conviene saber

- **Tus videos originales no se tocan.**
- **Los cambios de Claude son como los tuyos.** Aparecen en la ventana, se deshacen con Ctrl+Z y puedes seguir editando a la vez.
- **Mientras exporta, no cierres el editor.** La exportación se corta.
- **Claude no oye el video.** Para los subtítulos, dale el texto. O genera los subtítulos automáticos dentro del editor.
- **Todo se guarda en tu carpeta personal** (Videos, Documentos y las demás), no en otros discos.
- **Qué ve Claude:** los nombres de los archivos que busca, los datos del proyecto y las imágenes que mira para revisar. El video completo no sale de tu computador.
- El conector no cuesta nada. Usa tu cuenta de Claude, con sus límites de siempre.

## Si algo falla

- **Windows no sabe cómo abrir el archivo:** si termina en `.mcpb` o en `.bin`, bórralo y usa el `.zip`, explicado arriba.
- **No aparece Extensiones en la app Claude:** si tu cuenta es de una empresa, puede tenerlas apagadas.
- **Dice que el proyecto está en una ventana que no lo deja editar:** aprieta el botón **Claude** del editor y pídeselo de nuevo.
- **«Nexos Estudio Edit no está instalado»:** instálalo con su instalador normal y pídelo de nuevo. No hace falta reiniciar Claude.
- **Claude no parece conocer el editor:** dile «usa Nexos Estudio Edit». Si sigue igual, revisa en Claude, en **Configuración > Extensiones**, que esté encendido.
- **Para quitarlo:** en esa misma pantalla.

---

El código está en [`conectores/claude`](../conectores/claude). Para conectar otros programas que hablen MCP, mira [MCP.md](MCP.md).
