// O som dos carros, todo sintetizado, sem gravações. Cada motor é uma volta de pulsos de escapamento, um por explosão,
// tocada mais rápido ou mais devagar conforme o giro; filtros fixos fazem o papel do cano e do abafador.
const REF = 2200, CYCLES = 24; // giro em que os pulsos são desenhados e quantos ciclos (de duas voltas) antes de repetir

// Um motor por modelo de web/models.js.
// fire: força de cada explosão, na ordem; late: atraso dela, em graus; rise/fall: subida e queda do pulso, em graus;
// rasp: chiado do pulso; drive: distorção em carga; muffler: corte do abafador, em Hz, sem e com carga;
// pipe: ressonâncias [Hz, dB]; tick: batida mecânica [volume, Hz]; fan: ventoinha; gears: velocidade (m/s) no giro máximo, por marcha.
export const VOICES = {
  hatch: { // 1.0 de quatro cilindros: fino e girador
    idle: 880, red: 6200, launch: 1300, gears: [11.5, 20.5, 30, 41, 52], fire: [1, .93, .97, .9], late: [0, 1, -1, 0], rise: 3, fall: 15,
    rasp: .25, drive: 1.6, muffler: [1500, 4200], pipe: [[190, 6], [480, 5], [1300, 4]], tick: [.1, 3200], fan: 0, wind: 1, level: 1 },
  seda: { // 2.0 bem abafado: liso e baixo
    idle: 740, red: 6000, launch: 1000, gears: [13, 23, 34, 46, 60], fire: [1, .98, 1, .97], late: [0, 0, 0, 0], rise: 6, fall: 22,
    rasp: .08, drive: 1.1, muffler: [700, 2000], pipe: [[115, 6], [270, 4]], tick: [.03, 2600], fan: 0, wind: .8, level: .8 },
  suv: { // V6: ronco cheio, com as duas bancadas um pouco diferentes
    idle: 680, red: 5800, launch: 1000, gears: [12, 21, 32, 44, 58], fire: [1, .74, .97, .78, 1, .72], late: [0, 5, 0, 4, 0, 5], rise: 5, fall: 20,
    rasp: .14, drive: 1.7, muffler: [850, 2600], pipe: [[88, 6], [205, 5], [430, 4]], tick: [.03, 2400], fan: 0, wind: 1.15, level: .8 },
  picape: { // diesel turbo: gira pouco, bate muito e assobia
    idle: 760, red: 4200, launch: 750, gears: [8.5, 15, 23.5, 34, 46], fire: [1, .88, .96, .84], late: [0, 2, -1, 2], rise: 2.5, fall: 18,
    rasp: .2, drive: 2, muffler: [1000, 2200], pipe: [[78, 6], [175, 5], [360, 3]], tick: [.9, 1700], fan: 0, turbo: 1, wind: 1.2, level: .95 },
  besouro: { // quatro cilindros opostos, a ar: pipoca desigual, com a ventoinha por cima
    idle: 850, red: 4600, launch: 900, gears: [11, 20.5, 31, 43], fire: [1, .6, .9, .7], late: [0, 11, -4, 13], rise: 2.5, fall: 13,
    rasp: .3, drive: 1.5, muffler: [1700, 3400], pipe: [[150, 5], [640, 8], [1500, 5]], tick: [.3, 2900], fan: .55, pops: .15, wind: 1.1, level: 1.05 },
  bugue: { // o mesmo motor, com escapamento aberto e sem capota
    idle: 950, red: 5200, launch: 1300, gears: [11, 19.5, 29, 40], fire: [1, .62, .92, .72], late: [0, 10, -4, 12], rise: 1.8, fall: 14,
    rasp: .6, drive: 3.2, muffler: [2600, 6500], pipe: [[130, 6], [400, 6], [1100, 5]], tick: [.2, 2900], fan: .3, pops: 1, wind: 2, open: true, level: 1.5 },
};

// ------------------------------------------------------------------ câmbio

