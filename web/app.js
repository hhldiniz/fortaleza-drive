// Dirigir em Fortaleza.
// Eixos: x = leste, y = altura, z = sul (norte = -z). Unidade: metro.
import * as THREE from "./vendor/three.module.min.js";
import { inRing, merge, onSeg, unpack } from "./util.js";
import { LAKE, LIMIT, PILLAR, SEA, SOFT, TREE } from "./tile.js";
import { World, heightOf, kindOf, roadOf, stops } from "./world.js";
import { H, decodeRelief, setRelief } from "./relief.js";
import { signFont } from "./signs.js";
import { buildLandmarks } from "./landmarks.js";
import { PLACES } from "./places.js";

const $ = (id) => document.getElementById(id);
const FOG = 0xbfdce6, COARSE = matchMedia("(pointer: coarse)").matches;
const RADIUS = COARSE ? 900 : 1500; // o celular carrega menos cidade em volta do carro
const MSG = { [SEA]: "Daqui em diante é mar", [LIMIT]: "Limite de Fortaleza", [LAKE]: "Aqui é água" };

function buildCar() {
  const side = (pts, w) => {
    const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    return new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: true, bevelSize: .05, bevelThickness: .05, bevelSegments: 1 }).translate(0, 0, -w / 2);
  };
  const box = (x, y, z, w, h, d) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const body = merge([
    [side([[-1.9, .34], [1.85, .34], [1.92, .62], [1.78, .84], [.95, .95], [-1.86, .98], [-1.94, .66]], 1.6), 0xe4552d],
    [side([[.93, .95], [.3, 1.4], [-1.25, 1.42], [-1.78, .98]], 1.36), 0x1d2a33],
    [side([[.22, 1.42], [-1.2, 1.44], [-1.2, 1.47], [.2, 1.45]], 1.3), 0xe4552d],
    [box(1.92, .66, .58, .08, .15, .34), 0xfff6d8], [box(1.92, .66, -.58, .08, .15, .34), 0xfff6d8],
    [box(-1.95, .74, .64, .08, .2, .22), 0xa3131a], [box(-1.95, .74, -.64, .08, .2, .22), 0xa3131a],
    [box(-1.98, .55, 0, .04, .13, .42), 0xe8e8e4],
    [box(0, .3, 0, 3.5, .2, 1.45), 0x17191c],
  ]);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const root = new THREE.Group(), shell = new THREE.Mesh(body, mat);
  shell.castShadow = true; root.add(shell);
  const wg = merge([
    [new THREE.CylinderGeometry(.31, .31, .2, 14).rotateX(Math.PI / 2), 0x18191b],
    [new THREE.BoxGeometry(.4, .12, .22), 0xb9bcc0], [new THREE.BoxGeometry(.12, .4, .22), 0xb9bcc0],
  ]);
  const wheels = [[1.22, .74], [1.22, -.74], [-1.2, .74], [-1.2, -.74]].map(([x, z]) => {
    const pivot = new THREE.Group(), w = new THREE.Mesh(wg, mat);
    pivot.position.set(x, .31, z); w.castShadow = true; pivot.add(w); root.add(pivot);
    return { pivot, w, front: x > 0 };
  });
  return { root, shell, wheels };
}

// ------------------------------------------------------------------ mundo

const renderer = new THREE.WebGLRenderer({ canvas: $("view"), antialias: true, stencil: true, powerPreference: "high-performance" });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(FOG);
scene.fog = new THREE.Fog(FOG, 500, 3400);
const camera = new THREE.PerspectiveCamera(60, 1, .3, 9000);

scene.add(new THREE.HemisphereLight(0xdcefff, 0xb7a88c, 1.75));
const sun = new THREE.DirectionalLight(0xfff0d2, 2.5), SUN = new THREE.Vector3(-.55, .78, -.3).normalize();
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -130, right: 130, top: 130, bottom: -130, near: 10, far: 700 });
sun.shadow.normalBias = .25; sun.shadow.bias = -.0004;
scene.add(sun, sun.target);

