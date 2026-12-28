# Edita tus videos hablando con Claude

Con este conector le pides a Claude lo que quieres, con tus palabras, y él edita el video con Nexos Estudio Edit en tu computador.

## Qué necesitas

- **Nexos Estudio Edit** instalado, versión 0.2.14 o más nueva.
- **La app Claude para escritorio**, en el mismo computador. No funciona desde el teléfono ni desde la página web.

## Instalarlo

1. Haz doble clic en el archivo `Nexos-Estudio-Edit-para-Claude.mcpb`.
2. En la ventana de Claude que se abre, pulsa **Instalar**.

Si el doble clic no abre Claude, arrastra el archivo a la ventana de Claude.

No hay que configurar nada más: el conector encuentra solo el editor. La primera vez que use cada función, Claude te pedirá permiso.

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

- **Tus videos originales no se tocan.** Claude trabaja en un proyecto aparte.
- **No edita el proyecto que tienes abierto en la ventana.** Guárdalo y ciérralo ahí primero, y Claude podrá seguirlo. Cuando él termine, pídele que te lo abra.
- **Claude no oye el video.** Para los subtítulos, dale el texto. O genera los subtítulos automáticos dentro del editor.
- **Todo se guarda en tu carpeta personal** (Videos, Documentos y las demás), no en otros discos.
- **Qué ve Claude:** los nombres de los archivos que busca, los datos del proyecto y las imágenes que mira para revisar. El video completo no sale de tu computador.
- El conector no cuesta nada. Usa tu cuenta de Claude, con sus límites de siempre.

## Si algo falla

- **«Nexos Estudio Edit no está instalado»:** instálalo con su instalador normal y pídelo de nuevo. No hace falta reiniciar Claude.
- **Claude no parece conocer el editor:** dile «usa Nexos Estudio Edit». Si sigue igual, revisa en Claude, en **Configuración > Extensiones**, que esté encendido.
- **Para quitarlo:** en esa misma pantalla.

---

El código está en [`conectores/claude`](../conectores/claude). Para conectar otros programas que hablen MCP, mira [MCP.md](MCP.md).