// O jogo não tem marchas: elas existem só para o som, tiradas da velocidade.
export class Gearbox {
  constructor(voice) { this.voice = voice; this.gear = 0; this.rpm = voice.idle; this.load = 0; this.wait = this.shift = this.blip = 0; }
  rev() { this.blip = .9; } // acelerada em ponto morto
  step(v, gas, dt) {
    const { idle, red, gears, launch } = this.voice, sp = Math.abs(v), at = (g) => sp / gears[g] * red;
    this.wait -= dt; this.shift -= dt; this.blip -= dt;
    if (v < -.1) this.gear = 0; // a ré é curta como a primeira
    else if (this.wait <= 0) {
      const from = this.gear, up = red * (gas ? .74 : .5), down = red * (gas ? .36 : .24);
      if (at(this.gear) > up) while (this.gear < gears.length - 1 && at(this.gear) > up) this.gear++;
      else while (this.gear && at(this.gear) < down) this.gear--;
      if (this.gear !== from) { this.wait = .7; this.shift = this.gear > from ? .24 : .1; }
    }
    let to = Math.max(at(this.gear), idle + (gas ? launch : 0)), push = gas && this.shift <= 0, tau = to > this.rpm ? .09 : .16; // parado, a embreagem patina
    if (this.blip > 0) { push = this.blip > .5; to = push ? red * .62 : idle; tau = push ? .16 : .3; }
    this.rpm = Math.min(red, this.rpm + (to - this.rpm) * (1 - Math.exp(-dt / tau)));
    this.load += ((push ? 1 : 0) - this.load) * (1 - Math.exp(-dt / .06));
  }
}

// ------------------------------------------------------------------ peças do som

function dice(seed) { return () => { seed = seed * 16807 % 2147483647; return seed / 1073741824 - 1; }; } // -1..1, sempre igual

const kept = new WeakMap(); // sons prontos, por contexto de áudio
function keep(ctx, name, make) {
  if (!kept.has(ctx)) kept.set(ctx, new Map());
  const all = kept.get(ctx); if (!all.has(name)) all.set(name, make()); return all.get(name);
}
function toBuffer(ctx, data) { const b = ctx.createBuffer(1, data.length, ctx.sampleRate); b.copyToChannel(data, 0); return b; }

const noise = (ctx) => keep(ctx, "ruído", () => { const r = dice(77); return toBuffer(ctx, Float32Array.from({ length: ctx.sampleRate * 3 }, r)); });

function pulses(ctx, { fire, late, rise, fall, rasp }, tick) { // escapamento ou, com tick, a batida mecânica; emenda sem costura
  const cycle = Math.round(ctx.sampleRate * 120 / REF), n = cycle * CYCLES, out = new Float32Array(n), r = dice(tick ? 5 : 9), deg = cycle / 720;
  for (let c = 0; c < CYCLES; c++) fire.forEach((force, i) => {
    const start = Math.round((c + i / fire.length) * cycle + (late[i] + r() * 1.5) * deg + n), amp = force * (1 + r() * .07);
    const len = Math.round((tick ? 60 : fall * 9) * deg);
    let hiss = 0;
    for (let k = 0; k < len; k++) {
      const a = k / deg;
      if (tick) { out[(start + k) % n] += amp * r() * Math.exp(-a / 11); continue; }
      const push = (1 - Math.exp(-a / rise)) * Math.exp(-a / fall), pull = (1 - Math.exp(-a / fall)) * Math.exp(-a / (fall * 1.7)); // a onda volta como vácuo
      hiss += (r() - hiss) * .5;
      out[(start + k) % n] += amp * (push * (1 + hiss * rasp * 2) - pull * .62);
    }
  });
  let mean = 0, top = 0;
  for (const v of out) mean += v / n;
  for (let i = 0; i < n; i++) { out[i] -= mean; top = Math.max(top, Math.abs(out[i])); }
  for (let i = 0; i < n; i++) out[i] /= top;
  return toBuffer(ctx, out);
}

const CURVE = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * 4)); // entrada de -1 a 1 = -4 a 4

function gain(ctx, v, to) { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; }
function filter(ctx, type, f, q, to, db = 0) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = db; if (to) b.connect(to); return b; }
function loop(ctx, buffer, to, rate = 1, from = 0) { const s = ctx.createBufferSource(); s.buffer = buffer; s.loop = true; s.playbackRate.value = rate; s.connect(to); s.start(0, from); return s; }
function burst(ctx, to, type, f, q, loud, time) { // estalo de ruído que morre em `time` segundos
  const t = ctx.currentTime, g = gain(ctx, 0, to), b = filter(ctx, type, f, q, g), s = ctx.createBufferSource();
  s.buffer = noise(ctx); s.connect(b); s.start(t, Math.random() * 2, time * 5); s.onended = () => g.disconnect();
  g.gain.setValueAtTime(loud, t); g.gain.setTargetAtTime(0, t + .004, time);
}

