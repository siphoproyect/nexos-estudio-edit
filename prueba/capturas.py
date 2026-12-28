"""Abre el editor instalado y guarda capturas. Uso: capturas.py EXE PROYECTO SALIDA"""
import subprocess, sys, time, os, json
import pyautogui as g
g.FAILSAFE=False
exe,proj,out=sys.argv[1:4]; os.makedirs(out,exist_ok=True)
def snap(n): g.moveTo(1919,560); time.sleep(.6); g.screenshot().save(os.path.join(out,n+'.png')); print('captura',n,g.size(),flush=True)
steps=json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'pasos.json'),encoding='utf-8'))
def run(args,seq):
    p=subprocess.Popen([exe]+args)
    for s in seq:
        k=s[0]
        if k=='espera': time.sleep(s[1])
        elif k=='clic': g.moveTo(s[1],s[2],.2); g.click(); time.sleep(s[3] if len(s)>3 else 1.5)
        elif k=='tecla': g.hotkey(*s[1].split('+')); time.sleep(1.2)
        elif k=='escribe': g.write(s[1],interval=.03); time.sleep(.8)
        elif k=='rueda': g.moveTo(s[2],s[3]); g.scroll(s[1]); time.sleep(1)
        elif k=='foto': snap(s[1])
        if p.poll() is not None: print('se cerró',p.returncode,flush=True); break
    subprocess.run(['taskkill','/f','/im','nexosestudio.exe'],capture_output=True) if os.name=='nt' else p.kill(); time.sleep(3)
run([],steps['inicio']); run(['--project',proj],steps['editor'])
