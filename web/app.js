// Dirigir em Fortaleza.
// Eixos: x = leste, y = altura, z = sul (norte = -z). Unidade: metro.
import * as THREE from "./vendor/three.module.min.js";
import { inRing, onSeg, unpack } from "./util.js";
import { LAKE, LIMIT, PILLAR, SEA, SOFT, TREE } from "./tile.js";
import { World, heightOf, kindOf, roadOf, stops } from "./world.js";
import { H, decodeRelief, setRelief } from "./relief.js";
import { buildCar } from "./car.js";
import { COLORS, MODELS } from "./models.js";
import { PERSONS, buildPerson } from "./person.js";
import { night } from "./lamps.js";
import { Clock, Sky } from "./sky.js";
import { signFont } from "./signs.js";
import { Sound } from "./sound.js";
import { buildLandmarks } from "./landmarks.js";
import { PLACES } from "./places.js";
import { Gps } from "./gps.js";
import { Traffic } from "./transito.js";
import { FLEET, Fleet } from "./frota.js";

const $ = (id) => document.getElementById(id);
const COARSE = matchMedia("(pointer: coarse)").matches;
const RADIUS = COARSE ? 900 : 1500; // o celular carrega menos cidade em volta do carro
const MSG = { [SEA]: "Daqui em diante é mar", [LIMIT]: "Limite de Fortaleza", [LAKE]: "Aqui é água" };

// ------------------------------------------------------------------ mundo

const renderer = new THREE.WebGLRenderer({ canvas: $("view"), antialias: true, stencil: true, powerPreference: "high-performance" });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, .3, 9000);

