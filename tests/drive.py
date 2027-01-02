"""Teste de ponta a ponta. Requer Chrome com --remote-debugging-port=9333.

Uso: python3 tests/drive.py URL   (capturas em tests/out/)
"""
import collections
import gzip
import itertools
import json
import math
import pathlib
import sys
import time

from cdp import Page

OUT = pathlib.Path(__file__).parent / "out"
OUT.mkdir(exist_ok=True)
fails = []


def check(name, ok, info=""):
    print("ok   " if ok else "FALHA", name, info)
    if not ok:
        fails.append(name)


def load(p, url):
    t = time.time()
    p.cmd("Page.navigate", url=url)
    while time.time() - t < 60:
        time.sleep(.2)
        if p.js("!!window.game || /Não foi/.test(document.getElementById('status')?.textContent)"):
            break
    check("carrega", p.js("!!window.game"), f"{time.time() - t:.1f}s")
    p.js("window.T=0;{let l=performance.now();(function f(n){T+=Math.min(.1,Math.max(0,n-l)/1000);l=n;requestAnimationFrame(f)})(l)}")


# O jogo anda no máximo .1 s por quadro: abaixo de 10 quadros por segundo ele fica em câmera lenta. As esperas
# contam o tempo do jogo, para o resultado não depender da máquina.
def wait(secs):
    t, end = time.time(), p.js("T") + secs
    time.sleep(secs)
    while p.js("T") < end:
        if time.time() - t > 60 + secs * 60:
            raise RuntimeError("o jogo parou de desenhar")
        time.sleep(.02)


def settle(limit=30):  # espera o mapa em volta do carro
    t, end = time.time(), p.js("T") + limit
    time.sleep(.1)
    while p.js("T") < end and time.time() - t < limit * 20:
        if p.js("!game.busy() && game.world.covers(game.car.x, game.car.y, game.world.radius)"):
            return True
        time.sleep(.1)
    return False


def pick(i):
    p.js(f"document.querySelectorAll('#places button')[{i}].click()")
    if not settle():
        check(f"lugar {i} carrega", False)
    wait(.4)


p = Page()
p.size(1280, 720)
load(p, sys.argv[1])
p.js("localStorage.clear()")
r = json.loads(p.js("JSON.stringify([game.clock.text, new Date().toLocaleTimeString('pt-BR', {timeZone: 'America/Fortaleza', hour: '2-digit', minute: '2-digit'}), document.getElementById('clock').textContent])"))
check("segue a hora de Fortaleza", r[0] == r[1] and r[0] in r[2], r)
load(p, sys.argv[1] + "?hora=12:00")  # o resto não pode depender da hora em que o teste roda
state = lambda: json.loads(p.js("JSON.stringify({x:game.car.x,y:game.car.y,a:game.car.a,v:game.car.v,st:street.textContent,h:hood.textContent,al:document.getElementById('alert').className,at:document.getElementById('alert').textContent,m:document.body.className})"))
p.shot(OUT / "menu.png")

for i in range(p.js("document.querySelectorAll('#places button').length")):
    pick(i)
    s = state()
    print("     lugar", i, s["st"], "/", s["h"])
    p.shot(OUT / f"p{i}.png")
    p.js("game.setView(2)"); wait(.3); p.shot(OUT / f"a{i}.png"); p.js("game.setView(0)")

# Todo bairro da lista leva a uma rua dentro dele.
r = json.loads(p.js("""(async()=>{const bad=[],s=document.getElementById('hoods');for(let i=0;i<s.length;i++){s.selectedIndex=i;gohood.click();
 const t=performance.now();await new Promise(r=>setTimeout(r));while(game.busy()&&performance.now()-t<15000)await new Promise(r=>setTimeout(r,20));
 if(game.busy()||hood.textContent!==s.value)bad.push([s.value,hood.textContent,street.textContent])}return JSON.stringify([s.length,bad])})()"""))
check(f"{r[0]} bairros na lista", r[0] == 121 and not r[1], r[1])

pick(0)
a = state()
p.key("ArrowUp", True); wait(5); b = state(); p.shot(OUT / "correndo.png"); p.key("ArrowUp", False)
check("acelera com a seta", b["v"] > 10, f"{b['v'] * 3.6:.0f} km/h em 5 s")
s = state(); p.key("ArrowDown", True); wait(1); check("freia", state()["v"] < s["v"] - 4); p.key("ArrowDown", False)
pick(3)
p.key("KeyW", True); wait(2); a = state()["a"]; p.key("KeyA", True); wait(.5); check("A vira à esquerda", state()["a"] > a); p.key("KeyA", False); p.key("KeyW", False)
p.key("KeyM", True); p.key("KeyM", False); check("M abre os lugares", state()["m"] == "menu")
pick(0)
p.js("game.car.a += Math.PI; game.car.v = 12"); p.key("ArrowUp", True); wait(1.7); s = state(); p.key("ArrowUp", False)
check("avisa contramão", s["at"] == "Contramão" and s["al"] == "on")
pick(0)
p.js("Object.assign(game.car, {x: 1150, y: 185, a: Math.PI / 2, v: 5})"); p.key("ArrowUp", True); wait(9); s = state(); p.key("ArrowUp", False)
check("o mar segura o carro", "mar" in s["at"] and s["al"] == "on", s)

# Carro: farol ilumina, luz de freio acende e os vidros refletem a rua (o cubo não fica vazio nem parado).
FACE = """(()=>{const c=game.model.cube,b=new Uint16Array(4*c.width*c.height);let h=0,on=0;for(let f=0;f<6;f++){game.renderer.readRenderTargetPixels(c,0,0,c.width,c.height,b,f);for(let i=0;i<b.length;i+=4){if(b[i+1])on++;h=(h*31+b[i+1])>>>0}}return JSON.stringify([on/(6*c.width*c.height),h])})()"""
pick(3)
r = [json.loads(p.js(FACE))]
p.key("ArrowUp", True); wait(4); r.append(json.loads(p.js(FACE))); p.key("ArrowUp", False)
check("os vidros refletem a cidade", r[0][0] > .9 and r[1][0] > .9 and r[0][1] != r[1][1], r)
TAIL = "game.model.shell.children.filter(o=>o.isSprite&&o.material.color.r>.9&&o.material.color.g<.1&&o.material.opacity>.1).length"
a = p.js(TAIL); p.key("ArrowDown", True); wait(.3); b = p.js(TAIL); p.key("ArrowDown", False)
check("a luz de freio acende só ao frear", a == 0 and b == 2, (a, b))
check("os faróis iluminam", p.js("game.model.beam.intensity") > 20)
p.js("game.setView(3)"); wait(.5); p.shot(OUT / "carro.png"); p.js("game.setView(0)")

# Atravessa a cidade a 130 km/h: blocos entram e saem sem pausa e sem acumular memória.
def cross(i, secs):
    pick(i)
    return json.loads(p.js("""new Promise(ok=>{const c=game.car,w=game.world,D=[],t0=performance.now(),x0=c.x,y0=c.y;let last=t0,at=0,miss=0,tiles=0,heap=0;
(function f(){const n=performance.now();D.push(n-last);at+=Math.min(100,n-last);last=n;const s=at*.036;Object.assign(c,{x:x0+s*.1,y:y0-s,z:game.H(x0+s*.1,y0-s),a:-1.5,v:0});
 if(!w.covers(c.x,c.y,300))miss++;tiles=Math.max(tiles,w.tiles.size);heap=Math.max(heap,performance.memory.usedJSHeapSize/1e6);
 if(at<SECS*1000)requestAnimationFrame(f);else{D.sort((a,b)=>a-b);const m=game.renderer.info.memory;ok(JSON.stringify({fps:Math.round(D.length/(n-t0)*1000),p99:Math.round(D[D.length*.99|0]),pior:Math.round(D[D.length-1]),miss,tiles,heap:Math.round(heap),geometrias:m.geometries,texturas:m.textures}))}})()})""".replace("SECS", str(secs))))


GPU = p.js("(()=>{const g=game.renderer.getContext(),e=g.getExtension('WEBGL_debug_renderer_info');return g.getParameter(e?e.UNMASKED_RENDERER_WEBGL:g.RENDERER)})()")


def smooth(name, r):  # sem placa de vídeo, os quadros por segundo medem a máquina, não o jogo
    if any(w in GPU for w in ("SwiftShader", "llvmpipe", "Software")):
        print("fora ", name + ": 50 quadros por segundo", f"{r['fps']} em {GPU}")
    else:
        check(name + ": 50 quadros por segundo", r["fps"] > 50, r)


r = cross(2, 40)
check("cruza a cidade sem esperar o mapa", r["miss"] == 0 and r["tiles"] < 70, r); smooth("cruza a cidade sem esperar o mapa", r)

