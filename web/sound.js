// O som dos carros. Cada motor são gravações de um carro de verdade, cortadas por tools/sons.py em laços de giro constante:
// tocam juntos, cada um acelerado ou freado até o giro do momento, e só se ouvem os dois mais próximos dele.
// Origem e licença das gravações: web/sons/creditos.html.

// Um motor por modelo de web/models.js.
// idle: marcha lenta; launch: quanto o giro sobe na arrancada; up: giro da troca de marcha com o pé embaixo;
// gears: velocidade (m/s) a cada 1000 rpm, por marcha; muffler: corte dos agudos, em Hz, sem e com carga;
// wind: vento; open: sem capota; level: volume.
export const VOICES = {
  hatch: { idle: 950, launch: 700, up: 3100, gears: [2.3, 4.2, 6.3, 8.5, 10.8], muffler: [900, 3500], wind: 1, level: 1 },
  seda: { idle: 780, launch: 600, up: 2700, gears: [2.6, 4.8, 7.3, 10, 13], muffler: [700, 2600], wind: .8, level: .85 },
  suv: { idle: 750, launch: 600, up: 2600, gears: [2.6, 4.8, 7.4, 10.2, 13.5], muffler: [800, 3200], wind: 1.15, level: 1 },
  picape: { idle: 900, launch: 500, up: 2400, gears: [2.6, 4.7, 7.4, 10.8, 14.5], muffler: [1100, 3500], wind: 1.2, level: 1 },
  besouro: { idle: 850, launch: 600, up: 2500, gears: [3, 5.7, 9, 13], muffler: [1300, 4500], wind: 1.1, level: 1 },
  bugue: { idle: 1150, launch: 800, up: 3000, gears: [2.7, 5, 7.8, 11.2], muffler: [1500, 7000], wind: 2, open: true, level: 1.2 },
};

// ------------------------------------------------------------------ câmbio

// O jogo não tem marchas: elas existem só para o som, tiradas da velocidade.
export class Gearbox {
  constructor(voice) { this.voice = voice; this.gear = 0; this.rpm = voice.idle; this.load = 0; this.wait = this.shift = this.blip = 0; }
  rev() { this.blip = .9; } // acelerada em ponto morto
  step(v, gas, dt) {
    const { idle, up, gears, launch } = this.voice, sp = Math.abs(v), at = (g) => sp / gears[g] * 1000;
    this.wait -= dt; this.shift -= dt; this.blip -= dt;
    if (v < -.1) this.gear = 0; // a ré é curta como a primeira
    else if (this.wait <= 0) {
      const from = this.gear, high = up * (gas ? 1 : .7), low = up * (gas ? .44 : .36);
      if (at(this.gear) > high) while (this.gear < gears.length - 1 && at(this.gear) > high) this.gear++;
      else while (this.gear && at(this.gear) < low) this.gear--;
      if (this.gear !== from) { this.wait = .7; this.shift = this.gear > from ? .28 : .1; }
    }
    let to = Math.max(at(this.gear), idle + (gas ? launch : 0)), push = gas && this.shift <= 0, tau = to > this.rpm ? .12 : .18; // parado, a embreagem patina
    if (this.blip > 0) { push = this.blip > .5; to = push ? up : idle; tau = push ? .18 : .35; }
    this.rpm = Math.min(up * 1.3, this.rpm + (to - this.rpm) * (1 - Math.exp(-dt / tau)));
    this.load += ((push ? 1 : 0) - this.load) * (1 - Math.exp(-dt / .09));
  }
}

// ------------------------------------------------------------------ peças do som

const BASE = new URL("sons/", import.meta.url), kept = new WeakMap(); // sons prontos, por contexto de áudio
function keep(ctx, name, make) {
  if (!kept.has(ctx)) kept.set(ctx, new Map());
  const all = kept.get(ctx); if (!all.has(name)) all.set(name, make()); return all.get(name);
}