const sky = new THREE.Mesh(new THREE.SphereGeometry(8000, 24, 12), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
  uniforms: { low: { value: new THREE.Color(FOG) }, high: { value: new THREE.Color(0x3f8fcb) } },
  vertexShader: "varying float h; void main(){ h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
  fragmentShader: "uniform vec3 low, high; varying float h; void main(){ gl_FragColor = vec4(mix(low, high, pow(clamp(h * 1.25, 0., 1.), .62)), 1.);\n#include <colorspace_fragment>\n}",
}));
sky.renderOrder = -10; sky.frustumCulled = false; scene.add(sky);

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(Math.min(devicePixelRatio, COARSE ? 1.5 : 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.fov = w < h ? 74 : 58; camera.updateProjectionMatrix();
}
addEventListener("resize", resize); resize();

// ------------------------------------------------------------------ simulação

const car = { x: 0, y: 0, z: 0, vz: 0, deck: false, slope: 0, bank: 0, a: 0, v: 0, steer: 0, slide: 0, roll: 0, pitch: 0, spin: 0 };
const keys = new Set();
let city, world, model, busy = null, view = 0, running = false, here = null, wrong = 0, alertUntil = 0;
const cam = { a: 0, d: 7, slope: 0, ready: false };

function step(dt) {
  const up = keys.has("ArrowUp"), down = keys.has("ArrowDown"), hand = keys.has("Space");
  const turn = (keys.has("ArrowLeft") ? 1 : 0) - (keys.has("ArrowRight") ? 1 : 0);
  const v0 = car.v, sp = Math.abs(car.v);

  let acc = -Math.sign(car.v) * (.35 + .0022 * sp * sp);
  if (sp > .3 || up || down) acc -= 9.8 * Math.sin(car.slope); // parado, o carro fica freado
  if (up) acc += car.v < -.2 ? 9 : 4.6 * Math.max(0, 1 - sp / 36);
  if (down) acc -= car.v > .2 ? 9 : 3 * Math.max(0, 1 - sp / 7);
  if (hand) acc -= Math.sign(car.v) * 7;
  car.v += acc * dt;
  if (!up && !down && Math.abs(car.v) < .12 || hand && v0 * car.v < 0) car.v = 0;

  const grip = hand ? 10 : 8, L = 2.42; // o volante perde curso com a velocidade
  const max = Math.min(.6, Math.atan(L * grip / Math.max(1, sp * sp)));
  const want = turn * max, rate = (turn ? 2.2 : 3.6) * dt;
  car.steer += Math.max(-rate, Math.min(rate, want - car.steer));
  car.a += car.v / L * Math.tan(car.steer) * dt;
  car.x += Math.cos(car.a) * car.v * dt;
  car.y += Math.sin(car.a) * car.v * dt;
  collide();
  settle(dt);

  const lat = car.v * car.v / L * Math.tan(car.steer), ease = 1 - Math.exp(-dt * 8);
  car.roll += (Math.max(-9, Math.min(9, lat)) * .008 - car.roll) * ease;
  car.pitch += (Math.max(-9, Math.min(6, (car.v - v0) / dt)) * .006 - car.pitch) * ease;
  car.spin -= car.v * dt / .31;
}

function settle(dt) { // assenta o carro no piso: chão, viaduto ou túnel
  const f = world.floor(car.x, car.y, car.z);
  car.deck = f.deck;
  if (f.z >= car.z - .02) { car.z += (f.z - car.z) * Math.min(1, dt * 25); car.vz = 0; }
  else { car.vz -= 9.8 * dt; car.z = Math.max(f.z, car.z + car.vz * dt - Math.min(car.z - f.z, 3.6 * dt)); } // acompanha a descida; de mais alto, cai
}

function lean(dt) { // inclinação do piso sob os eixos
  const c = Math.cos(car.a), n = Math.sin(car.a), z = (f, l) => world.floor(car.x + c * f - n * l, car.y + n * f + c * l, car.z).z;
  const k = 1 - Math.exp(-dt * 12), cap = (v) => Math.max(-.35, Math.min(.35, v));
  car.slope += (cap(Math.atan((z(1.3, 0) - z(-1.3, 0)) / 2.6)) - car.slope) * k;
  car.bank += (cap(Math.atan((z(0, .75) - z(0, -.75)) / 1.5)) - car.bank) * k;
}

const RADII = { [TREE]: .2, [PILLAR]: .6 }; // tronco e pilar

function collide() {
  const R = .92;
  for (const off of [1.08, 0, -1.08]) {
    const c = Math.cos(car.a), n = Math.sin(car.a);
    let px = car.x + c * off, py = car.y + n * off;
    world.solids(px, py, R + .3, (s) => {
      const kind = kindOf(s);
      if (kind === SOFT || !stops(s, car)) return;
      const q = onSeg(px, py, s), min = R + (RADII[kind] || 0);
      if (q.d >= min || q.d < 1e-6) return;
      const nx = (px - q.x) / q.d, ny = (py - q.y) / q.d, push = min - q.d;
      car.x += nx * push; car.y += ny * push; px += nx * push; py += ny * push;
      const into = -(c * nx + n * ny) * Math.sign(car.v); // 1 = batida de frente
      if (into > 0) car.v *= Math.max(0, 1 - into * 1.15);
      if (off && into > .05 && into < .9) { // raspando: alinha com a parede
        const side = Math.sign(c * ny - n * nx);
        car.a += side * Math.sign(off) * .02 * Math.min(1, Math.abs(car.v) / 4);
      }
      if (MSG[kind]) alertMsg(MSG[kind]);
    });
  }
}

function nearestRoad(x, y, a, reach, named, z = null) { // z: altura de quem procura; sem ela, qualquer nível serve
  let best = null, score = Infinity;
  const c = Math.cos(a), n = Math.sin(a);
  world.streets(x, y, reach, (s) => {
    const r = roadOf(s);
    if (named && !(named === true ? r.prio && r.name : r.name === named)) return;
    const q = onSeg(x, y, s), l = Math.hypot(s.bx - s.ax, s.by - s.ay) || 1;
    const dx = (s.bx - s.ax) / l, dy = (s.by - s.ay) / l;
    const k = Math.max(0, q.d - r.w / 2) + q.d * .15 + Math.abs(dx * n - dy * c) * 4 + (r.name ? 0 : 5) - (here && here.r.name === r.name ? 1.5 : 0);
    if (k >= score) return;
    let h = heightOf(s, q.x, q.y); if (h !== h) h = H(q.x, q.y);
    if (z !== null && Math.abs(h - z) > 2.5) return;
    score = k; best = { r, d: q.d, x: q.x, y: q.y, z: h, dx, dy };
  });
  return best;
}

function alertMsg(t) { $("alert").textContent = t; $("alert").classList.add("on"); alertUntil = performance.now() + 1600; }

// Leva o carro à rua mais próxima do ponto, esperando o mapa de lá chegar.
async function place(x, y, a, named, z = null) {
  const mine = busy = {}, from = { ...car };
  let q = null;
  Object.assign(car, { x, y, v: 0, z: z ?? H(x, y), slope: 0, bank: 0 }); here = null;
  $("street").textContent = "Fortaleza"; $("hood").textContent = "";
  for (let r = 40; r <= 640 && !q; r *= 2) {
    const wait = world.need(x, y, r);
    if (wait) { await wait; if (busy !== mine) return false; }
    q = nearestRoad(x, y, a, r, named, z) || (r === 640 && typeof named === "string" ? nearestRoad(x, y, a, r, true) : null);
  }
  busy = null;
  if (!q) { Object.assign(car, from); return false; }
  const back = !q.r.one && Math.cos(a) * q.dx + Math.sin(a) * q.dy < 0 ? -1 : 1; // mão única manda no sentido
  const dx = q.dx * back, dy = q.dy * back, lane = q.r.one ? 0 : q.r.w / 4; // mão dupla: pista da direita
  Object.assign(car, { x: q.x + dy * lane, y: q.y - dx * lane, z: q.z, vz: 0, a: Math.atan2(dy, dx), v: 0, steer: 0, roll: 0, pitch: 0 });
  settle(0); for (let i = 0; i < 20; i++) lean(.1);
  cam.ready = false; wrong = 0;
  updatePlate();
  return true;
}

const hoodAt = (x, y) => city.hoods.find((h) => x > h.box.min.x && x < h.box.max.x && y > h.box.min.y && y < h.box.max.y && inRing(x, y, h.ring));

function updatePlate(dt = 0) {
  const q = nearestRoad(car.x, car.y, car.a, 45, false, car.z);
  here = q && q.d < q.r.w / 2 + 22 ? q : null;
  const hood = hoodAt(car.x, car.y);
  const street = here ? here.r.name || "Via sem nome" : hood ? hood.name : "Fortaleza";
  if ($("street").textContent !== street) $("street").textContent = street;
  const sub = here && hood ? hood.name : "";
  if ($("hood").textContent !== sub) $("hood").textContent = sub;
  const against = here && here.r.one && here.r.prio && here.d < here.r.w / 2 &&
    (Math.cos(car.a) * here.dx + Math.sin(car.a) * here.dy) * Math.sign(car.v) < -.7 && car.v > 2;
  wrong = against ? wrong + dt : 0;
  if (wrong > .8) alertMsg("Contramão");
}

function blockedAt(fx, fy, tx, ty) { // fração livre entre o carro e a câmera
  let best = 1;
  const rx = tx - fx, ry = ty - fy;
  if (car.deck) return 1;
  world.solids((fx + tx) / 2, (fy + ty) / 2, Math.hypot(rx, ry) / 2, (s) => {
    if (kindOf(s) > SOFT) return;
    const sx = s.bx - s.ax, sy = s.by - s.ay, d = rx * sy - ry * sx;
    if (Math.abs(d) < 1e-9) return;
    const t = ((s.ax - fx) * sy - (s.ay - fy) * sx) / d, u = ((s.ax - fx) * ry - (s.ay - fy) * rx) / d;
    if (t > 0 && t < best && u >= 0 && u <= 1) best = t;
  });
  return best;
}

function draw(dt) {
  const { root, shell, wheels } = model;
  root.position.set(car.x, car.z, -car.y); root.rotation.set(-car.bank, car.a, car.slope, "YZX");
  shell.rotation.set(car.roll, 0, car.pitch);
  for (const w of wheels) { w.w.rotation.z = car.spin; w.pivot.rotation.y = w.front ? car.steer : 0; }

  let da = car.a - cam.a; da = Math.atan2(Math.sin(da), Math.cos(da));
  cam.a = cam.ready ? cam.a + da * (1 - Math.exp(-dt * 4.5)) : car.a;
  cam.slope = cam.ready ? cam.slope + (car.slope - cam.slope) * (1 - Math.exp(-dt * 4)) : car.slope;
  const tilt = Math.tan(cam.slope), Z = car.z;
  if (view === 0) {
    const c = Math.cos(cam.a), n = Math.sin(cam.a), far = 6.6 + Math.abs(car.v) * .05;
    const free = Math.max(2.4, blockedAt(car.x, car.y, car.x - c * (far + .6), car.y - n * (far + .6)) * (far + .6) - .6);
    cam.d = !cam.ready || free < cam.d ? free : cam.d + (free - cam.d) * (1 - Math.exp(-dt * 3));
    const bx = car.x - c * cam.d, by = car.y - n * cam.d;
    camera.position.set(bx, Math.max(Z + 2.75 - tilt * cam.d * .7, car.deck ? Z - tilt * cam.d + 1.4 : H(bx, by) + 1.4), -by);
    camera.lookAt(car.x + c * 7, Z + 1.55 + tilt * 7, -(car.y + n * 7));
  } else if (view === 1) {
    const c = Math.cos(car.a), n = Math.sin(car.a);
    camera.position.set(car.x + c * .75, Z + 1.35 + tilt * .75, -(car.y + n * .75));
    camera.lookAt(car.x + c * 20, Z + 1.5 + tilt * 20, -(car.y + n * 20));
  } else {
    const c = Math.cos(cam.a), n = Math.sin(cam.a);
    camera.position.set(car.x - c * 95, Z + 105, -(car.y - n * 95));
    camera.lookAt(car.x + c * 35, Z, -(car.y + n * 35));
  }
  shell.visible = view !== 1; cam.ready = true;
  sky.position.copy(camera.position);
  world.setUnder(camera.position.y < H(camera.position.x, -camera.position.z) - .05);

  const texel = 260 / 2048, ahead = view === 2 ? 30 : 60; // passo fixo evita tremor da sombra
  const tx = Math.round((car.x + Math.cos(cam.a) * ahead) / texel) * texel, tz = Math.round(-(car.y + Math.sin(cam.a) * ahead) / texel) * texel;
  sun.target.position.set(tx, Math.round(Z), tz); sun.position.copy(SUN).multiplyScalar(350).add(sun.target.position);
  renderer.render(scene, camera);
}

let last = 0, left = 0, plateT = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(.1, (now - last) / 1000 || 0); last = now;
  world.update(car.x, car.y, now, !!busy);
  const loading = busy || !world.covers(car.x, car.y, 12);
  $("load").classList.toggle("on", running && !!loading);
  if (loading) $("load").textContent = world.broken ? "Não foi possível abrir o mapa: " + world.broken : world.failed > 2 ? "Sem resposta do mapa, tentando de novo…" : "Carregando o mapa…";
  if (running && !loading) {
    for (left += dt; left >= 1 / 120; left -= 1 / 120) step(1 / 120);
    lean(dt);
    plateT += dt;
    if (plateT > .15) { updatePlate(plateT); plateT = 0; }
    $("kmh").textContent = Math.round(Math.abs(car.v) * 3.6);
    if (now > alertUntil) $("alert").classList.remove("on");
  }
  draw(dt);
}