# Dia e noite: o sol bate com a hora, e à noite os postes acendem, clareiam a rua e não pesam.
def at_hour(h):
    p.js(f"game.setClock('{h}')"); wait(.6)
    return json.loads(p.js("""(()=>{const g=game,L=g.world.lamps,b=new Uint16Array(4);if(g.night.on.value>0)g.renderer.readRenderTargetPixels(L.rt,512,512,1,1,b);let posts=0,shown=0;for(const t of g.world.tiles.values())if(t.posts){posts+=t.posts.count;shown+=t.halos.visible?1:0}
     return JSON.stringify({sol:Math.round(g.sky.alt),postes:g.night.on.value,luz:+g.sky.sun.intensity.toFixed(2),janelas:+g.night.awake.value.toFixed(2),posts,shown,mancha:b[0]})})()"""))
pick(3)
day, dusk, late, dawn = [at_hour(h) for h in ("12:00", "20:00", "03:00", "07:00")]
check("de dia: sol alto, postes apagados", day["sol"] > 45 and day["postes"] == 0 and day["shown"] == 0 and day["posts"] > 1000, day)
check("à noite: postes acesos clareiam a rua", dusk["sol"] < -15 and dusk["postes"] == 1 and dusk["shown"] > 10 and dusk["mancha"] > 0, dusk)
check("de madrugada há menos janelas acesas; de manhã tudo apaga", 0 < late["janelas"] < dusk["janelas"] and dawn["postes"] == dawn["janelas"] == 0, (late, dawn))
at_hour("20:00")
for i in (0, 2, 3, 8):
    pick(i); p.shot(OUT / f"noite{i}.png")
r = cross(2, 20)
check("cruza a cidade à noite", r["miss"] == 0, r); smooth("cruza a cidade à noite", r)
at_hour("12:00")

# Em vários bairros: bate nas paredes a 90 km/h e anda pelo eixo das ruas procurando obstáculo.
JOB = """(()=>{const dist=(x,y,q)=>{const ex=q.bx-q.ax,ey=q.by-q.ay,l=ex*ex+ey*ey,u=l?Math.max(0,Math.min(1,((x-q.ax)*ex+(y-q.ay)*ey)/l)):0;return Math.hypot(x-q.ax-ex*u,y-q.ay-ey*u)};
const g=game,c=g.car,w=g.world,K=g.kindOf,bad={};const flat=(x,y)=>{const h=g.H(x,y),f=w.floor(x,y,h);return !f.deck&&Math.abs(f.z-h)<.1};let n=0,through=0,km=0,high=0;const cx=c.x,cy=c.y;
for(const t of w.tiles.values()){if(w.gap(t.i,t.j)>500)continue;const S=t.solid,step=Math.max(1,S.n/40|0);
 for(let k=0;k<S.n;k+=step){if(S.kind[k])continue;const ax=S.seg[k*4]+t.ox,ay=S.seg[k*4+1]+t.oy,bx=S.seg[k*4+2]+t.ox,by=S.seg[k*4+3]+t.oy,d=Math.hypot(bx-ax,by-ay);if(d<6)continue;
  const nx=(by-ay)/d,ny=-(bx-ax)/d,mx=(ax+bx)/2,my=(ay+by)/2;let clear=true;
  for(const o of [-3,0,1.5,2.5,3.5,4.2,6])if(!flat(mx+nx*o,my+ny*o))clear=false;
  for(const o of [1.5,2.5,3.5,4.2])w.solids(mx+nx*o,my+ny*o,1.2,s=>{if((s.k!==k||s.t!==t)&&K(s)!==1&&dist(mx+nx*o,my+ny*o,s)<1.2)clear=false});if(!clear)continue;
  Object.assign(c,{x:mx+nx*4,y:my+ny*4,z:g.H(mx+nx*4,my+ny*4),vz:0,deck:false,slope:0,bank:0,a:Math.atan2(-ny,-nx),v:25,steer:0});for(let q=0;q<180;q++)g.step(1/120);
  n++;const o=(c.x-mx)*nx+(c.y-my)*ny;if(o<-.5&&Math.hypot(c.x-mx,c.y-my)<25)through++}
 const R=t.road;for(let k=0;k<R.n;k++){const r=t.roads[R.ref[k]];if(!r.prio)continue;const ax=R.seg[k*4]+t.ox,ay=R.seg[k*4+1]+t.oy,dx=R.seg[k*4+2]+t.ox-ax,dy=R.seg[k*4+3]+t.oy-ay,d=Math.hypot(dx,dy);
  for(let s=0;s<d;s+=2){const x=ax+dx*s/d,y=ay+dy*s/d;z=g.heightOf({t,k,ax,ay,bx:ax+dx,by:ay+dy},x,y),up=z===z,at={z:up?z:g.H(x,y),deck:up};km+=Math.min(2,d-s)/1000;if(up)high+=Math.min(2,d-s)/1000;w.solids(x,y,1.2,q=>{const kind=K(q);if(kind===1||!g.stops(q,at))return;
   if(dist(x,y,q)<(kind===2?1.15:.95)){const m=(r.name||'sem nome')+' ['+['prédio','','árvore ou poste','mar','limite','água','mureta','pilar'][kind]+']';(bad[m]=bad[m]||[]).push([Math.round(x),Math.round(y)])}})}}}
Object.assign(c,{x:cx,y:cy,z:g.H(cx,cy),v:0});return JSON.stringify({n,through,km,high,bad:Object.entries(bad).map(([k,v])=>[k,v.length,v[0]])})})()"""
hits = [0, 0, 0, 0]
bad = []
for i in range(p.js("document.querySelectorAll('#places button').length")):
    pick(i)
    r = json.loads(p.js(JOB))
    hits = [hits[0] + r["n"], hits[1] + r["through"], hits[2] + r["km"], hits[3] + r["high"]]
    bad += [b for b in r["bad"] if "[limite]" not in b[0]]
check("paredes seguram o carro", hits[0] > 500 and hits[1] == 0, f"{hits[0]} batidas, {hits[1]} atravessadas")
check(f"{hits[2]:.0f} km de ruas ({hits[3]:.0f} km em viaduto, túnel ou rampa) sem bloqueio no eixo", not bad, bad[:20])

# Ruas: placas e semáforos por perto, plantas nas áreas verdes e nos canteiros, nenhuma no asfalto.
STREET = """(()=>{const w=game.world,o={placas:0,perto:0,plantas:0,mudas:0,asfalto:[],desenhos:game.renderer.info.render.triangles};
for(const t of w.tiles.values()){o.placas+=t.street.length;o.perto+=t.street.filter(m=>m.visible).length;
 for(const m of t.plants){const a=m.instanceMatrix.array;o[m.userData.kind===2?'mudas':'plantas']+=a.length/16;
  for(let i=0;i<a.length;i+=16){const x=a[i+12]+t.ox,y=t.oy-a[i+14];w.streets(x,y,12,s=>{const r=s.t.roads[s.t.road.ref[s.k]];if(!r.prio||s.t.road.z0[s.k]===s.t.road.z0[s.k])return;
   const dx=s.bx-s.ax,dy=s.by-s.ay,u=Math.max(0,Math.min(1,((x-s.ax)*dx+(y-s.ay)*dy)/(dx*dx+dy*dy||1)));if(Math.hypot(x-s.ax-dx*u,y-s.ay-dy*u)<r.w/2)o.asfalto.push([Math.round(x),Math.round(y),r.name])})}}}
o.asfalto=[o.asfalto.length,...o.asfalto.slice(0,5)];return JSON.stringify(o)})()"""
r = {}
for i in (3, 8, 9):
    pick(i); r[i] = json.loads(p.js(STREET))
check("há placas e semáforos em volta", all(q["placas"] > 20 and 0 < q["perto"] < q["placas"] for q in r.values()), {i: (q["placas"], q["perto"]) for i, q in r.items()})
check("parques e canteiros têm árvores e arbustos", all(q["plantas"] > 400 and q["mudas"] > 50 for q in r.values()) and r[8]["plantas"] > 2000, {i: (q["plantas"], q["mudas"]) for i, q in r.items()})
check("nenhuma planta no asfalto", not any(q["asfalto"][0] for q in r.values()), {i: q["asfalto"] for i, q in r.items()})
a = p.js("game.world.street.time.value"); wait(.5); check("os semáforos andam", p.js("game.world.street.time.value") > a + .3)
heads, clash = [], 0  # nos dados: quem se cruza nunca abre junto
for f in (pathlib.Path(__file__).parent.parent / "web/tiles").glob("*.gz"):
    i, j = map(int, f.name.split(".")[0].split("_"))
    heads += [(i * 500 + x / 10, j * 500 + y / 10, g, e & 1) for k, x, y, g, e in json.loads(gzip.decompress(f.read_bytes())).get("posts", []) if k == 9]
