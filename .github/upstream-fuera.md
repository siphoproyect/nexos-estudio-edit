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

## Adelantados

Commits posteriores a la marca que ya están en el editor porque hicieron falta
antes de la sincronización. Al sincronizar, su parte de Rust coincide y se
mezcla sola.

| Commit de Concat | Qué hace | Cómo está aquí |
|---|---|---|
| 82622111 | Paquete .msix para la tienda de Microsoft | Con la marca propia; `rebrand.py` descarta los archivos de Concat |
