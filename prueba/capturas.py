"""Abre el editor instalado y guarda capturas. Uso: capturas.py EXE PROYECTO SALIDA"""
import subprocess, sys, time, os, json
import pyautogui as g
g.FAILSAFE=False
exe,proj,out=sys.argv[1:4]; os.makedirs(out,exist_ok=True)
def snap(n): g.moveTo(1919,560); time.sleep(.6); g.screenshot().save(os.path.join(out,n+'.png')); print('captura',n,g.size(),flush=True)
steps=json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'pasos.json'),encoding='utf-8'))
def maximiza():
    import ctypes as c; from ctypes import wintypes as w
    u,k=c.windll.user32,c.windll.kernel32; h=[]
    @c.WINFUNCTYPE(w.BOOL,w.HWND,w.LPARAM)
    def cb(x,_):
        if u.IsWindowVisible(x):
            p=w.DWORD(); u.GetWindowThreadProcessId(x,c.byref(p)); q=k.OpenProcess(0x1000,False,p.value)
            b=c.create_unicode_buffer(500); n=w.DWORD(500)
            if q and k.QueryFullProcessImageNameW(q,0,b,c.byref(n)) and 'nexosestudio' in b.value.lower(): h.append(x)
        return True
    u.EnumWindows(cb,0)
    for x in h: u.ShowWindow(x,3); u.SetForegroundWindow(x)
    print('ventanas',len(h),flush=True); time.sleep(4)
def run(args,seq):
    p=subprocess.Popen([exe]+args)
    for s in seq:
        k=s[0]
        if k=='espera': time.sleep(s[1])
        elif k=='clic': g.moveTo(s[1],s[2],.2); g.click(); time.sleep(s[3] if len(s)>3 else 1.5)
        elif k=='tecla': g.hotkey(*s[1].split('+')); time.sleep(1.2)
        elif k=='escribe': g.write(s[1],interval=.03); time.sleep(.8)
        elif k=='rueda': g.moveTo(s[2],s[3]); g.scroll(s[1]); time.sleep(1)
        elif k=='max': maximiza()
        elif k=='foto': snap(s[1])
        if p.poll() is not None: print('se cerró',p.returncode,flush=True); break
    subprocess.run(['taskkill','/f','/im','nexosestudio.exe'],capture_output=True) if os.name=='nt' else p.kill(); time.sleep(3)
seq=lambda n:[["espera",20],["max"],["clic",1362,691,2],["clic",1000,722,8],["foto",n+"-1-22s"],["clic",1180,722,25],["foto",n+"-2-26s"],["clic",312,722,8],["foto",n+"-3-3s"]]
d=os.path.dirname(proj); con=os.path.join(d,'Valparaíso en un minuto'); sin=os.path.join(d,'Sin resplandor')
run(['--project',sin],seq('sin')); run(['--project',con],seq('con'))
exe=sys.argv[4]; run(['--project',con],seq('fuera'))
