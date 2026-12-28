"""Arma el proyecto de ejemplo por el servidor MCP del editor. Uso: proyecto.py EXE CLIPS DESTINO"""
import json, subprocess, sys, os
exe,clips,dest=sys.argv[1:4]
clips=os.path.abspath(clips); dest=os.path.abspath(dest); os.makedirs(dest,exist_ok=True)
env=dict(os.environ,CONCAT_MCP_ROOTS=os.pathsep.join([clips,dest]))
p=subprocess.Popen([exe,'--mcp','headless'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,env=env,text=True,encoding='utf-8')
n=0
def rpc(m,params=None,note=False):
    global n
    d={'jsonrpc':'2.0','method':m,'params':params or {}}
    if not note: n+=1; d['id']=n
    p.stdin.write(json.dumps(d)+'\n'); p.stdin.flush()
    while not note:
        l=p.stdout.readline()
        if not l: raise SystemExit('el servidor se cerró')
        r=json.loads(l)
        if r.get('id')==n:
            if 'error' in r: raise SystemExit(m+': '+json.dumps(r['error']))
            return r['result']
def tool(name,/,**a):
    r=rpc('tools/call',{'name':name,'arguments':a})
    if r.get('isError'): print('ERROR',name,r['content'][0]['text'][:600]); return None
    return r.get('structuredContent') or r['content'][0]['text']
rpc('initialize',{'protocolVersion':'2025-06-18','capabilities':{},'clientInfo':{'name':'ficha','version':'1'}}); rpc('notifications/initialized',note=True)
GL=len(sys.argv)<5; name='Valparaíso en un minuto' if GL else 'Sin resplandor'; tool('project_create',location=dest,name=name,video={'width':1920,'height':1080,'rateNum':30,'rateDen':1})
P=os.path.join(dest,name)
def A(t,/,**k): return tool(t,path=P,**k)
ids=[]
for f in ['cerro al amanecer.mp4','lanchas en el muelle.mp4','casas de colores.mp4','ascensor.mp4','cerro de noche.mp4','guitarra.wav']:
    r=A('media_import',file=os.path.join(clips,f)); ids.append(r['createdId'])
A('clips_add_sequence',mediaIds=ids[:5],start=0)
t=A('timeline_read')['timeline']
cl=[c for c in t['clips']]
for c,tr in zip(cl[1:],['concat.dissolve','concat.whip-pan','concat.dissolve','concat.fade-black']):
    A('clip_update',clipId=c['id'],patch={'transitionIn':{'id':tr,'duration':.6}})
A('track_add',bottom=True); lane=A('timeline_read')['timeline']['tracks'][-1]['id']
A('clip_add',mediaId=ids[5],trackId=lane,start=0)
A('effect_layer_add',start=0,duration=7,effectId='concat.golden-hour',name='Hora dorada',trackId=None)
GL and A('effect_layer_add',start=25,duration=7,effectId='concat.glow',name='Resplandor',trackId=None)
r=A('title_add',start=.8,duration=5.2,above=True,style={'content':'Valparaíso','fontFamily':'DM Serif Display','fontSize':.19,'fontWeight':400,'color':'#fff6e6','align':'center','shadow':True},offsetY=-.27)
if r:
    c=r['createdId']
    A('keyframe_set',clipId=c,property='opacity',at=0,value=0); A('keyframe_set',clipId=c,property='opacity',at=.12,value=1); A('keyframe_set',clipId=c,property='scale',at=0,value=.94); A('keyframe_set',clipId=c,property='scale',at=1,value=1.04)
S=[(1,3.6,'El cerro despierta temprano.'),(3.9,6.6,'Primero salen las lanchas,'),(7.2,9.8,'después se abren las ventanas.'),(13.2,15.8,'Cada casa eligió su color'),(16,18.6,'y ninguna se parece a la otra.'),(19.3,21.8,'El ascensor sube y baja'),(22,24.6,'como hace más de cien años.'),(26,28.6,'De noche, el cerro'),(28.8,31.4,'se enciende solo.')]
r=A('captions_add',captions=[{'start':a,'end':b,'text':x} for a,b,x in S],style={'fontFamily':'Hanken Grotesk','fontWeight':800,'fontSize':.052,'color':'#ffffff','strokeColor':'#000000','strokeWidth':.004,'shadow':True},offsetY=.36)
t=A('timeline_read')['timeline']
for c in t['clips']:
    x=c.get('text') if isinstance(c.get('text'),str) else (c.get('text') or {}).get('content')
    m=[s for s in S if s[2]==x]
    if m:
        a,b,x=m[0]; W=x.split(); L=sum(map(len,W)); u=0; k=0; ws=[]
        for w in W:
            d=(b-a)*.92*len(w)/L; ws.append({'start':round(u,3),'end':round(u+d,3),'from':k,'to':k+len(w)}); u+=d; k+=len(w)+1
        st=dict(content=x,fontFamily='Hanken Grotesk',fontWeight=800,fontSize=.052,color='#ffffff',strokeColor='#000000',strokeWidth=.004,shadow=True,words=ws,wordLooks={'spoken':{'color':'#ffd60a'}})
        A('clip_update',clipId=c['id'],patch={'text':st})
for s in (28,) if GL else (): A('preview_frame',time=s,width=1920,height=1080,output=os.path.join(dest,f'cuadro{s}.png'))
A('project_save'); A('project_close',save=True); print(P); p.stdin.close(); p.wait(20)
