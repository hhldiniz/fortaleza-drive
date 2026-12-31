// Dia e noite pela hora de Fortaleza: posição real do sol, cores do céu e intensidade das luzes.
import * as THREE from "./vendor/three.module.min.js";

const D = Math.PI / 180, FORTALEZA = -3; // fuso, sem horário de verão
const mod = (v, n) => (v % n + n) % n;
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export function sunAt(ms, lat, lon) { // direção do sol (x = leste, y = altura, z = sul) e altura em graus
  const d = ms / 864e5 - 10957.5, g = (357.529 + .98560028 * d) * D, L = (280.459 + .98564736 * d + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * D, e = 23.439 * D;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const h = mod(18.697374558 + 24.06570982441908 * d, 24) * 15 * D + lon * D - ra, f = lat * D;
  const up = Math.sin(f) * Math.sin(dec) + Math.cos(f) * Math.cos(dec) * Math.cos(h);
  return { dir: new THREE.Vector3(-Math.cos(dec) * Math.sin(h), up, -(Math.sin(dec) * Math.cos(f) - Math.cos(dec) * Math.sin(f) * Math.cos(h))), alt: Math.asin(up) / D };
}

export class Clock { // hora de Fortaleza; ?hora=19:30 no endereço começa em outra hora
  constructor(at) { this.shift = 0; if (at) this.set(at); }
  get ms() { return Date.now() + this.shift; }
  set(at) { // "HH:MM", ou null para voltar à hora real
    const m = /^(\d{1,2}):(\d{2})$/.exec(at || "");
    this.shift = m ? ((+m[1] - FORTALEZA) * 60 + +m[2]) * 6e4 - mod(Date.now(), 864e5) : 0;
  }
  get hour() { return mod(this.ms / 36e5 + FORTALEZA, 24); }
  get text() { const m = Math.floor(this.hour * 60); return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; }
}

// Altura do sol em graus -> cor do horizonte, cor do alto do céu, luz do céu e luz do chão.
const KEYS = [
  [-14, 0x111a2c, 0x04070f, 0x7088bd, 0x2b2c36, .34],
  [-7, 0x2c3658, 0x0c1732, 0x7f93c4, 0x3a3a48, .5],
  [-2, 0xa9788a, 0x24416f, 0xb0b4d8, 0x6d6470, .95],
  [3, 0xe6bd9c, 0x3f76ac, 0xd6dcea, 0x97897a, 1.35],
  [14, 0xcfdcdc, 0x3f8bc6, 0xdcefff, 0xb7a88c, 1.65],
  [24, 0xbfdce6, 0x3f8fcb, 0xdcefff, 0xb7a88c, 1.75],
].map(([a, low, high, sky, soil, k]) => ({ a, low: new THREE.Color(low), high: new THREE.Color(high), sky: new THREE.Color(sky), soil: new THREE.Color(soil), k }));
const MOON = new THREE.Vector3(.42, .72, .5).normalize(); // lua simbólica: posição e fase não são as reais
const DUSK = new THREE.Color(0xff8a48), NOON = new THREE.Color(0xfff0d2), MOONLIGHT = new THREE.Color(0xa9c0f0);

export class Sky {
  constructor(scene) {
    this.alt = 90; this.lamps = 0; this.night = 0; this.awake = 0;
    this.toward = new THREE.Vector3(); // de onde vem a luz que faz sombra: sol ou lua
    this.hemi = new THREE.HemisphereLight(); this.sun = new THREE.DirectionalLight();
    this.shine = { value: 1 };
    this.u = { low: { value: new THREE.Color() }, high: { value: new THREE.Color() }, sun: { value: new THREE.Vector3() }, moon: { value: MOON }, warm: { value: 0 }, dark: { value: 0 } };
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(8000, 24, 12), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, uniforms: this.u,
      vertexShader: "varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position.z = 0.; }",
      fragmentShader: `uniform vec3 low, high, sun, moon; uniform float warm, dark; varying vec3 vD;
        float hash(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
        void main() {
          vec3 d = normalize(vD);
          float h = max(d.y, 0.), near = max(0., dot(d, sun));
          vec3 c = mix(low, high, pow(clamp(h * 1.25, 0., 1.), .62));
          float side = max(0., dot(normalize(d.xz + 1e-4), normalize(sun.xz + 1e-4)));
          c += warm * vec3(1., .36, .08) * pow(side, 3.) * exp(-h * 7.) * .55; // clarão do lado em que o sol nasce ou se põe
          c += (1. - dark) * vec3(1., .86, .62) * (smoothstep(.99985, .99995, near) * 4. + pow(near, 350.) * .35);
          if (dark > 0.) {
            vec3 q = d * 210., k = floor(q); float r = hash(k);
            c += dark * step(.9965, r) * smoothstep(.5, .1, length(fract(q) - .5)) * smoothstep(.02, .3, h) * (.25 + 1.2 * fract(r * 7919.));
            float m = dot(d, moon);
            c += dark * (vec3(.92, .93, .86) * smoothstep(.99982, .99990, m) + vec3(.10, .13, .2) * pow(max(0., m), 400.));
          }
          gl_FragColor = vec4(c, 1.);
          #include <colorspace_fragment>
        }`,
    }));
    this.dome.renderOrder = -10; this.dome.frustumCulled = false;
    scene.background = this.u.low.value; scene.fog = new THREE.Fog(0, 500, 3400); this.fog = scene.fog;
    scene.add(this.dome, this.hemi, this.sun, this.sun.target);
  }

  set(ms, hour, lat, lon) {
    const { dir, alt } = sunAt(ms, lat, lon), i = Math.max(1, KEYS.findIndex((k) => k.a > alt)), last = KEYS.length - 1;
    const b = KEYS[alt >= KEYS[last].a ? last : i], a = KEYS[alt >= KEYS[last].a ? last : i - 1], t = a === b ? 0 : Math.max(0, (alt - a.a) / (b.a - a.a));
    this.alt = alt;
    this.u.low.value.copy(a.low).lerp(b.low, t); this.u.high.value.copy(a.high).lerp(b.high, t);
    this.hemi.color.copy(a.sky).lerp(b.sky, t); this.hemi.groundColor.copy(a.soil).lerp(b.soil, t); this.hemi.intensity = a.k + (b.k - a.k) * t;
    this.fog.color.copy(this.u.low.value);
    this.u.sun.value.copy(dir); this.u.warm.value = smooth(-9, -1, alt) * (1 - smooth(4, 16, alt));
    this.night = this.u.dark.value = 1 - smooth(-9, 0, alt);
    this.lamps = 1 - smooth(-2, 1.5, alt); // acendem com o sol quase no horizonte
    // Janelas acesas: muitas no começo da noite, poucas de madrugada.
    const H = [[0, .16], [2, .07], [4.5, .08], [6, .3], [17, .3], [19, .55], [21.5, .5], [23, .28], [24, .16]], j = H.findIndex(([h]) => h > hour);
    this.awake = this.lamps * (H[j - 1][1] + (H[j][1] - H[j - 1][1]) * (hour - H[j - 1][0]) / (H[j][0] - H[j - 1][0]));
    if (alt > -3) { // o sol nunca fica rente demais, senão a sombra vira risco
      this.toward.copy(dir); this.toward.y = Math.max(.09, dir.y); this.toward.normalize();
      this.sun.color.copy(DUSK).lerp(NOON, smooth(1, 26, alt)); this.sun.intensity = 2.5 * smooth(-1.5, 16, alt);
    } else { this.toward.copy(MOON); this.sun.color.copy(MOONLIGHT); this.sun.intensity = .32 * smooth(4, 10, -alt); }
    this.shine.value = this.sun.intensity / 2.5;
  }
}