const sky = new Sky(scene), sun = sky.sun, clock = new Clock(new URLSearchParams(location.search).get("hora"));
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
let shade = 0;
function shadows(half) { // alcance das sombras, em metros: a pé é menor e mais nítido, senão a sombra se solta dos pés
  shade = half;
  Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 10, far: 700 }).updateProjectionMatrix();
  sun.shadow.normalBias = half > 100 ? .25 : .04; sun.shadow.bias = -.0004 * half / 130;
}
shadows(130);
let dawn = 0;
function daylight(now) { // o sol anda devagar: basta acertar a luz de tempos em tempos
  if (now < dawn) return;
  dawn = now + 5000;
  sky.set(clock.ms, clock.hour, ...city.origin);
  night.on.value = sky.lamps; night.awake.value = sky.awake; world.lit = sky.lamps > 0; world.lamps.halo.uniforms.px.value = renderer.domElement.height;
  $("clock").textContent = clock.text + " em Fortaleza";
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(Math.min(devicePixelRatio, COARSE ? 1.5 : 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.fov = w < h ? 74 : 58; camera.updateProjectionMatrix();
}
addEventListener("resize", resize); resize();

// ------------------------------------------------------------------ simulação

// Quem se move: o carro ou, a pé, a pessoa. body é o corpo em uso: model (carro) ou person.
const car = { x: 0, y: 0, z: 0, vz: 0, deck: false, rise: 0, slope: 0, bank: 0, a: 0, v: 0, steer: 0, slide: 0, roll: 0, pitch: 0, spin: 0, lat: 0, hit: 0, pace: 0, feet: 0 };
const keys = new Set(), sound = new Sound();
let city, world, gps, traffic, fleet, model, person, body, ride = "car", busy = null, view = 0, running = false, here = null, wrong = 0, alertUntil = 0;
const cam = { a: 0, d: 7, slope: 0, ready: false };

const onFoot = () => body === person;

function step(dt) {
  if (onFoot()) return walk(dt);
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

  const grip = hand ? 10 : 8, L = model.size.base; // o volante perde curso com a velocidade
  const max = Math.min(.6, Math.atan(L * grip / Math.max(1, sp * sp)));
  const want = turn * max, rate = (turn ? 2.2 : 3.6) * dt;
  car.steer += Math.max(-rate, Math.min(rate, want - car.steer));
  car.a += car.v / L * Math.tan(car.steer) * dt;
  car.x += Math.cos(car.a) * car.v * dt;
  car.y += Math.sin(car.a) * car.v * dt;
  collide(); if (traffic.on) bump();
  settle(dt);

  const lat = car.v * car.v / L * Math.tan(car.steer), ease = 1 - Math.exp(-dt * 8);
  car.lat = lat;
  car.roll += (Math.max(-9, Math.min(9, lat)) * .008 - car.roll) * ease;
  car.pitch += (Math.max(-9, Math.min(6, (car.v - v0) / dt)) * .006 - car.pitch) * ease;
  car.spin -= car.v * dt / model.size.r; car.pace = car.v;
}

function walk(dt) { // a pé: vira no lugar, anda, corre e dá passos para trás
  const fast = keys.has("Run"), run = fast || keys.has("Shift") || keys.has("Space"), turn = (keys.has("ArrowLeft") ? 1 : 0) - (keys.has("ArrowRight") ? 1 : 0);
  const want = fast || keys.has("ArrowUp") ? run ? 5.5 : 1.9 : keys.has("ArrowDown") ? -1.2 : 0, most = 11 * dt;
  car.v += Math.max(-most, Math.min(most, want - car.v));
  car.steer += (turn * 2.6 - car.steer) * (1 - Math.exp(-dt * 12)); car.a += car.steer * dt;
  const { x, y } = car, c = Math.cos(car.a), n = Math.sin(car.a);
  car.x += c * car.v * dt; car.y += n * car.v * dt;
  collide(); if (traffic.on) bump();
  settle(dt);
  const went = (car.x - x) * c + (car.y - y) * n; // contra a parede, as pernas param
  car.pace += (went / dt - car.pace) * (1 - Math.exp(-dt * 15));
  car.feet += person.move(went, car.steer, dt);
}

function settle(dt) { // assenta o carro no piso: chão, viaduto ou túnel
  const AXLE = body.size.base / 2; // do centro do carro a cada eixo
  const c = Math.cos(car.a) * AXLE, n = Math.sin(car.a) * AXLE, t = Math.tan(car.slope) * AXLE;
  const f = world.floor(car.x + c, car.y + n, car.z + t).z, r = world.floor(car.x - c, car.y - n, car.z - t).z;
  car.deck = world.floor(car.x, car.y, car.z).deck;
  car.rise = Math.max(-.35, Math.min(.35, (f - r) / (2 * AXLE)));
  const to = (f + r) / 2; // o carro acompanha a rampa e só o que sobra é amortecido
  car.z += car.v * car.rise * dt;
  const gap = to - car.z;
  if (gap < -.3) { car.vz -= 9.8 * dt; car.z = Math.max(to, car.z + car.vz * dt); } // saiu de um lugar alto: cai
  else { car.vz = 0; car.z += gap * (dt ? 1 - Math.exp(-dt * 14) : 1); }
}

function lean(dt) { // inclinação da carroceria: ladeira pelos eixos, lateral pelas rodas
  const c = Math.cos(car.a), n = Math.sin(car.a), z = (l) => world.floor(car.x - n * l, car.y + c * l, car.z).z;
  const k = 1 - Math.exp(-dt * 12), w = body.size.track;
  car.slope += (Math.atan(car.rise) - car.slope) * k;
  car.bank += (Math.max(-.35, Math.min(.35, Math.atan((z(w) - z(-w)) / (2 * w)))) - car.bank) * k;
}

const RADII = { [TREE]: .2, [PILLAR]: .6 }; // tronco e pilar

function collide() {
  const R = body.size.wide || .92, end = body.size.reach, foot = onFoot();
  for (const off of end ? [end, 0, -end] : [0]) {
    const c = Math.cos(car.a), n = Math.sin(car.a);
    let px = car.x + c * off, py = car.y + n * off;
    world.solids(px, py, R + .3, (s) => {
      const kind = kindOf(s);
      if (kind === SOFT || !stops(s, car)) return;
      const q = onSeg(px, py, s), min = R + (RADII[kind] || 0);
      if (q.d >= min || q.d < 1e-6) return;
      const nx = (px - q.x) / q.d, ny = (py - q.y) / q.d, push = min - q.d;
      car.x += nx * push; car.y += ny * push; px += nx * push; py += ny * push;
      if (MSG[kind]) alertMsg(MSG[kind]);
      if (foot) return; // a pessoa só escorrega pela parede
      const into = -(c * nx + n * ny) * Math.sign(car.v); // 1 = batida de frente
      if (into > 0) { const v = car.v; car.v *= Math.max(0, 1 - into * 1.15); if (!MSG[kind]) car.hit += Math.abs(v - car.v); }
      if (off && into > .05 && into < .9) { // raspando: alinha com a parede
        const side = Math.sign(c * ny - n * nx);
        car.a += side * Math.sign(off) * .02 * Math.min(1, Math.abs(car.v) / 4);
      }
    });
  }
}

function bump() { // o jogador contra os carros do trânsito
  const R = body.size.wide || .92, end = body.size.reach, foot = onFoot();
  for (const off of end ? [end, 0, -end] : [0]) traffic.near(car.x + Math.cos(car.a) * off, car.y + Math.sin(car.a) * off, R, car.z, (c, q, min) => {
    const nx = (car.x + Math.cos(car.a) * off - q.x) / q.d, ny = (car.y + Math.sin(car.a) * off - q.y) / q.d;
    car.x += nx * (min - q.d); car.y += ny * (min - q.d); c.stun = 2.5;
    if (foot) return;
    const into = (car.v * Math.cos(car.a) - c.v * Math.cos(c.a)) * -nx + (car.v * Math.sin(car.a) - c.v * Math.sin(c.a)) * -ny; // rapidez com que se aproximam
    if (into > 0) { car.hit += into; car.v += into * .9 * (Math.cos(car.a) * nx + Math.sin(car.a) * ny); }
  });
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
  const foot = onFoot(), back = (foot || !q.r.one) && Math.cos(a) * q.dx + Math.sin(a) * q.dy < 0 ? -1 : 1; // mão única manda no sentido
  const dx = q.dx * back, dy = q.dy * back, lane = foot ? q.r.w / 2 - .4 : q.r.one ? 0 : q.r.w / 4; // mão dupla: pista da direita; a pé, a beira da rua
  Object.assign(car, { x: q.x + dy * lane, y: q.y - dx * lane, z: q.z, vz: 0, a: Math.atan2(dy, dx), v: 0, steer: 0, roll: 0, pitch: 0, pace: 0 });
  if (foot) collide();
  for (let i = 0; i < 20; i++) { settle(0); lean(.1); }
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
  const against = !onFoot() && here && here.r.one && here.r.prio && here.d < here.r.w / 2 &&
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
  const { root, size } = body, { shell, wheels } = model, foot = onFoot();
  root.position.set(car.x, car.z, -car.y);
  if (foot) { root.rotation.set(0, car.a, 0); if (!running) person.move(0, 0, dt); }
  else {
    root.rotation.set(-car.bank, car.a, car.slope, "YZX"); shell.rotation.set(car.roll, 0, car.pitch);
    for (const w of wheels) { w.w.rotation.z = car.spin; w.pivot.rotation.y = w.front ? car.steer : 0; }
  }

  let da = car.a - cam.a; da = Math.atan2(Math.sin(da), Math.cos(da));
  cam.a = cam.ready ? cam.a + da * (1 - Math.exp(-dt * (foot ? 7 : 4.5))) : car.a;
  cam.slope = cam.ready ? cam.slope + (car.slope - cam.slope) * (1 - Math.exp(-dt * 4)) : car.slope;
  const tilt = Math.tan(cam.slope), Z = car.z;
  if (mode === "config") orbit(dt);
  else if (foot) follow(dt);
  else if (view === 0) {
    const c = Math.cos(cam.a), n = Math.sin(cam.a), far = 4.65 + size.long + Math.abs(car.v) * .05, up = (size.high - 1.48) * .8;
    const free = Math.max(size.long + .45, blockedAt(car.x, car.y, car.x - c * (far + .6), car.y - n * (far + .6)) * (far + .6) - .6);
    cam.d = !cam.ready || free < cam.d ? free : cam.d + (free - cam.d) * (1 - Math.exp(-dt * 3));
    const bx = car.x - c * cam.d, by = car.y - n * cam.d;
    camera.position.set(bx, Math.max(Z + 2.75 + up - tilt * cam.d * .7, car.deck ? Z - tilt * cam.d + 1.4 : H(bx, by) + 1.4), -by);
    camera.lookAt(car.x + c * 7, Z + 1.55 + up + tilt * 7, -(car.y + n * 7));
  } else if (view === 1) {
    const c = Math.cos(car.a), n = Math.sin(car.a);
    camera.position.set(car.x + c * .75, Z + 1.35 + tilt * .75, -(car.y + n * .75));
    camera.lookAt(car.x + c * 20, Z + 1.5 + tilt * 20, -(car.y + n * 20));
  } else if (view === 3) { // de frente, um pouco de lado
    const a = cam.a + .5, c = Math.cos(a), n = Math.sin(a), d = Math.max(size.long + .65, blockedAt(car.x, car.y, car.x + c * 6, car.y + n * 6) * 6 - .6);
    camera.position.set(car.x + c * d, Math.max(Z + 1.5 + tilt * d, car.deck ? -1e4 : H(car.x + c * d, car.y + n * d) + .6), -(car.y + n * d));
    camera.lookAt(car.x, Z + .8, -car.y);
  } else {
    const c = Math.cos(cam.a), n = Math.sin(cam.a);
    camera.position.set(car.x - c * 95, Z + 105, -(car.y - n * 95));
    camera.lookAt(car.x + c * 35, Z, -(car.y + n * 35));
  }
  const seen = view !== 1 || mode === "config";
  shell.visible = seen && !foot; person.root.visible = seen && foot;
  const braking = keys.has("Space") || keys.has("ArrowDown") && car.v > .2;
  const under = H(car.x, car.y) - car.z > 4; // dentro de um túnel
  if (!foot) model.lights(camera, dt, { brake: braking, reversing: car.v < -.1, dark: under ? 1 : sky.night });
  night.inside.value += ((under ? sky.lamps : 0) - night.inside.value) * (1 - Math.exp(-dt * 6));
  if (tick++ && !foot && (!COARSE || !cam.ready || tick % 2)) { // no primeiro quadro ainda não há mapa de sombras
    sky.dome.position.copy(root.position); world.setUnder(car.z + 1.3 < H(car.x, car.y));
    model.reflect(scene, !cam.ready);
  }
  cam.ready = true;
  sky.dome.position.copy(camera.position);
  world.setUnder(camera.position.y < H(camera.position.x, -camera.position.z) - .05);

  const texel = shade * 2 / 2048, ahead = foot || view === 2 ? 30 : 60; // passo fixo evita tremor da sombra
  const tx = Math.round((car.x + Math.cos(cam.a) * ahead) / texel) * texel, tz = Math.round(-(car.y + Math.sin(cam.a) * ahead) / texel) * texel;
  sun.target.position.set(tx, Math.round(Z), tz); sun.position.copy(sky.toward).multiplyScalar(350).add(sun.target.position);
  if (fleet) { fleet.group.visible = traffic.on; if (traffic.on) fleet.draw(traffic.cars, camera, sky.lamps, renderer.domElement.height, last); }
  renderer.render(scene, camera);
}

function follow(dt) { // câmeras de quem anda a pé: por trás, pelos olhos, do alto e de frente
  const Z = car.z, floor = (x, y) => car.deck ? -1e4 : H(x, y);
  const free = (a, far, min) => { const c = Math.cos(a), n = Math.sin(a); return Math.max(min, blockedAt(car.x, car.y, car.x + c * (far + .4), car.y + n * (far + .4)) * (far + .4) - .4); };
  if (view === 1) {
    const c = Math.cos(car.a), n = Math.sin(car.a), eye = Z + person.size.high - .12;
    camera.position.set(car.x + c * .1, eye, -(car.y + n * .1)); camera.lookAt(car.x + c * 20, eye - .6, -(car.y + n * 20));
  } else if (view === 2) {
    const c = Math.cos(cam.a), n = Math.sin(cam.a);
    camera.position.set(car.x - c * 24, Z + 30, -(car.y - n * 24)); camera.lookAt(car.x + c * 6, Z, -(car.y + n * 6));
  } else {
    const front = view === 3, a = front ? cam.a + .45 : cam.a + Math.PI, far = front ? 2.8 : 3.5, d = free(a, far, .7);
    cam.d = !cam.ready || d < cam.d ? d : cam.d + (d - cam.d) * (1 - Math.exp(-dt * 3));
    const x = car.x + Math.cos(a) * cam.d, y = car.y + Math.sin(a) * cam.d;
    camera.position.set(x, Math.max(Z + (front ? 1.45 : 2.05), floor(x, y) + .5), -y);
    if (front) camera.lookAt(car.x, Z + 1, -car.y); else camera.lookAt(car.x + Math.cos(cam.a) * 4, Z + 1, -(car.y + Math.sin(cam.a) * 4));
  }
}

const still = matchMedia("(prefers-reduced-motion: reduce)");
function orbit(dt) { // configurações: a câmera dá a volta no carro ou na pessoa, no espaço livre ao lado do painel
  const { long, high } = body.size, foot = onFoot(), px = Math.tan(camera.fov * Math.PI / 360) / innerHeight;
  if (!cam.ready) cam.turn = .65; else if (!still.matches) cam.turn += dt * .3;
  const a = car.a + cam.turn, c = Math.cos(a), n = Math.sin(a), far = Math.max(foot ? 2.6 : 5.4, (long + .5) / (px * room.w) + .9, (high / 2 + .3) / (px * room.h) + long);
  const free = Math.max(long + (foot ? .8 : 1.05), blockedAt(car.x, car.y, car.x + c * (far + .6), car.y + n * (far + .6)) * (far + .6) - .6);
  cam.d = cam.ready ? cam.d + (free - cam.d) * (1 - Math.exp(-dt * 4)) : free;
  const x = car.x + c * cam.d, y = car.y + n * cam.d;
  camera.position.set(x, Math.max(car.z + (foot ? 1.4 : 1.9), car.deck ? -1e4 : H(x, y) + .6), -y);
  camera.lookAt(car.x, car.z + high * (foot ? .5 : .45), -car.y);
}

let last = 0, left = 0, plateT = 0, tick = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(.1, (now - last) / 1000 || 0); last = now;
  daylight(now);
  world.update(car.x, car.y, now, !!busy); world.lamps.update(renderer, world.tiles, car.x, car.y);
  const loading = busy || !world.covers(car.x, car.y, 12);
  $("load").classList.toggle("on", running && !!loading);
  if (loading) $("load").textContent = world.broken ? "Não foi possível abrir o mapa: " + world.broken : world.failed > 2 ? "Sem resposta do mapa, tentando de novo…" : "Carregando o mapa…";
  if (running && !loading) {
    for (left += dt; left >= 1 / 120; left -= 1 / 120) step(1 / 120);
    lean(dt);
    if (traffic.on) for (let t = dt; t > 1e-4; t -= .05) traffic.step(Math.min(.05, t), world.street.time.value);
    plateT += dt;
    if (plateT > .15) { updatePlate(plateT); plateT = 0; }
    $("kmh").textContent = Math.round(Math.abs(car.pace) * 3.6);
    if (now > alertUntil) $("alert").classList.remove("on");
    gps.update(dt, now);
  }
  if (running) gps.mini(now);
  const braking = keys.has("ArrowDown"), gas = car.v < -.2 ? braking : keys.has("ArrowUp") || braking && car.v < .2; // em ré, quem acelera é a seta para baixo
  sound.update({ id: model.id, mode, view, v: loading ? 0 : car.v, gas: gas && !loading, hand: keys.has("Space"), lat: car.lat, hit: car.hit, foot: onFoot(), feet: car.feet, run: Math.abs(car.pace) > 3 }, dt);
  car.hit = car.feet = 0;
  draw(dt);
}

// ------------------------------------------------------------------ interface

let mode = "menu", back = "menu"; // menu (lugares), config (configurações), map (mapa do GPS) ou drive; back = para onde as configurações voltam
const room = { w: 1, h: 1 }; // espaço livre ao lado do painel de configurações
function show(to) {
  if (to === "config") { back = mode; $("moves").hidden = back === "menu"; }
  if (to === "config" || mode === "config") cam.ready = false;
  mode = to; running = to === "drive"; keys.clear();
  document.body.classList.toggle("menu", to === "menu"); document.body.classList.toggle("config", to === "config"); document.body.classList.toggle("map", to === "map");
  frameView();
  if (to === "map") { gps.opened(); if (!COARSE) $("search").focus({ preventScroll: true }); else $("atlas").querySelector("[data-act]").focus({ preventScroll: true }); return; } // no celular, o teclado só sobe se a pessoa tocar na busca
  const first = to === "menu" ? $("places").querySelector("button") : to === "config" ? $("rides").querySelector("[aria-pressed=true]") : $("view");
  first?.focus({ preventScroll: true });
}
function frameView() { // com o painel aberto, centra a cena no espaço livre: à esquerda dele ou acima
  if (mode !== "config") { camera.clearViewOffset(); return; }
  const { left, top } = $("config").getBoundingClientRect(), beside = left > innerWidth * .3;
  room.w = beside ? left : innerWidth; room.h = beside ? innerHeight : top;
  camera.setViewOffset(innerWidth, innerHeight, (innerWidth - room.w) / 2, (innerHeight - room.h) / 2, innerWidth, innerHeight);
}
addEventListener("resize", frameView);
const ACT = {
  cam() { look((view + 1) % 4); },
  reset() { if (!busy) place(car.x, car.y, car.a, true, car.z); if (mode === "config") show("drive"); },
  menu() { show(mode === "menu" ? "drive" : "menu"); },
  config() { show(mode === "config" ? back : "config"); },
  map() { show(mode === "map" ? "drive" : "map"); },
  esc() { show(mode === "config" ? back : mode === "menu" || mode === "map" ? "drive" : "config"); },
  ride() { choose({ ride: ride === "car" ? "walk" : "car" }); if (running) alertMsg(onFoot() ? "A pé" : "De carro"); },
  sound() { sound.toggle(); labels(); },
  traffic() { choose({ traffic: !choice.traffic }); if (running) alertMsg(choice.traffic ? "Trânsito ligado" : "Trânsito desligado"); },
};
function look(v) { view = v; cam.ready = false; labels(); }

// Tudo o que se escolhe nas configurações fica guardado no navegador, menos a câmera.
const choice = { ride: "car", model: "hatch", color: COLORS[0][1], person: "mulher", shirt: COLORS[5][1], traffic: false };
try {
  const old = JSON.parse(localStorage.getItem("carro")) || {}, rgb = /^#[0-9a-f]{6}$/;
  if (old.ride === "walk") choice.ride = old.ride;
  if (Object.hasOwn(MODELS, old.model)) choice.model = old.model;
  if (Object.hasOwn(PERSONS, old.person)) choice.person = old.person;
  choice.traffic = old.traffic === true;
  if (rgb.test(old.color)) choice.color = old.color;
  if (rgb.test(old.shirt)) choice.shirt = old.shirt;
} catch { /* sem armazenamento: vale o padrão */ }
function choose(change) {
  Object.assign(choice, change);
  if (model.id !== choice.model) model.dress(choice.model);
  if (person.id !== choice.person) person.dress(choice.person);
  model.color(choice.color); person.color(choice.shirt);
  if (!body || ride !== choice.ride) board(choice.ride);
  if (choice.traffic && !fleet) fleet = new Fleet(scene, traffic.cap);
  if (traffic.on !== choice.traffic) traffic.toggle(choice.traffic);
  labels();
  try { localStorage.setItem("carro", JSON.stringify(choice)); } catch { /* idem */ }
}
function board(to) { // troca de transporte: a pessoa desce onde o carro está; o carro volta na rua mais próxima
  const moved = !!body, foot = to === "walk";
  ride = to; body = foot ? person : model; cam.ready = false; keys.clear();
  Object.assign(car, { v: 0, pace: 0, steer: 0, roll: 0, pitch: 0, lat: 0, slope: 0, bank: 0, hit: 0, feet: 0 });
  if (foot) model.beam.intensity = 0; // o facho continua na cena: tirá-lo mudaria todos os materiais
  for (const w of model.wheels) w.pivot.visible = !foot;
  shadows(foot ? 60 : 130);
  if (moved && !foot && !busy) place(car.x, car.y, car.a, true, car.z);
  gps?.again();
  document.body.classList.toggle("walk", foot);
  $("less").textContent = foot ? "Voltar" : "Freio"; $("more").textContent = foot ? "Andar" : "Acelerar";
  for (const row of document.querySelectorAll("[data-ride]")) row.hidden = row.dataset.ride !== to;
}
const press = (box, key, value) => { let any = false; for (const b of $(box).querySelectorAll("button")) { const on = b.dataset[key] === String(value); any ||= on; b.setAttribute("aria-pressed", on); } return any; };
function labels() { // deixa o painel de acordo com as escolhas
  press("rides", "to", ride); press("models", "model", choice.model); press("persons", "person", choice.person); press("views", "view", view); press("sounds", "on", sound.on); press("traffics", "on", choice.traffic);
  for (const [box, value] of [["colors", choice.color], ["shirts", choice.shirt]]) { const preset = press(box, "color", value), own = $(box).querySelector("input"); own.value = value; own.parentElement.classList.toggle("on", !preset); }
  $("views").querySelector("[data-view='1']").textContent = onFoot() ? "Pelos olhos" : "Por dentro";
  frameView();
}
function fillConfig() {
  const button = (box, key, value, text, act) => { const b = document.createElement("button"); b.type = "button"; b.dataset[key] = value; b.textContent = text; b.onclick = act; $(box).append(b); return b; };
  for (const [id, text] of [["car", "Carro"], ["walk", "A pé"]]) button("rides", "to", id, text, () => choose({ ride: id }));
  for (const [id, [name]] of Object.entries(MODELS)) button("models", "model", id, name, () => choose({ model: id }));
  for (const [id, name] of Object.entries(PERSONS)) button("persons", "person", id, name, () => choose({ person: id }));
  ["De trás", "Por dentro", "Do alto", "De frente"].forEach((name, i) => button("views", "view", i, name, () => look(i)));
  for (const on of [true, false]) button("sounds", "on", on, on ? "Ligado" : "Desligado", () => { if (sound.on !== on) ACT.sound(); });
  for (const on of [true, false]) button("traffics", "on", on, on ? "Ligado" : "Desligado", () => { if (choice.traffic !== on) choose({ traffic: on }); });
  for (const [box, key] of [["colors", "color"], ["shirts", "shirt"]]) {
    for (const [name, hex] of COLORS) { const b = button(box, "color", hex, "", () => choose({ [key]: hex })); b.title = name; b.setAttribute("aria-label", name); b.style.background = hex; }
    const own = document.createElement("label"), i = document.createElement("input");
    own.title = "Outra cor"; i.type = "color"; i.setAttribute("aria-label", "Outra cor"); i.oninput = () => choose({ [key]: i.value }); own.append(i); $(box).append(own);
  }
}
const ALIAS = { KeyW: "ArrowUp", KeyS: "ArrowDown", KeyA: "ArrowLeft", KeyD: "ArrowRight", ShiftLeft: "Shift", ShiftRight: "Shift" };
const ONCE = { KeyC: "cam", KeyR: "reset", KeyM: "menu", Escape: "esc", KeyV: "config", KeyE: "ride", KeyN: "sound", KeyT: "traffic", KeyG: "map" };
addEventListener("keydown", (e) => {
  if (!city || e.ctrlKey || e.metaKey || e.altKey) return;
  const act = ONCE[e.code];
  if (act && (e.target.id === "hoods" || e.target.id === "search") && e.code !== "Escape") return; // na lista de bairros e na busca, as letras são do nome
  if (act && mode === "map" && act !== "map" && act !== "esc") return;
  if (act) { if (!e.repeat && (running || act !== "cam" && act !== "reset" && !((act === "ride" || act === "map") && mode === "menu"))) ACT[act](); return; }
  const k = ALIAS[e.code] || e.code;
  if (running && (k.startsWith("Arrow") || k === "Space" || k === "Shift")) { keys.add(k); e.preventDefault(); }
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
  traffic = new Traffic({
    world, H, fleet: FLEET, cap: COARSE ? 26 : 60, net: () => gps?.net, hour: () => clock.hour,
    player: () => ({ x: car.x, y: car.y, z: car.z, a: car.a, v: car.v, foot: onFoot(), len: onFoot() ? .5 : body.size.long * 2, wide: onFoot() ? .5 : 1.75 }),
  });
  model = buildCar(renderer, sky, COARSE); person = buildPerson(); fillConfig(); choose({}); scene.add(world.group, buildLandmarks(base), model.root, person.root);
  city = base;

  const [la, lo] = base.origin, f = la * Math.PI / 180;
  const ky = 111132.95 - 559.85 * Math.cos(2 * f) + 1.18 * Math.cos(4 * f), kx = 111412.88 * Math.cos(f) - 93.5 * Math.cos(3 * f);
  const at = (p) => [(p[3] - lo) * kx, (p[2] - la) * ky], go = (p) => place((p[3] - lo) * kx, (p[2] - la) * ky, p[5] || 0, p[4] || true);
  for (const p of PLACES) {
    const b = document.createElement("button"), s = document.createElement("span");
    b.type = "button"; b.append(p[0], s); s.textContent = p[1];
    b.onclick = () => { go(p); show("drive"); };
    $("places").append(b);
  }
  const pick = $("hoods"), sorted = [...base.hoods].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  for (const h of sorted) pick.add(new Option(h.name));
  $("gohood").onclick = () => { const h = sorted[pick.selectedIndex]; place(...heart(h), 0, true); show("drive"); };
  gps = new Gps(base, car, {
    scene, url: new URL(`./rede.bin.gz?v=${base.version}`, location.href).href, hoodAt, spots: PLACES.map((p) => ({ name: p[0], sub: p[1], x: at(p)[0], y: at(p)[1], road: p[4] })),
    foot: onFoot, night: () => sky.night > .5, street: () => here?.r.name, say: (t) => { alertMsg(t); alertUntil += 2500; }, isOpen: () => mode === "map", close: () => show("drive"), focus: () => $("view").focus({ preventScroll: true }),
  });
  for (const k of ["areas", "roads", "coast", "red"]) delete base[k];
  go(PLACES[0]);
  $("status").textContent = "A cidade inteira, com as ruas, os sentidos e a altura dos prédios do mapa real. Escolha onde começar.";
  $("places").hidden = $("byhood").hidden = $("tocar").hidden = false;
  window.game = { sky, night, clock, setClock: (t) => { clock.set(t); dawn = 0; }, model, person, car, keys, sound, city, world, gps, traffic, place, renderer, scene, camera, step, lean, near: nearestRoad, kindOf, roadOf, heightOf, stops, H, setView: look, at: () => here, busy: () => !!busy, go: (i) => go(PLACES[i]) };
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