heads.sort()
for n, (x, y, g, e) in enumerate(heads):
    for u, v, h, d in heads[n + 1:]:
        if u - x > 32:
            break
        clash += math.hypot(u - x, v - y) < 32 and abs((g - h + 90) % 180 - 90) > 60 and d == e
check("semáforos de ruas que se cruzam não abrem juntos", len(heads) > 2000 and not clash, (len(heads), clash))

# Cruzamento de ruas de blocos diferentes: o asfalto segue liso de uma à outra, de onde quer que se olhe.
# Só com o chão à vista e sem a pintura, mede a cor ao longo de cada rua; o meio-fio é bem mais claro que o asfalto.
p.js("game.place(2004.4, -1284.9, .5, true)"); settle(); wait(.3)
r = json.loads(p.js("""(()=>{const {renderer:R,camera:C,scene:S,model}=game,gl=R.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight,b=new Uint8Array(4),v=C.position.clone(),out=[],X=2004.4,Y=-1284.9,Z=game.H(X,Y),arms=[],hid=[],off=(o)=>{if(o.visible){o.visible=false;hid.push(o)}};
 off(model.root);off(game.world.mat.ground.at(-1));for(const t of game.world.tiles.values())for(const o of t.group.children)if(o.renderOrder!==-5)off(o);
 game.world.streets(X,Y,1,s=>{for(const [x,y] of [[s.ax,s.ay],[s.bx,s.by]]){const d=Math.hypot(x-X,y-Y);if(d>4&&Math.min(Math.hypot(s.ax-X,s.ay-Y),Math.hypot(s.bx-X,s.by-Y))<.2)arms.push([(x-X)/d,(y-Y)/d])}});
 for(let k=0;k<8;k++){const t=k*Math.PI/4+.2;C.position.set(X-Math.cos(t)*9,Z+6,-(Y-Math.sin(t)*9));C.lookAt(X,Z,-Y);C.updateMatrixWorld();R.render(S,C);let top=0;
  for(const [c,n] of arms)for(let r=0;r<=4;r+=.08)for(let o=-2;o<=2;o+=.5){const x=X+c*r-n*o,y=Y+n*r+c*o;v.set(x,game.H(x,y),-y).project(C);gl.readPixels((v.x+1)/2*w|0,(v.y+1)/2*h|0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,b);top=Math.max(top,b[0])}out.push(top)}
 for(const o of hid)o.visible=true;return JSON.stringify([arms.length,...out])})()"""))
check("nenhuma linha corta o cruzamento, de nenhum lado", r[0] == 4 and max(r[1:]) < 110, r)

# Emendas de viadutos e rampas: com o fundo em magenta e só as vias elevadas à vista, nada pode aparecer por entre dois trechos.
seams = collections.defaultdict(list)
for f in sorted((pathlib.Path(__file__).parent.parent / "web/tiles").glob("*.gz")):
    i, j = map(int, f.name.split(".")[0].split("_"))
    for _, prio, w, _, _, q, *z in json.loads(gzip.decompress(f.read_bytes())).get("roads", []):
        if not z or len(q) < 4 or max(t & 3 for t in z[1]) > 1:
            continue
        xs, ys = list(itertools.accumulate(q[::2])), list(itertools.accumulate(q[1::2]))
        for k, n in ((0, 1), (-1, -2)):
            seams[i * 5000 + xs[k], j * 5000 + ys[k]].append((xs[n] - xs[k], ys[n] - ys[k], w / 20))
seams = [(x / 10, y / 10, math.atan2(a[1], a[0]), min(a[2], b[2]) - .2) for (x, y), (a, b) in sorted((k, v) for k, v in seams.items() if len(v) == 2)
         if (a[0] * b[0] + a[1] * b[1]) / math.hypot(*a[:2]) / math.hypot(*b[:2]) < -.9 and min(math.hypot(*a[:2]), math.hypot(*b[:2])) > 40]
GAP = """(()=>{const {renderer:R,camera:C,scene:S,world:W}=game,gl=R.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight,b=new Uint8Array(4*w*h),v=C.position.clone(),hid=[],off=(o)=>{if(o.visible){o.visible=false;hid.push(o)}},[X,Y,A,half]=SEAM;
 for(const o of S.children)if(o!==W.group&&!o.isLight)off(o);for(const o of W.group.children)if(![...W.tiles.values()].some(t=>t.group===o))off(o);
 for(const t of W.tiles.values())for(const o of t.group.children)if(o.material!==W.mat.deck)off(o);
 let Z=null;W.streets(X,Y,1,s=>{const z=game.heightOf(s,X,Y);if(z===z&&Math.min(Math.hypot(s.ax-X,s.ay-Y),Math.hypot(s.bx-X,s.by-Y))<.1)Z=z});
 const sky=S.background;S.background=sky.clone().set(0xff00ff);const c=Math.cos(A),n=Math.sin(A);let holes=0;
 for(const side of [1,-1]){C.position.set(X+c*5*side,Z+2.5,-(Y+n*5*side));C.lookAt(X,Z,-Y);C.updateMatrixWorld();R.render(S,C);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,b);const seen=new Set();
  for(let o=-half;o<=half;o+=.01)for(let r=-.5;r<=.5;r+=.02){v.set(X+c*r-n*o,Z,-(Y+n*r+c*o)).project(C);const px=(v.x+1)/2*w|0,py=(v.y+1)/2*h|0;if(px<0||py<0||px>=w||py>=h)continue;const i=4*(py*w+px);if(b[i]-b[i+1]>50&&b[i+2]-b[i+1]>50)seen.add(i)}holes+=seen.size}
 S.background=sky;for(const o of hid)o.visible=true;return Z===null?-1:holes})()"""
