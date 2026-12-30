"""Teste de ponta a ponta. Requer Chrome com --remote-debugging-port=9333.

Uso: python3 tests/drive.py URL   (capturas em tests/out/)
"""
import json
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


p = Page()
p.size(1280, 720)
load(p, sys.argv[1])
state = lambda: json.loads(p.js("JSON.stringify({x:game.car.x,y:game.car.y,a:game.car.a,v:game.car.v,st:street.textContent,h:hood.textContent,al:document.getElementById('alert').className,at:document.getElementById('alert').textContent,m:document.body.className})"))
pick = lambda i: (p.js(f"document.querySelectorAll('#places button')[{i}].click()"), time.sleep(.6))
FPS = "new Promise(r=>{let n=0,t=performance.now();(function f(){n++;performance.now()-t>3000?r(n/3):requestAnimationFrame(f)})()})"

for i in range(5):
    pick(i)
    s = state()
    print("     lugar", i, s["st"], "/", s["h"])
    p.shot(OUT / f"p{i}.png")
    p.js("game.setView(2)"); time.sleep(.3); p.shot(OUT / f"a{i}.png"); p.js("game.setView(0)")

pick(0)
a = state()
p.key("ArrowUp", True); time.sleep(5); b = state(); fps = p.js(FPS); p.shot(OUT / "correndo.png"); p.key("ArrowUp", False)
check("acelera com a seta", b["v"] > 10, f"{b['v'] * 3.6:.0f} km/h em 5 s")
print("     quadros por segundo em movimento:", round(fps))
s = state(); p.key("ArrowDown", True); time.sleep(1); check("freia", state()["v"] < s["v"] - 4); p.key("ArrowDown", False)
pick(3)
p.key("KeyW", True); time.sleep(2); a = state()["a"]; p.key("KeyA", True); time.sleep(.5); check("A vira à esquerda", state()["a"] > a); p.key("KeyA", False); p.key("KeyW", False)
p.key("KeyM", True); p.key("KeyM", False); check("M abre os lugares", state()["m"] == "menu")
pick(0)
p.js("game.car.a += Math.PI; game.car.v = 12"); p.key("ArrowUp", True); time.sleep(1.7); s = state(); p.key("ArrowUp", False)
check("avisa contramão", s["at"] == "Contramão" and s["al"] == "on")
pick(0)
p.js("Object.assign(game.car, {x: 1150, y: 185, a: Math.PI / 2, v: 5})"); p.key("ArrowUp", True); time.sleep(9); s = state(); p.key("ArrowUp", False)
check("o mar segura o carro", "mar" in s["at"] and s["al"] == "on", s)

# Bate em 400 paredes a 90 km/h: o carro nunca pode terminar dentro do prédio.
print("     batidas:", p.js("""(()=>{let n=0,through=0;const c=game.car,R=[...game.city.bld.keys()];
for(let i=0;i<R.length&&n<400;i+=137){const b=game.city.bld[i];if(b[2])continue;
 let x=0,y=0,p=[];for(let k=0;k<b[5].length;k+=2){x+=b[5][k];y+=b[5][k+1];p.push([x/10,y/10])}
 let ar=0;for(let k=0;k<p.length;k++){const q=p[(k+1)%p.length];ar+=p[k][0]*q[1]-q[0]*p[k][1]}
 const s=Math.sign(ar),q=p[1],d=Math.hypot(q[0]-p[0][0],q[1]-p[0][1]);if(d<6)continue;
 const nx=(q[1]-p[0][1])/d*s,ny=-(q[0]-p[0][0])/d*s,mx=(p[0][0]+q[0])/2,my=(p[0][1]+q[1])/2;
 Object.assign(c,{x:mx+nx*4,y:my+ny*4,a:Math.atan2(-ny,-nx),v:25,steer:0});
 for(let k=0;k<240;k++)game.step(1/120);
 n++;if((c.x-mx)*nx+(c.y-my)*ny<-0.5&&Math.hypot(c.x-mx,c.y-my)>3&&Math.hypot(c.x-mx,c.y-my)<30)through++}
window.__t=[n,through];return n+' testadas, '+through+' atravessadas'})()"""))
check("paredes seguram o carro", p.js("__t[1]") == 0)

# Anda pelo eixo de todas as ruas e procura prédio, árvore ou parede no caminho.
r = json.loads(p.js("""(()=>{const bad={};let km=0;const[x0,y0,x1,y1]=game.city.box;
for(const r of game.city.roadsX){if(!r.prio)continue;for(let i=1;i<r.p.length;i++){const a=r.p[i-1],b=r.p[i],d=Math.hypot(b.x-a.x,b.y-a.y);
 for(let s=0;s<d;s+=2){const x=a.x+(b.x-a.x)*s/d,y=a.y+(b.y-a.y)*s/d;if(x<x0+390||x>x1-390||y<y0+390)continue;km+=Math.min(2,d-s)/1000;
  game.solid.each(x,y,2,t=>{if(t.soft)return;const dx=t.bx-t.ax,dy=t.by-t.ay,l=dx*dx+dy*dy,u=l?Math.max(0,Math.min(1,((x-t.ax)*dx+(y-t.ay)*dy)/l)):0;
   if(Math.hypot(x-t.ax-dx*u,y-t.ay-dy*u)<.95+(t.rad||0)){const k=(r.name||'sem nome')+(t.rad?' [árvore]':t.msg?' ['+t.msg+']':' [prédio]');(bad[k]=bad[k]||[]).push([Math.round(x),Math.round(y)])}})}}}
return JSON.stringify({km,bad:Object.entries(bad).map(([k,v])=>[k,v.length,v[0]])})})()"""))
check(f"{r['km']:.0f} km de ruas sem bloqueio no eixo", not r["bad"], r["bad"][:15])

p.size(844, 390, True, 2); load(p, sys.argv[1]); p.shot(OUT / "cel-menu.png"); pick(0); p.shot(OUT / "cel-paisagem.png")
p.size(390, 844, True, 2); time.sleep(.5); p.shot(OUT / "cel-retrato.png")
q = json.loads(p.js("(()=>{const r=document.querySelector('[data-key=ArrowUp]').getBoundingClientRect();return JSON.stringify([r.x+r.width/2,r.y+r.height/2])})()"))
p.cmd("Input.dispatchTouchEvent", type="touchStart", touchPoints=[{"x": q[0], "y": q[1]}]); time.sleep(2)
v = state()["v"]; p.cmd("Input.dispatchTouchEvent", type="touchEnd", touchPoints=[]); time.sleep(.2)
check("acelera pelo toque", v > 3 and p.js("game.keys.size") == 0, f"{v * 3.6:.0f} km/h")
err = [x for x in p.log if "GL Driver Message" not in x and "404" not in x]
check("sem erros no console", not err, err)
sys.exit(bool(fails))
