#!/usr/bin/env python3
"""Aplica la marca de Nexos Estudio Edit a un árbol de Concat (jub0t/Concat).

Lo usa el workflow «Sincronizar con upstream»: rebrandea la versión de Concat
que ya estaba integrada y la nueva, y mezcla la diferencia entre las dos sobre
main. Así los cambios de marca nunca chocan con lo que trae Concat, y solo
quedan en conflicto los archivos donde el fork tiene cambios propios.

Uso: rebrand.py DIRECTORIO
"""
import os
import re
import sys

# Archivos de Concat que el fork no lleva.
BORRAR = [
    r"CLA\.md",
    r"docs/README\.[^/]+\.md",
    r"assets/brand/(concat-|x-banner-)[^/]*",
    r"assets/(new_)?concat[^/]*",
    r"assets/editor(-dark)?\.png",
    r"assets/proxyon_sponsor_logo\.png",
    r"assets/icons/concat[^/]*",
    # El paquete para la tienda de Microsoft: el fork tiene el suyo, con su
    # marca, hecho a partir del commit 82622111 de Concat. Si Concat mejora el
    # suyo, se trae a mano.
    r"assets/windows/(store/.*|AppxManifest\.xml|priconfig\.xml)",
    r"scripts/ci/(pack|smoke)-msix\.ps1",
    # El Hub de Concat: la cuenta y la biblioteca que se baja de sus
    # servidores (.github/upstream-fuera.md). El fork no los lleva, así que
    # un cambio de Concat en ellos no debe volver a traerlos: sin esto, cada
    # sincronización los dejaba otra vez en el árbol. Si el dueño decide
    # sumar algo de aquí, se quita su línea y se trae a mano.
    r"src/crates/concat-host/src/(account|carried|packs)\.rs",
    r"src/crates/concat-host/src/packs/.*",
    r"src/crates/concat/src/panes/account\.rs",
    r"src/crates/concat/src/studio/(listed|text_shelf)\.rs",
    r"src/crates/concat/ui/dialogs/account\.slint",
    r"src/crates/concat/ui/inspector/library(-note)?\.slint",
    r"src/crates/concat/ui/primitives/fetch-mark\.slint",
    # El panel que arma un estilo de texto por partes, que Concat hizo sobre
    # los estilos del Hub. Aquí los estilos vienen dentro del programa.
    r"src/crates/concat-host/src/(finish|look_parts|text_presets)\.rs",
    r"src/crates/concat-host/(src/text_presets|text-presets)/.*",
    r"src/crates/concat-host/examples/text_cards\.rs",
    r"src/crates/concat-text/src/finish(\.rs|/.*)",
    r"src/crates/concat/src/studio/look_panel\.rs",
    r"src/crates/concat/ui/inspector/look-panel\.slint",
    # Las licencias de Concat: el fork tiene su propio LICENSING.md.
    r"LICENSE-(COMMERCIAL|FREE)\.md",
]

# Archivos y carpetas que cambian de nombre (prefijo viejo -> nuevo).
MOVER = [
    ("android-native/app/src/main/java/app/concat/editor/",
     "android-native/app/src/main/java/cl/nexosestudio/app/"),
    ("android-native/app/src/native/java/app/concat/editor/",
     "android-native/app/src/native/java/cl/nexostudios/app/"),
    ("assets/windows/concat.iss", "assets/windows/nexosestudio.iss"),
    ("assets/windows/concat.wxs", "assets/windows/nexosestudio.wxs"),
]
RENOMBRAR_ARCHIVO = {"ConcatNative.kt": "NexosNative.kt"}

# Reemplazos de texto: (archivos a los que aplica, patrón, reemplazo).
# Son solo los cambios de marca mecánicos, los que el fork hizo igual en
# todas partes. Los retoques a mano (README, instaladores, URLs de updates,
# textos sueltos en el código) viven en main y la mezcla los respeta.
TODO = r".*"
LOCALES = r"src/crates/concat/locales/[^/]+\.json"
TEXTO = [
    (TODO, r"app\.concat\.editor", "cl.nexosestudio.app"),
    (TODO, r"\bConcatNative\b", "NexosNative"),
    # En las traducciones, la marca en los textos (no en las claves).
    (LOCALES, r'(?<=": ")(.*)', None),
]
TEXTO = [(re.compile(f + "$"), re.compile(a), b) for f, a, b in TEXTO]
MARCA = re.compile(r"(?<![\w-])Concat(?![\w])")


def valor_con_marca(m):
    return MARCA.sub("Nexos Estudio Edit", m.group(0))
BORRAR = [re.compile(p + r"$") for p in BORRAR]


def es_texto(datos: bytes) -> bool:
    if b"\0" in datos[:8192]:
        return False
    try:
        datos.decode("utf-8")
        return True
    except UnicodeDecodeError:
        return False


def main(raiz: str) -> None:
    raiz = os.path.abspath(raiz)
    rutas = []
    for d, carpetas, archivos in os.walk(raiz):
        if ".git" in carpetas:
            carpetas.remove(".git")
        for a in archivos:
            rutas.append(os.path.relpath(os.path.join(d, a), raiz).replace(os.sep, "/"))

    for rel in sorted(rutas):
        origen = os.path.join(raiz, rel)
        if os.path.islink(origen):
            continue
        if any(p.match(rel) for p in BORRAR):
            os.remove(origen)
            continue
        nuevo = rel
        for viejo, reemplazo in MOVER:
            if nuevo.startswith(viejo) or nuevo == viejo:
                nuevo = reemplazo + nuevo[len(viejo):]
                break
        base = os.path.basename(nuevo)
        if base in RENOMBRAR_ARCHIVO:
            nuevo = nuevo[: -len(base)] + RENOMBRAR_ARCHIVO[base]
        modo = os.stat(origen).st_mode
        with open(origen, "rb") as f:
            datos = f.read()
        if es_texto(datos):
            texto = datos.decode("utf-8")
            for archivos, patron, reemplazo in TEXTO:
                if archivos.match(nuevo):
                    texto = patron.sub(reemplazo or valor_con_marca, texto)
            datos = texto.encode("utf-8")
        destino = os.path.join(raiz, nuevo)
        if nuevo != rel:
            os.remove(origen)
            os.makedirs(os.path.dirname(destino), exist_ok=True)
        with open(destino, "wb") as f:
            f.write(datos)
        os.chmod(destino, modo)

    # Carpetas que quedaron vacías tras mover o borrar.
    for d, carpetas, archivos in os.walk(raiz, topdown=False):
        if ".git" in d.split(os.sep):
            continue
        if d != raiz and not os.listdir(d):
            os.rmdir(d)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