r = {}
for x, y, a, half in [(2312.5, -1389, math.atan2(7.2, 4.8), 3.3)] + seams[::max(1, len(seams) // 12)]:
    p.js(f"game.place({x},{y},{a},true)"); settle(); r[x, y] = p.js(GAP.replace("SEAM", json.dumps([x, y, a, half])))
check(f"{len(r)} de {len(seams)} emendas de viadutos e rampas sem fresta", len(r) > 10 and not any(r.values()), r)

# Casa da Rua Medelim: o modelo fica rente à calçada, na rua de calçamento, e o muro segura o carro em toda a frente.
p.js("game.place(-13629.5, -7201.5, Math.PI, true)"); settle(); wait(.3); p.shot(OUT / "medelim.png")
r = json.loads(p.js("""(()=>{const g=game,c=g.car,s={...c},out=[];for(const x of [-13625.5,-13628,-13631,-13633.5]){Object.assign(c,{x,y:-7202,a:-Math.PI/2+.124,v:6,slide:0,steer:0});for(let i=0;i<90;i++)g.step(1/60);out.push(+c.y.toFixed(1))}Object.assign(c,s);
 return JSON.stringify({rua:g.at()?.r.name,y:out})})()"""))
check("a casa da Rua Medelim segura o carro em toda a frente", r["rua"] == "Rua Medelim" and all(y > -7208 for y in r["y"]), r)

# Arena Castelão: o modelo está no lugar e na altura das fotos, o bloco genérico de 27 m saiu do mapa e a esplanada
# segura o carro dos quatro lados.
p.js("game.place(-1766, -8930, Math.PI, true)"); settle(); wait(.3); p.shot(OUT / "castelao.png")
r = json.loads(p.js("""(()=>{const g=game,c=g.car,s={...c},m=g.scene.getObjectByName('castelao'),lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9],out=[];
 for(const o of m.children){o.geometry.computeBoundingBox();const b=o.geometry.boundingBox;if(o.rotation.x)continue;['x','y','z'].forEach((k,i)=>{lo[i]=Math.min(lo[i],b.min[k]+m.position[k]);hi[i]=Math.max(hi[i],b.max[k]+m.position[k])})}
 for(const [x,y,a] of [[-1779,-8890,Math.PI],[-1897,-8633,-.72],[-2090,-9016,.35],[-1862,-9152,1.57]]){Object.assign(c,{x,y,z:g.H(x,y),vz:0,a,v:8,slide:0,steer:0});for(let i=0;i<240;i++)g.step(1/60);out.push([+c.x.toFixed(1),+c.y.toFixed(1),+Math.hypot(c.x-x,c.y-y).toFixed(1)])}Object.assign(c,s);
 return JSON.stringify({lo:lo.map(Math.round),hi:hi.map(Math.round),out})})()"""))
ring = json.loads(gzip.open(OUT.parents[1] / "web/base.json.gz").read())["arena"][1][0]
ring = list(zip(*[[v / 10 for v in itertools.accumulate(ring[i::2])] for i in (0, 1)]))
inside = lambda x, y: sum((a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0] for a, b in zip(ring, ring[1:] + ring[:1])) % 2
tall = [b[0] for b in json.loads(gzip.open(OUT.parents[1] / "web/tiles/-4_-18.json.gz").read())["bld"] if b[0] > 100 and inside(-2000 + b[5][0] / 10, -9000 + b[5][1] / 10)]
check("a Arena Castelão tem modelo próprio, sem o bloco genérico", not tall and 60 < r["hi"][1] < 80 and r["lo"][0] > -2110 and r["hi"][0] < -1765, [tall, r["lo"], r["hi"]])
check("a esplanada do Castelão segura o carro dos quatro lados", all(not inside(x, y) and 1 < d < 12 for x, y, d in r["out"]), r["out"])

# Centro de Eventos: modelo no lugar dos quatro volumes do mapa; as duas frentes seguram o carro, que passa por baixo da pele.
p.js("game.place(2560, -4250, 0, true)"); settle(); wait(.3); p.shot(OUT / "eventos.png")
r = json.loads(p.js("""(()=>{const g=game,c=g.car,s={...c},m=g.scene.getObjectByName('eventos'),lo=[1e9,1e9],hi=[-1e9,-1e9],out=[];let top=0;
 for(const o of m.children){if(!o.isMesh)continue;o.geometry.computeBoundingBox();const b=o.geometry.boundingBox;lo[0]=Math.min(lo[0],b.min.x+m.position.x);hi[0]=Math.max(hi[0],b.max.x+m.position.x);lo[1]=Math.min(lo[1],-b.max.z-m.position.z);hi[1]=Math.max(hi[1],-b.min.z-m.position.z);top=Math.max(top,b.max.y)}
 for(const [x,y,a] of [[2584,-4165,0],[2591,-4240,0],[2876.7,-4246.6,Math.PI],[2869.7,-4171.6,Math.PI]]){Object.assign(c,{x,y,z:g.H(x,y),vz:0,a,v:8,slide:0,steer:0});for(let i=0;i<240;i++)g.step(1/60);out.push([+c.x.toFixed(1),+Math.hypot(c.x-x,c.y-y).toFixed(1)])}Object.assign(c,s);
 return JSON.stringify({lo:lo.map(Math.round),hi:hi.map(Math.round),top:Math.round(top),out})})()"""))
old = [b[0] for b in json.loads(gzip.open(OUT.parents[1] / "web/tiles/5_-9.json.gz").read())["bld"] if 2590 < 2500 + b[5][0] / 10 < 2870 and -4346 < -4500 + b[5][1] / 10 < -4065]
check("o Centro de Eventos tem modelo próprio, sem os blocos genéricos", not old and 20 < r["top"] < 30 and 2575 < r["lo"][0] < 2593 and 2868 < r["hi"][0] < 2886, [old, r["lo"], r["hi"], r["top"]])
check("o Centro de Eventos segura o carro dos dois lados", all(d > 1 for _, d in r["out"]) and all(x < 2602 for x, _ in r["out"][:2]) and all(x > 2858 for x, _ in r["out"][2:]), r["out"])

# Os prédios de web/sites.js e as igrejas de web/churches.js: o modelo está sobre o contorno do mapa, na altura esperada (do chão ao ponto mais alto), e
# os volumes genéricos saíram. Quem bate de frente em qualquer lado maior fica fora do contorno; já a rua que passa por
# baixo do hall do aeroporto e da cobertura da rodoviária continua livre.
base = json.loads(gzip.open(OUT.parents[1] / "web/base.json.gz").read())
line = lambda r: list(zip(*[[v / 10 for v in itertools.accumulate(r[i::2])] for i in (0, 1)]))
within = lambda x, y, r: sum((a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0] for a, b in zip(r, r[1:] + r[:1])) % 2
# Nenhum prédio sobre o asfalto das vias públicas (tools/recorte.py), nos blocos onde havia mais deles.
over, seen = [], 0
for i, j in ((-12, -2), (-3, -20), (-4, -20), (-8, 1), (2, -21), (-5, -2), (-18, 6)):
    d = json.loads(gzip.open(OUT.parents[1] / f"web/tiles/{i}_{j}.json.gz").read())
    cells = collections.defaultdict(list)  # prédios por quadrado de 20 m
    for q in (line(b[5]) for b in d["bld"] if b[4] != 10):
        (x0, x1), (y0, y1) = ((int(min(v) // 20), int(max(v) // 20)) for v in zip(*q))
        for c in itertools.product(range(x0, x1 + 1), range(y0, y1 + 1)):
            cells[c].append(q)
    for r in d["roads"]:
        if r[1] < 1 or len(r) > 6:
            continue
        pts = line(r[5])
        for a, b in zip(pts, pts[1:]):
            d = math.dist(a, b) or 1
            n, e = max(1, round(d / 2)), (r[2] / 20 - .15) / d  # no eixo e nas duas bordas do asfalto
            for x, y in ((a[0] + (b[0] - a[0]) * (k + .5) / n - (b[1] - a[1]) * s, a[1] + (b[1] - a[1]) * (k + .5) / n + (b[0] - a[0]) * s) for k in range(n) for s in (-e, 0, e)):
                seen += 1
                over += [[i * 500 + round(x), j * 500 + round(y)] for q in cells.get((x // 20, y // 20), ()) if within(x, y, q)]
check("nenhum prédio em cima da rua", seen > 1000 and not over, (seen, over[:5]))

# Placas de tools/sinais.py: existem de todos os tipos e nenhuma fica no asfalto.
kinds, inside = collections.Counter(), []
for f in sorted((OUT.parents[1] / "web/tiles").glob("*.json.gz")):
    d, near = json.loads(gzip.decompress(f.read_bytes())), collections.defaultdict(list)
    new = [v for v in d.get("posts", []) if v[0] > 12]
    kinds.update(v[0] for v in new)
    for r in d.get("roads", []) if new else []:
        q = line(r[5])
        for a, b in zip(q, q[1:]) if r[1] else []:
            for c in itertools.product(*(range(int(min(v) // 20) - 1, int(max(v) // 20) + 2) for v in zip(a, b))):
                near[c].append((a, b, r[2] / 20))
    for _, x, y, *_ in new:
        for (ax, ay), (bx, by), h in near[x // 200, y // 200]:
            dx, dy = bx - ax, by - ay
            t = max(0, min(1, ((x / 10 - ax) * dx + (y / 10 - ay) * dy) / (dx * dx + dy * dy or 1)))
            if math.hypot(ax + dx * t - x / 10, ay + dy * t - y / 10) < h:
                inside.append((f.name, x, y))
check("placas de conversão, rotatória, mão única e escola", len(kinds) == 10 and sum(kinds.values()) > 9000 and not inside, (sum(kinds.values()), inside[:5]))
p.js("game.place(-5859, -805, 0, true)"); settle()
r = json.loads(p.js("""(()=>{const g=game,c=g.car,s={...c},q=g.near(-5859,-805,0,30,false);if(!q)return 'null';
 const a=Math.atan2(q.dy,q.dx),x=q.x-20*Math.cos(a),y=q.y-20*Math.sin(a);Object.assign(c,{x,y,z:g.H(x,y),vz:0,a,v:8,slide:0,steer:0});
 for(let i=0;i<240;i++)g.step(1/60);const d=Math.hypot(c.x-x,c.y-y);Object.assign(c,s);return JSON.stringify(d)})()"""))
check("a rua antes tapada por um prédio está livre", r and r > 20, r)
SITES = {  # nome: (altura mínima e máxima, contornos que seguram o carro, contorno com rua por baixo)
    "aeroporto": (28, 62, [2], 0), "pv": (20, 50, [0], None), "rodoviaria": (9, 20, [1], 0), "estacao": (9, 20, [0], None), "mercado": (18, 40, [0], None),
    "abolicao": (9, 15, [0, 1, 3], None), "nautico": (18, 26, [0], None), "teatro": (16, 21, [0], None), "mis": (11, 16, [0, 1], None), "farol": (12, 15, [0], None),
    "pequeno": (28, 36, [0], None), "cristorei": (34, 42, [0, 1], None), "carmo": (24, 31, [0], None), "bomjesus": (15, 20, [0], None),
    "messejana": (20, 26, [0], None), "navegantes": (17, 22, [0], None), "coracao": (34, 42, [0], None), "saovicente": (18, 24, [0], None)}
for name, (least, most, held, under) in SITES.items():
    rings = [line(part[0]) for part in base["sites"][name]] + ([line(base["sites"]["terminal"][2])] if name == "aeroporto" else [])  # o miolo do terminal
    xs, ys = zip(*itertools.chain(*rings))
    spots = []
    for ring in (rings[i] for i in held):
        sides = [(a, b) for a, b in zip(ring, ring[1:] + ring[:1]) if math.dist(a, b) > 3]
        for a, b in sorted(sides, key=lambda s: -math.dist(*s))[:8]:
            turn = math.atan2(b[1] - a[1], b[0] - a[0]) + math.pi / 2
            mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
            if not within(mid[0] + math.cos(turn), mid[1] + math.sin(turn), ring):
                turn += math.pi
            x, y = mid[0] - 6 * math.cos(turn), mid[1] - 6 * math.sin(turn)
            if not any(within(x, y, q) for q in rings):
                spots.append([x, y, turn])
    p.js(f"game.place({sum(xs) / len(xs)}, {sum(ys) / len(ys)}, 0, true)"); settle()
    r = json.loads(p.js("""((name,spots,ring)=>{const g=game,c=g.car,s={...c},m=g.scene.getObjectByName(name),lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9],out=[],free=[];if(!m)return 'null';
     m.updateWorldMatrix(true,true);m.traverse(o=>{if(!o.isMesh)return;o.geometry.computeBoundingBox();const b=o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);['x','y','z'].forEach((k,i)=>{lo[i]=Math.min(lo[i],b.min[k]);hi[i]=Math.max(hi[i],b.max[k])})});
     const run=(x,y,a,n,z=g.H(x,y))=>{Object.assign(c,{x,y,z,vz:0,a,v:8,slide:0,steer:0});for(let i=0;i<n;i++)g.step(1/60);return [c.x,c.y,Math.hypot(c.x-x,c.y-y)]};
     for(const [x,y,a] of spots)out.push(run(x,y,a,150));
     if(ring){const has=(x,y)=>{let v=false;ring.forEach((a,i)=>{const b=ring[(i+1)%%ring.length];if(a[1]>y!==b[1]>y&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])v=!v});return v},X=ring.map(q=>q[0]),Y=ring.map(q=>q[1]);
      for(let x=Math.min(...X);x<Math.max(...X);x+=5)for(let y=Math.min(...Y);y<Math.max(...Y);y+=5){if(!has(x,y))continue;const q=g.near(x,y,0,4,false);if(q&&q.d<1.5)free.push([q.x,q.y,run(q.x,q.y,Math.atan2(q.dy,q.dx),60,q.z)[2]])}}
     const floor=g.H((lo[0]+hi[0])/2,-(lo[2]+hi[2])/2);Object.assign(c,s);return JSON.stringify({box:[lo[0],-hi[2],hi[0],-lo[2]],top:hi[1]-floor,out,free})})(%s,%s,%s)""" % tuple(json.dumps(v) for v in (name, spots, rings[under] if under is not None else None))))
    left = []
    for i, j in {(math.floor(x / 500), math.floor(y / 500)) for x, y in zip(xs, ys)}:
        tile = OUT.parents[1] / f"web/tiles/{i}_{j}.json.gz"
        for b in json.loads(gzip.open(tile).read())["bld"] if tile.exists() else []:
            q = line(b[5])  # o meio dos cantos: um vizinho encostado tem só a beira no contorno
            if any(within(i * 500 + sum(x for x, _ in q) / len(q), j * 500 + sum(y for _, y in q) / len(q), ring) for ring in rings):
                left.append(b[0])
    check(f"{name}: modelo próprio no lugar, sem bloco genérico", r and not left and least < r["top"] < most and all(abs(a - b) < 60 for a, b in zip(r["box"], (min(xs), min(ys), max(xs), max(ys)))), r and [round(r["top"], 1), [round(a - b) for a, b in zip(r["box"], (min(xs), min(ys), max(xs), max(ys)))], left])
    check(f"{name}: segura o carro em volta", r and spots and not any(within(x, y, rings[i]) for x, y, _ in r["out"] for i in held) and max(d for *_, d in r["out"]) > 1, r and [[round(v, 1) for v in o] for o in r["out"]])
    if under is not None:
        check(f"{name}: a rua por baixo fica livre", r and len(r["free"]) > 3 and all(d > 5 for *_, d in r["free"]), r and [[round(v, 1) for v in o] for o in r["free"]])

# Relevo: altitudes conhecidas, na grade que a página usa.
r = json.loads(p.js("JSON.stringify([[-1510,-900],[2510,-60]].map(([x,y])=>game.H(x,y)))"))
check("o terreno tem altitude", all(v == v and v > 5 for v in r), r)

# Um piloto segue a pista por viadutos e túneis a 90 km/h: sem batida, no nível certo e sem pular
# (tranco = mudança da velocidade vertical de um passo ao outro, em m/s; giro = da inclinação, em rad/s).
PILOT = """(()=>{const g=game,c=g.car;let lo=1e9,hi=-1e9,jump=0,pz=c.z,pv=0,ps=c.slope,spin=0,dist=0,hits=[];c.v=6;
for(let i=0;i<120*SECS;i++){const q=g.near(c.x+Math.cos(c.a)*5,c.y+Math.sin(c.a)*5,c.a,25,false,c.z+Math.tan(c.slope)*5);
 if(q){const s=q.dx*Math.cos(c.a)+q.dy*Math.sin(c.a)<0?-1:1,l=q.r.one?0:q.r.w/4,tx=q.x+q.dy*s*l+q.dx*s*3,ty=q.y-q.dx*s*l+q.dy*s*3;let d=Math.atan2(ty-c.y,tx-c.x)-c.a;d=Math.atan2(Math.sin(d),Math.cos(d));c.a+=Math.max(-.03,Math.min(.03,d*.08))}
 if(c.v<25)c.v+=.05;const x=c.x,y=c.y,v=c.v;g.step(1/120);g.lean(1/120);dist+=Math.hypot(c.x-x,c.y-y);const h=c.z-g.H(c.x,c.y);lo=Math.min(lo,h);hi=Math.max(hi,h);
 if(c.v<v-2)hits.push([Math.round(c.x),Math.round(c.y)]);const u=(c.z-pz)*120;if(i>120)jump=Math.max(jump,Math.abs(u-pv)),spin=Math.max(spin,Math.abs(c.slope-ps)*120);pv=u;pz=c.z;ps=c.slope}
return JSON.stringify({lo:+lo.toFixed(1),hi:+hi.toFixed(1),tranco:+jump.toFixed(2),giro:+spin.toFixed(2),dist:Math.round(dist),hits})})()"""
LEVELS = [  # nome, trecho percorrido (x0, y0, x1, y1), menor e maior altura sobre o terreno a alcançar
    ("viaduto da Santos Dumont", -1510, -4014, -1527, -3910, None, 4),
    ("túnel da Padre Antônio Tomás", 1749, -1874, 1684, -1853, -4, None),
    ("túnel da Borges de Melo", -2602, -3738, -2664, -3736, -4, None),
    ("ponte sobre o Rio Ceará", -9144, 2920, -9716, 3187, None, 4),
    ("viaduto da Antônio Bezerra", -8938, -1263, -8915, -1536, None, 4),
    ("túnel da Alberto Sá", 2399, -669, 2585, -717, -4, None),
]
for name, x0, y0, x1, y1, low, high in LEVELS:
    d = math.hypot(x1 - x0, y1 - y0); ux, uy = (x1 - x0) / d, (y1 - y0) / d
    pick(0)
    p.js(f"game.place({x0 - ux * 20},{y0 - uy * 20},{math.atan2(uy, ux)},true).then(()=>0)"); settle(); wait(.3)
    p.js("document.querySelector('[data-act=menu]').click()")
    r = json.loads(p.js(PILOT.replace("SECS", str(int(10 + d / 25)))))
    ok = not r["hits"] and r["tranco"] < .8 and r["giro"] < 1.2 and r["dist"] > 100 and (low is None or r["lo"] < low) and (high is None or r["hi"] > high)
    check(name, ok, r)

# Configurações: cada modelo tem suas medidas, a cor muda na hora, e a escolha sobrevive a recarregar.
def tap(code):
    p.key(code, True); p.key(code, False)


pick(3)
tap("KeyV"); check("V abre as configurações", state()["m"] == "config")
check("a tela de dirigir só tem as configurações e o mini mapa", p.js("[...document.querySelectorAll('#hud > button')].map(b=>b.id).join()") == "gear,mini")
r = json.loads(p.js("""(()=>{const out={};for(const b of models.children){b.click();const m=game.model,s=m.size;m.root.updateMatrixWorld(true);
 let bad=0,lo=9,hi=-9;m.shell.traverse(o=>{if(!o.geometry)return;const a=o.geometry.attributes.position.array;for(const v of a)if(v!==v)bad++;for(let i=0;i<a.length;i+=3){lo=Math.min(lo,a[i]);hi=Math.max(hi,a[i])}});
 out[b.dataset.model]={bad,base:+s.base.toFixed(2),nariz:+hi.toFixed(2),cauda:+lo.toFixed(2),bate:+(s.reach+.92).toFixed(2),chao:Math.max(...m.wheels.map(w=>Math.abs(w.pivot.position.y-s.r)))}}return JSON.stringify(out)})()"""))
check("seis modelos bem formados", len(r) == 6 and all(not m["bad"] and m["chao"] == 0 for m in r.values()), r)
check("a colisão cobre o comprimento de cada um", all(abs(max(m["nariz"], -m["cauda"]) - m["bate"]) < .15 for m in r.values()))
PAINT = "game.model.shell.children[0].material.color.getHexString()"
p.js("document.querySelector('[data-color=\"#1b4fa3\"]').click()")
check("a cor da lista pinta o carro", p.js(PAINT) == "1b4fa3" and p.js("colors.querySelectorAll('[aria-pressed=true]').length") == 1)
p.js("(()=>{const i=colors.querySelector('input');i.value='#12ab34';i.dispatchEvent(new Event('input'))})()")
check("qualquer outra cor também", p.js(PAINT) == "12ab34" and p.js("colors.querySelectorAll('[aria-pressed=true]').length") == 0)
for m in r:
    p.js(f"document.querySelector('[data-model={m}]').click()"); wait(.5); p.shot(OUT / f"carro-{m}.png")
p.js("document.querySelector('[data-model=picape]').click()")
tap("Escape"); check("Esc volta a dirigir", state()["m"] == "" and p.js("game.camera.view?.enabled") is not True)
load(p, sys.argv[1] + "?hora=12:00")
check("a escolha fica guardada", p.js("game.model.id") == "picape" and p.js(PAINT) == "12ab34")
for m in ("picape", "bugue"):
    pick(3); tap("KeyV"); p.js(f"document.querySelector('[data-model={m}]').click()"); tap("KeyV")
    q = json.loads(p.js(JOB))
    check(f"paredes seguram: {m}", q["n"] > 20 and q["through"] == 0, f"{q['n']} batidas, {q['through']} atravessadas")
    pick(3); p.key("ArrowUp", True); wait(2); v = state()["v"]; p.key("ArrowUp", False); check(f"anda: {m}", v > 5, f"{v * 3.6:.0f} km/h")
p.js("localStorage.removeItem('carro')")

# A pé: anda, corre, vira no lugar, não atravessa parede, e as pernas acompanham o chão.
load(p, sys.argv[1] + "?hora=12:00"); pick(3); tap("KeyE"); wait(.2)
check("E desce do carro", state()["m"] == "walk" and p.js("game.person.root.visible && !game.model.shell.visible"))
FEET = """(()=>{const P=game.person,c=game.car;P.root.updateMatrixWorld(true);let lo=1e9,hi=-1e9,bad=0;const v=P.root.position.clone();P.root.traverse(o=>{if(!o.isMesh)return;const a=o.geometry.attributes.position;for(let i=0;i<a.count;i++){v.fromBufferAttribute(a,i).applyMatrix4(o.matrixWorld);if(v.y!==v.y)bad++;lo=Math.min(lo,v.y);hi=Math.max(hi,v.y)}});return JSON.stringify([+(lo-c.z).toFixed(3),+(hi-lo).toFixed(2),bad])})()"""
r = {}
for who in ("homem", "mulher"):
    p.js(f"document.querySelector('[data-person={who}]').click()"); wait(.3); r[who] = [json.loads(p.js(FEET))]
    a = state(); p.key("ArrowUp", True); wait(1.5); r[who] += [json.loads(p.js(FEET)), round(state()["v"], 1)]; p.shot(OUT / f"pe-{who}.png")
    p.key("ShiftLeft", True); wait(1.2); r[who] += [json.loads(p.js(FEET)), round(state()["v"], 1)]; p.key("ShiftLeft", False); p.key("ArrowUp", False); wait(.6)
check("homem e mulher andam e correm com os pés no chão", all(m[0][1] > 1.6 and not m[0][2] and all(abs(f[0]) < .09 for f in m[0:4:1] if isinstance(f, list)) and m[2] == 1.9 and m[4] == 5.5 for m in r.values()) and r["homem"][0][1] > r["mulher"][0][1], r)
a = state(); p.key("ArrowLeft", True); wait(.5); p.key("ArrowLeft", False); b = state()
check("vira sem sair do lugar", b["a"] > a["a"] + .6 and math.hypot(b["x"] - a["x"], b["y"] - a["y"]) < .05)
n = [0, 0]
for i in (0, 2, 3, 6):
    pick(i); q = json.loads(p.js(JOB.replace("v:25", "v:5.5").replace("const g=game", "game.keys.add('Run');const g=game").replace("return JSON", "g.keys.clear();return JSON"))); n = [n[0] + q["n"], n[1] + q["through"]]
check("paredes seguram quem anda", n[0] > 100 and n[1] == 0, f"{n[0]} batidas, {n[1]} atravessadas")
pick(3); p.key("ArrowUp", True); wait(2); p.key("ArrowUp", False)
check("os passos soam e o motor cala", p.js("game.sound.trod") is not None and p.js("game.sound.motor.gain.value") < .01, p.js("game.sound.trod"))
load(p, sys.argv[1] + "?hora=12:00"); check("transporte e personagem ficam guardados", state()["m"] == "menu walk" and p.js("game.person.id") == "mulher", state()["m"])
pick(3); p.js("game.car.x += 9; game.car.y += 9"); tap("KeyE"); settle(); wait(.3)
check("E volta ao carro, na rua", state()["m"] == "" and p.js("(h=>h && h.d < h.r.w / 2)(game.at())") and p.js("game.model.shell.visible && !game.person.root.visible"), state()["st"])
p.js("localStorage.removeItem('carro')")

# GPS: o mini mapa abre o mapa, a busca acha o destino, as rotas respeitam as mãos e o guia leva até lá.
def search(text):
    p.js(f"(()=>{{search.value={json.dumps(text)};search.dispatchEvent(new Event('input'))}})()")
    return p.js("[...document.querySelectorAll('#results button')].map(b=>b.firstChild.textContent)")


def choose(n=0):
    p.js(f"document.querySelectorAll('#results button')[{n}].click()")
    for _ in range(50):
        time.sleep(.1)
        if p.js("!!(game.gps.plan?.pts || game.gps.plan?.failed)"):
            break


pick(3); check("a rede de ruas carrega", p.js("game.gps.ready") is True and p.js("game.gps.net.E") > 50000, p.js("game.gps.net?.E"))
wait(1.2); INK = "(()=>{const c=document.getElementById('%s'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data,s=new Set();for(let i=0;i<d.length;i+=4)s.add(d[i]<<16|d[i+1]<<8|d[i+2]);return s.size})()"
check("o mini mapa fica no canto de cima, à direita, e tem desenho", p.js("(b=>b.right > innerWidth - 30 && b.top < 30 && b.width > 100)(mini.getBoundingClientRect())") and p.js(INK % "minimap") > 20)
p.js("mini.click()"); wait(.4); check("o mini mapa abre a escolha de destino", state()["m"] == "map" and p.js("results.children.length") > 10 and p.js("document.activeElement.id") == "search")
for c in ("KeyE", "KeyM", "KeyG", "KeyN"):
    tap(c)
check("letras na busca não são atalhos", state()["m"] == "map" and p.js("game.sound.on") is True)
r = {q: search(q) for q in ("castelao", "shopping iguatemi", "av santos dumont", "messejana", "xyzxyz")}
check("a busca acha lugar, rua e bairro, com ou sem acento", r["castelao"][:1] == ["Arena Castelão"] and "Iguatemi Bosque" in r["shopping iguatemi"] and "Avenida Santos Dumont" in r["av santos dumont"] and "Messejana" in r["messejana"] and not r["xyzxyz"], r)
r = json.loads(p.js("""(async()=>{const R=await import('./rede.js'),g=game.gps,n=g.net,bad=[],ban=new Set();for(let i=0;i<n.bans.length;i+=2)ban.add(n.bans[i]+'_'+n.bans[i+1]);
 const ok=[];for(let e=0;e<n.E;e++)if(!(n.flag[e]&R.ISLAND)&&R.prioOf(n,e))ok.push(e);let s=7,none=0,km=0,slow=0;const any=()=>ok[(s=s*48271%2147483647)%ok.length];
 for(let i=0;i<60;i++){const a=any(),b=any(),t=performance.now(),o=await g.ask({starts:[[a*2,0,0]],ends:[[b*2,n.len[b]]],goal:[n.x[n.b[b]],n.y[n.b[b]]],foot:false});slow=Math.max(slow,performance.now()-t);if(!o){none++;continue}
  o.arcs.forEach((k,j)=>{km+=n.len[k>>1]/1000;if(!R.open(n,k,false))bad.push('contramão');if(j&&R.head(n,o.arcs[j-1])!==R.tail(n,k))bad.push('salto');if(j&&ban.has(o.arcs[j-1]+'_'+k))bad.push('conversão proibida')})}
 return JSON.stringify({none,bad,km:Math.round(km),slow:Math.round(slow)})})()"""))
check("60 rotas pela cidade sem contramão, salto nem conversão proibida", r["none"] == 0 and not r["bad"] and r["km"] > 300 and r["slow"] < 1500, r)
search("castelao"); choose(); p.shot(OUT / "gps-rota.png")
check("o destino mostra distância e tempo", p.js("tname.textContent") == "Arena Castelão" and " km, cerca de " in p.js("tinfo.textContent"), p.js("tinfo.textContent"))
p.js("gstart.click()"); wait(.6); p.shot(OUT / "gps-guia.png")
check("o guia diz a próxima manobra", state()["m"] == "" and p.js("!guide.hidden && gdist.textContent !== '' && gtext.textContent !== ''"), p.js("gdist.textContent + ': ' + gtext.textContent"))
# Percorre a rota inteira em passos de 3 m e anota cada instrução.
FOLLOW = """(()=>{const g=game.gps,c=game.car,r=g.active,said=[];let i=1,far=0;for(let s=0;s<r.length+5&&g.active;s+=3){while(i<r.cum.length-1&&r.cum[i]<s)i++;const t=Math.min(1,(s-r.cum[i-1])/(r.cum[i]-r.cum[i-1]||1)),x=r.pts[i*2-2],y=r.pts[i*2-1],dx=r.pts[i*2]-x,dy=r.pts[i*2+1]-y;
 Object.assign(c,{x:x+dx*t,y:y+dy*t,a:Math.atan2(dy,dx),v:12});g.follow(r,.2);if(g.active)far=Math.max(far,Math.abs(r.done-s));if(said[said.length-1]!==gtext.textContent)said.push(gtext.textContent)}c.v=0;
 return JSON.stringify({said,far,left:!!g.active,at:document.getElementById('alert').textContent,near:Math.hypot(c.x-r.stop.x,c.y-r.stop.y)})})()"""
r = json.loads(p.js(FOLLOW)); check("o guia leva até o destino", not r["left"] and r["at"] == "Você chegou: Arena Castelão" and r["near"] < 25 and r["far"] < 6 and p.js("guide.hidden"), r)
pick(0); tap("KeyG"); search("shopping iguatemi"); choose(); p.js("gstart.click()"); wait(.5); r = json.loads(p.js(FOLLOW))
check("as instruções trazem curvas, rotatória e nome das ruas", any(s.startswith("Vire à direita na Rua") for s in r["said"]) and any("rotatória" in s for s in r["said"]), r["said"])
pick(0); tap("KeyG"); search("shopping iguatemi"); choose(); p.js("gstart.click()"); wait(.4); p.js("window.old=game.gps.active;game.place(game.car.x-1200,game.car.y-900,0,true)"); settle(); wait(1.5)
check("recalcula ao sair da rota", p.js("game.gps.active && game.gps.active !== window.old && game.gps.off === 0"))
p.js("game.car.a += Math.PI"); wait(.5); check("manda dar meia-volta", p.js("gtext.textContent") == "Dê meia-volta", p.js("gtext.textContent")); p.js("game.car.a -= Math.PI")
a = p.js("game.gps.active.time"); tap("KeyE"); wait(1); check("a pé, a rota é outra", p.js("game.gps.active.foot") is True and p.js("game.gps.active.time") > a * 2); tap("KeyE"); wait(.6)
tap("KeyG"); check("G abre o mapa", state()["m"] == "map"); tap("Escape"); check("Esc fecha o mapa", state()["m"] == "")
p.js("gstop.click()"); check("encerra a rota", p.js("guide.hidden && !game.gps.active && !minihint.hidden"))
p.js("localStorage.clear()")

# Som: cada motor toca na frequência das suas explosões, sem estourar nem ficar agudo, e o do jogo acompanha o carro.
r = json.loads(p.js("""(async()=>{const {VOICES,Engine,Gearbox,recording}=await import('./sound.js'),{MODELS}=await import('./models.js'),out={};
for(const id in MODELS){const v=VOICES[id],o=out[id]={},rate=24000;
 for(const [k,rpm,load] of [['lenta',v.idle,0],['forte',v.up*.9,1]]){const c=new OfflineAudioContext(1,rate*3,rate),e=new Engine(c,id,c.destination,await recording(c,id));e.set(rpm,load);const d=(await c.startRendering()).getChannelData(0).subarray(rate/2);
  const amp=f=>{let a=0,b=0;for(let i=0;i<d.length;i++){a+=d[i]*Math.cos(2*Math.PI*f*i/rate);b+=d[i]*Math.sin(2*Math.PI*f*i/rate)}return Math.hypot(a,b)/d.length};
  let e2=0,hi=0,low=0,top=0;for(const x of d){low+=(x-low)*.32;e2+=x*x/d.length;hi+=(x-low)**2/d.length;top=Math.max(top,Math.abs(x))}o[k]=+Math.sqrt(e2).toFixed(3);o.pico=+Math.max(o.pico||0,top).toFixed(2);
  if(k==='forte'){const f=rpm/60*(id==='suv'?3:2);o.explosao=+(Math.max(amp(f),amp(f*2))/Math.max(...[.83,1.21,1.71,2.31].map(q=>amp(f*q)),1e-9)).toFixed(1);o.agudo=+(hi/e2).toFixed(2)}}
 const g=new Gearbox(v);let top=0,s=0;for(let i=0;i<60*20;i++){s+=(4.6*(1-s/36)-.35-.0022*s*s)/60;g.step(s,true,1/60);top=Math.max(top,g.rpm)}
 o.marcha=g.gear+1;o.giro=Math.round(top);for(let i=0;i<180;i++)g.step(0,false,1/60);o.parado=Math.round(g.rpm-v.idle)}
return JSON.stringify(out)})()"""))
check("os seis motores soam, cada um na sua explosão", len(r) == 6 and all(m["lenta"] > .02 and m["forte"] > m["lenta"] and m["explosao"] > 5 and m["pico"] < 1 for m in r.values()), r)
check("nenhum motor é agudo", all(m["agudo"] < .3 and m["giro"] < 3600 for m in r.values()))
check("as marchas sobem e o giro volta à lenta", all(m["marcha"] >= 3 and abs(m["parado"]) < 5 for m in r.values()))
HEAR = """(async()=>{const s=game.sound,a=s.tap||=(()=>{const a=s.ctx.createAnalyser();a.fftSize=8192;s.master.connect(a);return a})();await new Promise(r=>setTimeout(r,400));
const d=new Float32Array(8192);a.getFloatTimeDomainData(d);return Math.sqrt(d.reduce((t,x)=>t+x*x,0)/8192)})()"""
pick(3); tap("KeyC"); tap("KeyC"); tap("KeyC"); tap("KeyC"); wait(.5)
check("o som liga na primeira tecla", p.js("game.sound.ctx?.state") == "running", p.js("game.sound.ctx?.state"))
a, g = p.js(HEAR), p.js("game.sound.box.rpm")
# Mede ainda na primeira marcha: a troca, perto de 1,7 s, baixa o volume de propósito.
p.key("ArrowUp", True); wait(1); b, h = p.js(HEAR), p.js("game.sound.box.rpm"); p.key("ArrowUp", False)
check("o motor sobe de giro e de volume ao acelerar", h > g * 1.6 and b > a * 1.2 > 0, (a, b, g, h))
tap("KeyV"); p.js("document.querySelector('[data-model=picape]').click()"); wait(.5); h = p.js("game.sound.box.rpm"); wait(1)
check("trocar de carro troca o motor", p.js("game.sound.engine?.id") == "picape" and h > 1200, h)
check("pneu e batida carregados", p.js("!!game.sound.tyres && !!game.sound.bang"))
tap("KeyV"); tap("KeyM"); wait(.6); check("o menu fica em silêncio", p.js(HEAR) < .002)
tap("KeyM"); tap("KeyN"); wait(.3)
check("N desliga o som", p.js("game.sound.ctx.state") == "suspended" and p.js("sounds.querySelector('[aria-pressed=true]').textContent") == "Desligado")
load(p, sys.argv[1] + "?hora=12:00"); check("e ele continua desligado ao recarregar", p.js("game.sound.on") is False)
p.js("localStorage.clear()")

# Trânsito: a simulação é adiantada aqui em passos de .05 s, sem desenhar, e cada passo confere as regras.
load(p, sys.argv[1] + "?hora=12:00"); pick(3); settle()
check("o trânsito vem desligado", p.js("!game.traffic.on && !game.traffic.cars.length && traffics.querySelector('[aria-pressed=true]').textContent") == "Desligado")
tap("KeyV"); p.js("document.querySelector('#traffics [data-on=true]').click()"); p.shot(OUT / "config-transito.png"); tap("KeyV")
DRIVE = """(async(S)=>{const {light}=await import('./transito.js'),T=game.traffic,w=game.world,step=T.step.bind(T),hit=new Set(),o={cruzou:0,vermelho:0,pare:0,fora:0,proibida:0,contramao:0,v:0,n:0};T.step=()=>{};let t=w.street.time.value,ms=0;
const spine=c=>[-1,-.5,0,.5,1].map(u=>{const l=(c.len-c.wide)/2*u;return [c.x+Math.cos(c.a)*l,c.y+Math.sin(c.a)*l]});
for(let i=0;i<S*20;i++){t+=.05;const was=T.cars.map(c=>[c,c.path[c.i],c.s]),t0=performance.now();step(.05,t);ms+=performance.now()-t0;
 for(const [c,q,s] of was){if(q.link||!T.cars.includes(c))continue;const now=c.path[c.i],same=!now.link&&now.w===q.w;for(const g of q.w.signals){const line=q.len-g.back,a=s+c.len/2;if(a<=line&&(same?c.s+c.len/2:1e9)>line&&light(g,t)===0)o.vermelho++}
  if(!same){o.cruzou++;if(q.w.halt?.kind===0&&c.halted!==q)o.pare++;if(T.bans.has(q.w.k*262144+now.to.w.k))o.proibida++;const n=game.gps.net,k=now.to.w.k;if(k&1&&n.flag[k>>1]&1)o.contramao++}}
 if(i%10)continue;const C=T.cars,P=C.map(spine);C.forEach((c,a)=>{o.v+=c.v;o.n++;let on=false;w.streets(c.x,c.y,12,s=>{const r=game.roadOf(s),dx=s.bx-s.ax,dy=s.by-s.ay,u=Math.max(0,Math.min(1,((c.x-s.ax)*dx+(c.y-s.ay)*dy)/(dx*dx+dy*dy||1)));if(Math.hypot(s.ax+dx*u-c.x,s.ay+dy*u-c.y)<r.w/2)on=true});if(!on)o.fora++;
  for(let b=0;b<a;b++){const d=C[b];if(Math.abs(c.x-d.x)+Math.abs(c.y-d.y)<18&&Math.abs(c.z-d.z)<2&&Math.min(...P[a].flatMap(([x,y])=>P[b].map(([X,Y])=>Math.hypot(x-X,y-Y))))<(c.wide+d.wide)/2-.25)hit.add(c.id+'_'+d.id)}})}
delete T.step;return JSON.stringify({...o,v:+(o.v/o.n*3.6).toFixed(1),batidas:hit.size,carros:T.cars.length,parados:T.cars.filter(c=>c.still>60).length,ms:+(ms/S/20).toFixed(2)})})(SEGS)"""
r = json.loads(p.js(DRIVE.replace("SEGS", "60"))); p.shot(OUT / "transito.png")
check("o trânsito enche as ruas e anda", r["carros"] > 30 and r["v"] > 8 and r["cruzou"] > 100 and r["parados"] < 6, r)
check("ninguém bate nem sai do asfalto", r["batidas"] <= 1 and r["fora"] < r["n"] * .01, r)
check("todos respeitam sinal, PARE, mão e conversão proibida", r["vermelho"] <= r["cruzou"] * .01 + 1 and not r["pare"] + r["proibida"] + r["contramao"], r)
r = json.loads(p.js("""(()=>{const T=game.traffic,c=game.car,k=T.cars.filter(k=>!k.path[k.i].link&&k.len<6&&Math.hypot(k.x-c.x,k.y-c.y)<150&&!T.cars.some(o=>o!==k&&Math.hypot(o.x-k.x,o.y-k.y)<16))[0],s=T.step.bind(T);T.step=()=>{};let t=game.world.street.time.value;
Object.assign(c,{x:k.x-Math.cos(k.a)*9,y:k.y-Math.sin(k.a)*9,a:k.a,z:k.z,v:18});let d=99;for(let i=0;i<60;i++){for(let j=0;j<6;j++)game.step(1/120);s(.05,t+=.05);d=Math.min(d,(k.x-c.x)*Math.cos(k.a)+(k.y-c.y)*Math.sin(k.a))}delete T.step;return JSON.stringify([d-k.len/2-2,c.hit,c.v])})()"""))
check("o carro do jogador bate nos outros, sem atravessar", r[0] > -.6 and r[1] > 3 and abs(r[2]) < 15, r)
p.js("game.setClock('20:00')"); wait(.5); p.shot(OUT / "transito-noite.png")
tap("KeyT"); check("T desliga o trânsito", p.js("!game.traffic.on && !game.traffic.cars.length"))
tap("KeyT"); load(p, sys.argv[1] + "?hora=12:00"); check("a escolha do trânsito fica guardada", p.js("game.traffic.on") is True)
p.js("localStorage.clear()")

p.size(844, 390, True, 2); load(p, sys.argv[1] + "?hora=12:00"); p.shot(OUT / "cel-menu.png"); pick(0); p.shot(OUT / "cel-paisagem.png")
p.size(390, 844, True, 2); wait(.5); p.shot(OUT / "cel-retrato.png")
q = json.loads(p.js("(()=>{const r=document.querySelector('[data-key=ArrowUp]').getBoundingClientRect();return JSON.stringify([r.x+r.width/2,r.y+r.height/2])})()"))
p.cmd("Input.dispatchTouchEvent", type="touchStart", touchPoints=[{"x": q[0], "y": q[1]}]); wait(2)
v = state()["v"]; p.cmd("Input.dispatchTouchEvent", type="touchEnd", touchPoints=[]); wait(.2)
check("acelera pelo toque", v > 3 and p.js("game.keys.size") == 0, f"{v * 3.6:.0f} km/h")
load(p, sys.argv[1] + "?hora=12:00"); p.shot(OUT / "cel-menu-retrato.png")
r = cross(6, 20)
p.js("game.setClock('20:00')"); wait(.5); p.shot(OUT / "cel-noite.png")
q = cross(2, 15)
p.js("localStorage.clear()"); load(p, sys.argv[1] + "?hora=12:00"); pick(3); tap("KeyV"); wait(.5); p.shot(OUT / "cel-config.png")
p.js("document.querySelector('#rides [data-to=walk]').click()"); wait(.5); p.shot(OUT / "cel-config-pe.png"); p.js("ready.click()"); wait(.4); p.shot(OUT / "cel-pe.png")
b = json.loads(p.js("(()=>{const r=run.getBoundingClientRect();return JSON.stringify([r.x+r.width/2,r.y+r.height/2])})()"))
p.cmd("Input.dispatchTouchEvent", type="touchStart", touchPoints=[{"x": b[0], "y": b[1]}]); wait(1.2)
v = state()["v"]; p.cmd("Input.dispatchTouchEvent", type="touchEnd", touchPoints=[]); check("corre pelo toque", v > 5, v)
# Nada se cobre na tela do celular, em pé ou deitado, com a rota ligada; e o toque no mapa escolhe o destino.
p.js("document.querySelector('#rides [data-to=car]').click()"); over = []
for w, h in ((390, 844), (844, 390)):
    p.size(w, h, True, 2); pick(0); p.js("mini.click()"); wait(.5); search("castelao"); choose(); p.js("gstart.click()"); wait(.5); p.shot(OUT / f"cel-gps-{w}.png")
    over += p.js("""(()=>{const b=[...document.querySelectorAll('#gear,#mini,#guide,#plate,#speed,#touch button')].filter(e=>e.offsetWidth).map(e=>[e.id||e.textContent,e.getBoundingClientRect()]),o=[];
     b.forEach(([n,p],i)=>{if(p.left<0||p.top<0||p.right>innerWidth||p.bottom>innerHeight)o.push(n+' sai da tela');b.slice(i+1).forEach(([m,q])=>{if(p.left<q.right&&p.right>q.left&&p.top<q.bottom&&p.bottom>q.top)o.push(n+' sobre '+m)})});return o})()""")
    p.js("gstop.click()")
check("celular: nada se cobre com o guia ligado", not over, over)
p.size(390, 844, True, 2); p.js("mini.click()"); wait(.5); p.shot(OUT / "cel-mapa.png")
p.cmd("Input.dispatchTouchEvent", type="touchStart", touchPoints=[{"x": 200, "y": 700}]); p.cmd("Input.dispatchTouchEvent", type="touchEnd", touchPoints=[]); wait(1); p.shot(OUT / "cel-destino.png")
check("celular: tocar no mapa escolhe o destino", p.js("!!game.gps.plan?.pts && !trip.hidden"), p.js("tname.textContent"))
check("celular: cruza a cidade à noite", q["miss"] == 0, q); smooth("celular: cruza a cidade à noite", q)
check("celular: cruza a cidade sem esperar o mapa", r["miss"] == 0 and r["tiles"] < 40, r); smooth("celular: cruza a cidade sem esperar o mapa", r)
err = [x for x in p.log if "GL Driver Message" not in x and "404" not in x]
check("sem erros no console", not err, err)
sys.exit(bool(fails))