export class Engine {
  constructor(ctx, id, to) {
    const v = this.voice = VOICES[id]; this.ctx = ctx; this.spool = 0;
    this.out = gain(ctx, 0, to); this.all = [];
    // Escapamento: pulsos, distorção, abafador e ressonâncias do cano.
    this.tail = gain(ctx, 0, this.out);
    let next = filter(ctx, "highpass", 38, .7, this.tail);
    for (const [f, db] of v.pipe) next = filter(ctx, "peaking", f, 2.2, next, db);
    this.pipe = next;
    this.muffler = filter(ctx, "lowpass", v.muffler[0], .8, next);
    const bend = ctx.createWaveShaper(); bend.curve = CURVE; bend.connect(this.muffler);
    this.drive = gain(ctx, .1, bend);
    this.turn = [loop(ctx, keep(ctx, id, () => pulses(ctx, v)), this.drive)];
    // Batida de válvulas ou de injeção.
    this.tick = gain(ctx, 0, this.out);
    this.turn.push(loop(ctx, keep(ctx, id + " batida", () => pulses(ctx, v, true)), filter(ctx, "bandpass", v.tick[1], .9, this.tick)));
    this.all.push(...this.turn);
    if (v.fan) { this.fan = gain(ctx, 0, this.out); this.blades = filter(ctx, "bandpass", 500, 2.5, this.fan); this.all.push(loop(ctx, noise(ctx), this.blades)); }
    if (v.turbo) { this.whistle = gain(ctx, 0, this.out); this.rotor = ctx.createOscillator(); this.rotor.connect(this.whistle); this.rotor.start(); this.all.push(this.rotor); }
  }
  aim(param, value, tau = .025) { param.setTargetAtTime(value, this.ctx.currentTime, tau); }
  set(rpm, load, dt = 0) {
    const v = this.voice, turn = rpm / v.red;
    for (const s of this.turn) this.aim(s.playbackRate, rpm / REF);
    this.aim(this.drive.gain, (.5 + .5 * load) * v.drive / 4);
    this.aim(this.muffler.frequency, v.muffler[0] + (v.muffler[1] - v.muffler[0]) * (.25 * turn + .75 * load * (.5 + .5 * turn)));
    this.aim(this.tail.gain, (.55 + .2 * turn + .25 * load) / Math.sqrt(1 + v.drive * load));
    this.aim(this.tick.gain, v.tick[0] * (.45 + .55 * turn) * (1 + .4 * load));
    this.aim(this.out.gain, v.level, .05);
    if (this.fan) { this.aim(this.blades.frequency, 200 + rpm * .36); this.aim(this.fan.gain, v.fan * turn * (.4 + turn)); }
    if (this.whistle) {
      this.spool += (turn * load - this.spool) * (dt ? 1 - Math.exp(-dt / .5) : 1); // demora a encher
      this.aim(this.rotor.frequency, 1800 + 3800 * this.spool); this.aim(this.whistle.gain, .035 * this.spool * v.turbo);
    }
  }
  pop() { burst(this.ctx, this.pipe, "lowpass", 900 + Math.random() * 900, .7, .5 + Math.random() * .6, .012 + Math.random() * .014); }
  stop() {
    this.aim(this.out.gain, 0, .04);
    const end = this.ctx.currentTime + .3; for (const s of this.all) s.stop(end);
    this.all[0].onended = () => this.out.disconnect();
  }
}

// ------------------------------------------------------------------ o conjunto