async function get(file, as) { const r = await fetch(new URL(file, BASE)); if (!r.ok) throw new Error(`${file}: ${r.status}`); return r[as](); }
let marks; // sons.json: onde cada laço começa e termina, em segundos
// Gravações de um carro (ou "comum": pneu e batida), já decodificadas.
export function recording(ctx, name) {
  return keep(ctx, name, () => (async () => {
    const [index, data] = await Promise.all([marks ||= get("sons.json", "json"), get(name + ".mp3", "arrayBuffer")]);
    return { buffer: await ctx.decodeAudioData(data), marks: index[name] };
  })().catch((e) => { marks = null; kept.get(ctx).delete(name); throw e; })); // sem rede: tenta de novo na próxima vez
}

const noise = (ctx) => keep(ctx, "ruído", () => {
  const b = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
});

function gain(ctx, v, to) { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; }
function filter(ctx, type, f, q, to) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; if (to) b.connect(to); return b; }
function loop(ctx, buffer, to, [start, end] = [0, buffer.duration], from = start) {
  const s = ctx.createBufferSource(); s.buffer = buffer; s.loop = true; s.loopStart = start; s.loopEnd = end; s.connect(to); s.start(0, from); return s;
}

export class Engine {
  constructor(ctx, id, to, { buffer, marks }) {
    this.ctx = ctx; this.id = id; this.voice = VOICES[id];
    this.out = gain(ctx, 0, to); this.muffler = filter(ctx, "lowpass", this.voice.muffler[0], .5, this.out);
    this.layers = marks.map(([rpm, ...span]) => { const g = gain(ctx, 0, this.muffler); return { rpm, g, s: loop(ctx, buffer, g, span) }; });
  }
  aim(param, value, tau = .025) { param.setTargetAtTime(value, this.ctx.currentTime, tau); }
  set(rpm, load) {
    const { muffler, level, up } = this.voice, all = this.layers, turn = Math.min(1, rpm / up);
    let i = 0; while (i < all.length - 2 && rpm > all[i + 1].rpm) i++;
    const k = Math.max(0, Math.min(1, Math.log(rpm / all[i].rpm) / Math.log(all[i + 1].rpm / all[i].rpm))), mix = k * k * (3 - 2 * k) * Math.PI / 2;
    all.forEach(({ rpm: own, g, s }, j) => {
      this.aim(s.playbackRate, rpm / own);
      this.aim(g.gain, j === i ? Math.cos(mix) : j === i + 1 ? Math.sin(mix) : 0);
    });
    this.aim(this.muffler.frequency, muffler[0] + (muffler[1] - muffler[0]) * load, .05); // com o pé embaixo o motor abre
    this.aim(this.out.gain, level * (.5 + .15 * turn + .35 * load), .05);
  }
  stop() {
    this.aim(this.out.gain, 0, .04);
    for (const { s } of this.layers) s.stop(this.ctx.currentTime + .3);
    this.layers[0].s.onended = () => this.out.disconnect();
  }
}

// ------------------------------------------------------------------ o conjunto

