# Cambios de Concat que este editor deja fuera a propósito

La sincronización diaria parte de `.github/upstream-sync.sha`. Estos commits
de Concat ya pasaron esa marca pero no están en el editor. Si Concat los
vuelve a tocar, la sincronización puede marcar choques en esos archivos:
se resuelven dejándolos fuera, salvo que el dueño diga otra cosa.

| Commit de Concat | Qué hace | Por qué queda fuera |
|---|---|---|
| a8b1a16e, 91daf339 | Inicio de sesión en el Hub de Concat | Lo pidió el dueño (10 dic 2026) |
| a5c81306 | Efectos, filtros y transiciones bajados del Hub de Concat | Depende del Hub y llama a los servidores de Concat en cada inicio |
| f8d8e421 | Interruptor de esa descarga en Ajustes | Sin la descarga no sirve |
| 944362cd | Lista firmada de esos paquetes | Parte de la misma descarga |
| 08b59d72 | El proyecto guarda copia de los efectos bajados | Está atado a la descarga del Hub |
| 1fe16cc3 | Vista previa de paquetes en la línea de comandos | Herramienta para crear paquetes de esa biblioteca |
| 89a88f7b | Textos de licencia de Concat (licencia gratis y comercial) | El editor tiene sus propios LICENSING.md y TRADEMARK.md |
| 95d9b7f4 | Los estilos de texto se bajan del Hub, y panel para armar un estilo por partes | Quita del programa los 45 estilos que trae; aquí siguen incluidos y sin conexión |
| bba9c1f2 | Cada estilo o efecto de la biblioteca se baja por separado | Parte de la misma descarga. Se tomó solo el arreglo del doble clic (ver abajo) |
| 686835c7 | Los estilos de texto del Hub se bajan solos al abrir | Parte de la misma descarga |
| 510aab53 | Menú de la cuenta del Hub | Sin cuenta no sirve |
| 049ccd08 | Compilación nocturna de los instaladores | Los workflows son los de este editor |
| a717cb58, 4bb893af | Concat retira su política de firma de código | La quitó porque su biblioteca se conecta sola al abrir; aquí no pasa y la política sigue siendo cierta |
| e6b96b3f, f7e429c0, 81012e14 | README de Concat y sus traducciones | El editor tiene su propio README |

## Tomados en parte

De estos commits entró lo que no depende del Hub.

| Commit de Concat | Qué entró | Qué no |
|---|---|---|
| bba9c1f2 | Un doble clic en una tarjeta de texto, forma, efecto o transición agrega una cosa y no tres | La descarga por partes |
| 62476a4e | La columna de páginas, los ajustes de color y la mejora de imagen | En la página de Texto, las categorías del Hub: aquí son Estilos e Idiomas, con los estilos incluidos |
| 9db5bb0e | Las carpetas del panel de medios | `Doc::packages`, que solo usa la copia de efectos bajados |
| 83947bce | Las comprobaciones de archivos, enlaces y direcciones | Las del inicio de sesión en el Hub |
| e37ef024, 00d2365a | El FFmpeg ya hecho para Mac Intel, en `build-app.yml` | El workflow que lo compila: se usa el paquete que publica Concat |

## Adelantados

Commits posteriores a la marca que ya están en el editor porque hicieron falta
antes de la sincronización. Al sincronizar, su parte de Rust coincide y se
mezcla sola.

| Commit de Concat | Qué hace | Cómo está aquí |
|---|---|---|
| 82622111 | Paquete .msix para la tienda de Microsoft | Con la marca propia; `rebrand.py` descarta los archivos de Concat |