// ------------------------------------------------------------------ interface

function openMenu(open) {
  document.body.classList.toggle("menu", open); running = !open; keys.clear();
  if (open) $("places").querySelector("button")?.focus({ preventScroll: true });
  else $("view").focus({ preventScroll: true });
}
const ACT = {
  cam() { view = (view + 1) % 3; cam.ready = false; },
  reset() { if (!busy) place(car.x, car.y, car.a, true, car.z); },
  menu() { openMenu(running); },
};
const ALIAS = { KeyW: "ArrowUp", KeyS: "ArrowDown", KeyA: "ArrowLeft", KeyD: "ArrowRight" };
const ONCE = { KeyC: "cam", KeyR: "reset", KeyM: "menu", Escape: "menu" };
addEventListener("keydown", (e) => {
  if (!city || e.ctrlKey || e.metaKey || e.altKey) return;
  const act = ONCE[e.code];
  if (act) { if (!e.repeat && (running || act === "menu")) ACT[act](); return; }
  const k = ALIAS[e.code] || e.code;
  if (running && (k.startsWith("Arrow") || k === "Space")) { keys.add(k); e.preventDefault(); }
});
addEventListener("keyup", (e) => keys.delete(ALIAS[e.code] || e.code));
addEventListener("blur", () => keys.clear());
for (const b of document.querySelectorAll("[data-act]")) b.onclick = () => { ACT[b.dataset.act](); if (running) $("view").focus(); };
for (const b of document.querySelectorAll("[data-key]")) {
  const set = (on) => (e) => { e.preventDefault(); keys[on ? "add" : "delete"](b.dataset.key); b.classList.toggle("on", on); };
  b.addEventListener("pointerdown", set(true));
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(ev, set(false));
  b.addEventListener("contextmenu", (e) => e.preventDefault());
}