export class Sound {
  constructor() {
    this.ctx = null; this.on = true; this.id = null; this.crash = this.squeal = 0;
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
    const hiss = (f, q, from) => { const g = gain(ctx, 0, this.master), b = filter(ctx, "bandpass", f, q, g); loop(ctx, noise(ctx), b, undefined, from); return { g, b }; };
    this.road = hiss(420, .6, 0); this.wind = hiss(700, .5, 1);
    this.skid = gain(ctx, 0, this.master); this.tyres = this.bang = null;
    recording(ctx, "comum").then(({ buffer, marks: { pneu, batida } }) => { this.tyres = loop(ctx, buffer, this.skid, pneu); this.bang = { buffer, span: batida }; }).catch(() => {});
  }
  async fit(id) { // põe o motor do carro, se ele ainda for o escolhido quando a gravação chegar
    try { const clip = await recording(this.ctx, id); if (this.id === id && !this.engine) this.engine = new Engine(this.ctx, id, this.motor, clip); } catch { /* sem a gravação, o carro fica mudo */ }
  }
  hit(k) { // k: força, de 0 a 1
    const { ctx, bang } = this; if (!bang) return;
    const t = ctx.currentTime, s = ctx.createBufferSource(), g = gain(ctx, .25 + .75 * k, this.master);
    s.buffer = bang.buffer; s.playbackRate.value = .9 + Math.random() * .2; s.connect(filter(ctx, "lowpass", 900 + 9000 * k, .5, g));
    g.gain.setTargetAtTime(0, t + .12 + .9 * k, .1 + .15 * k); // encostão é curto e abafado
    s.start(t, bang.span[0], bang.span[1] - bang.span[0]); s.onended = () => g.disconnect();
  }
  step(run) { // um passo, sorteado entre os gravados
    const { ctx } = this;
    recording(ctx, "passos").then(({ buffer, marks }) => {
      let i; do i = Math.floor(Math.random() * marks.length); while (i === this.trod); this.trod = i;
      const [start, end] = marks[i], s = ctx.createBufferSource(), g = gain(ctx, (run ? .9 : .5) * (.85 + Math.random() * .3), this.master);
      s.buffer = buffer; s.playbackRate.value = (run ? 1.08 : .96) + Math.random() * .1; s.connect(g); s.start(0, start + .05, end - start - .05); s.onended = () => g.disconnect();
    }).catch(() => {});
  }
  // Chamado a cada quadro. s: { id, mode, view, v, gas, hand, lat, hit, foot, feet, run }; foot: a pé; feet: passos dados desde o último
  update(s, dt) {
    if (this.id !== s.id) { // trocou de carro: troca o motor, e na escolha dá uma acelerada para mostrá-lo
      const first = !this.id; this.id = s.id; this.box = new Gearbox(VOICES[s.id]); this.engine?.stop(); this.engine = null; this.asked = false;
      if (!first && s.mode === "config" && !s.foot) this.box.rev();
    }
    const { ctx, box } = this, voice = box.voice, still = s.mode !== "drive" || s.foot, v = still ? 0 : s.v, sp = Math.abs(v);
    box.step(v, !still && s.gas, dt);
    if (!ctx || ctx.state !== "running") return;
    if (!this.asked && !s.foot) { this.asked = true; this.fit(s.id); }
    const aim = (p, value, tau = .05) => p.setTargetAtTime(value, ctx.currentTime, tau), inside = s.view === 1 && !still, far = s.view === 2 && s.mode === "drive";
    aim(this.motor.gain, s.foot ? 0 : .7);
    if (s.foot && s.feet) this.step(s.run);
    aim(this.master.gain, s.mode === "menu" ? 0 : far ? .4 : .9, .08);
    aim(this.cabin.frequency, inside && !voice.open ? 1100 : 18000, .08);
    this.engine?.set(box.rpm, box.load);

    aim(this.road.g.gain, .3 * Math.min(1.4, sp / 25) ** 1.3 * (inside ? 1.2 : 1)); aim(this.road.b.frequency, 260 + sp * 12);
    aim(this.wind.g.gain, .16 * Math.min(2, (sp / 25) ** 2) * voice.wind); aim(this.wind.b.frequency, 450 + sp * 22);
    const slip = sp < 2 ? 0 : s.hand ? Math.min(1, sp / 9) : sp > 9 ? Math.max(0, Math.min(.3, (Math.abs(s.lat) - 7.2) * .4)) : 0; // freio de mão ou curva no limite
    this.squeal += (slip - this.squeal) * (1 - Math.exp(-dt / .07));
    aim(this.skid.gain, .9 * this.squeal, .03);
    if (this.tyres) aim(this.tyres.playbackRate, .8 + Math.min(.3, sp * .008), .1);

    this.crash -= dt;
    if (s.hit > 1.2 && this.crash <= 0) { this.crash = .3; this.hit(Math.min(1, s.hit / 12)); }
  }
}