export class Sound {
  constructor() {
    this.ctx = null; this.on = true; this.id = null; this.crash = this.squeal = this.spit = 0;
    try { this.on = localStorage.getItem("som") !== "0"; } catch { /* sem armazenamento: começa ligado */ }
    // O navegador só libera o som depois de um toque ou tecla.
    for (const ev of ["pointerdown", "pointerup", "click", "keydown"]) addEventListener(ev, () => this.wake(), { capture: true, passive: true });
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.ctx?.suspend(); else this.wake(); });
  }
  toggle() {
    this.on = !this.on;
    try { localStorage.setItem("som", this.on ? "1" : "0"); } catch { /* idem */ }
    if (this.on) this.wake(); else this.ctx?.suspend();
    return this.on;
  }
  wake() {
    if (!this.on || document.hidden || !window.AudioContext || navigator.userActivation?.hasBeenActive === false) return;
    if (!this.ctx) this.build(new AudioContext());
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
  }
  build(ctx) {
    this.ctx = ctx;
    const limit = ctx.createDynamicsCompressor(); limit.threshold.value = -10; limit.ratio.value = 8; limit.attack.value = .004; limit.release.value = .18; limit.connect(gain(ctx, .68, ctx.destination)); // o limitador devolve volume: a folga evita estourar
    this.master = gain(ctx, 0, limit);
    this.cabin = filter(ctx, "lowpass", 18000, .5, this.master); this.motor = gain(ctx, .7, this.cabin);
    const hiss = (type, f, q, rate, from) => { const g = gain(ctx, 0, this.master), b = filter(ctx, type, f, q, g); loop(ctx, noise(ctx), b, rate, from); return { g, b }; };
    this.road = hiss("bandpass", 420, .6, .8, 0); this.wind = hiss("bandpass", 700, .5, 1, 1);
    // Pneu cantando: ruído em duas ressonâncias estreitas, que tremem um pouco.
    this.skid = gain(ctx, 0, this.master); this.tyres = [[870, 18, 5], [1790, 22, 3]].map(([f, q, loud]) => { const b = filter(ctx, "bandpass", f, q, gain(ctx, loud, this.skid)); loop(ctx, noise(ctx), b, 1, 2); return b; });
  }
  // Chamado a cada quadro. s: { id, mode, view, v, gas, hand, lat, hit }
  update(s, dt) {
    if (this.id !== s.id) { // trocou de carro: troca o motor, e na escolha dá uma acelerada para mostrá-lo
      const first = !this.id; this.id = s.id; this.box = new Gearbox(VOICES[s.id]); this.engine?.stop(); this.engine = null;
      if (!first && s.mode === "garage") this.box.rev();
    }
    const { ctx, box } = this, voice = box.voice, was = box.load, still = s.mode !== "drive", v = still ? 0 : s.v, sp = Math.abs(v);
    box.step(v, !still && s.gas, dt);
    if (!ctx || ctx.state !== "running") return;
    this.engine ||= new Engine(ctx, s.id, this.motor);
    const aim = (p, value, tau = .05) => p.setTargetAtTime(value, ctx.currentTime, tau), inside = s.view === 1 && !still, far = s.view === 2 && !still;
    aim(this.master.gain, s.mode === "menu" ? 0 : far ? .4 : .9, .08);
    aim(this.cabin.frequency, inside && !voice.open ? 1100 : 18000, .08);
    const wobble = 1 + Math.sin(performance.now() * .011) * Math.sin(performance.now() * .0047) * .018 * (1 - box.load); // a lenta nunca é perfeita
    this.engine.set(box.rpm * wobble, box.load, dt);

    // Estouros no escapamento ao tirar o pé.
    if (was > .5 && box.load <= .5 && box.rpm > voice.red * .4) this.spit = .9;
    this.spit -= dt;
    if (voice.pops && this.spit > 0 && Math.random() < dt * 14 * voice.pops) this.engine.pop();

    aim(this.road.g.gain, .3 * Math.min(1.4, sp / 25) ** 1.3 * (inside ? 1.2 : 1)); aim(this.road.b.frequency, 260 + sp * 12);
    aim(this.wind.g.gain, .16 * Math.min(2, (sp / 25) ** 2) * voice.wind); aim(this.wind.b.frequency, 450 + sp * 22);
    const slip = sp < 2 ? 0 : s.hand ? Math.min(1, sp / 9) : sp > 9 ? Math.max(0, Math.min(.3, (Math.abs(s.lat) - 7.2) * .4)) : 0; // freio de mão ou curva no limite
    this.squeal += (slip - this.squeal) * (1 - Math.exp(-dt / .07));
    aim(this.skid.gain, .5 * this.squeal, .03);
    this.tyres.forEach((b, i) => aim(b.frequency, (i ? 1790 : 870) * (.88 + sp * .006 + Math.random() * .05), .06));

    this.crash -= dt;
    if (s.hit > 1.2 && this.crash <= 0) { // batida: baque e lataria
      const k = Math.min(1, s.hit / 12); this.crash = .3;
      burst(ctx, this.master, "lowpass", 160, .8, 1.2 + 3 * k, .07 + .06 * k); burst(ctx, this.master, "bandpass", 1500, .7, .25 + 1.1 * k, .03 + .07 * k);
    }
  }
}