async function start() {
  const get = async (file, opt) => {
    const res = await fetch(file, opt);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    return new Response(res.body.pipeThrough(new DecompressionStream("gzip")));
  };
  const base = await (await get("base.json.gz", { cache: "no-cache" })).json();
  const relief = decodeRelief(base.relief, new Uint8Array(await (await get(`relief.bin.gz?v=${base.version}`)).arrayBuffer()));
  setRelief(relief);
  base.hoods = base.hoods.map(([name, p]) => { const ring = unpack(p); return { name, ring, box: new THREE.Box2().setFromPoints(ring) }; });
  await signFont();
  world = new World(base, relief, renderer, RADIUS);
  model = buildCar(); scene.add(world.group, buildLandmarks(base), model.root);
  for (const k of ["areas", "roads", "coast", "red"]) delete base[k];
  city = base;

  const [la, lo] = base.origin, f = la * Math.PI / 180;
  const ky = 111132.95 - 559.85 * Math.cos(2 * f) + 1.18 * Math.cos(4 * f), kx = 111412.88 * Math.cos(f) - 93.5 * Math.cos(3 * f);
  const go = (p) => place((p[3] - lo) * kx, (p[2] - la) * ky, p[5] || 0, p[4] || true);
  for (const p of PLACES) {
    const b = document.createElement("button"), s = document.createElement("span");
    b.type = "button"; b.append(p[0], s); s.textContent = p[1];
    b.onclick = () => { go(p); openMenu(false); };
    $("places").append(b);
  }
  const pick = $("hoods"), sorted = [...base.hoods].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  for (const h of sorted) pick.add(new Option(h.name));
  $("gohood").onclick = () => { const h = sorted[pick.selectedIndex]; place(...heart(h), 0, true); openMenu(false); };
  go(PLACES[0]);
  $("status").textContent = "A cidade inteira, com as ruas, os sentidos e a altura dos prédios do mapa real. Escolha onde começar.";
  $("places").hidden = $("byhood").hidden = false;
  window.game = { car, keys, city, world, place, renderer, scene, camera, step, lean, near: nearestRoad, kindOf, roadOf, heightOf, stops, H, setView: (v) => { view = v; cam.ready = false; }, at: () => here, busy: () => !!busy, go: (i) => go(PLACES[i]) };
  requestAnimationFrame(frame);
}

function heart({ ring, box }) { // ponto do bairro mais longe das divisas, em uma malha simples
  let best = [ring[0].x, ring[0].y], far = -1;
  for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) {
    const x = box.min.x + (box.max.x - box.min.x) * i / 12, y = box.min.y + (box.max.y - box.min.y) * j / 12;
    if (!inRing(x, y, ring)) continue;
    let d = Infinity;
    ring.forEach((a, k) => { const b = ring[(k + 1) % ring.length]; d = Math.min(d, onSeg(x, y, { ax: a.x, ay: a.y, bx: b.x, by: b.y }).d); });
    if (d > far) { far = d; best = [x, y]; }
  }
  return best;
}

start().catch((e) => {
  console.error(e);
  $("status").textContent = "Não foi possível carregar a cidade: " + e.message;
});
