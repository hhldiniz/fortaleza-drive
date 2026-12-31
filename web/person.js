// Quem anda a pé: um homem ou uma mulher, com o corpo em peças articuladas e o passo calculado pela distância andada.
// Eixos: x = frente, y = altura, z = direita; a origem fica no chão, entre os pés.
import * as THREE from "./vendor/three.module.min.js";
import { lit } from "./lamps.js";
import { merge } from "./util.js";

const SKIN = 0xa9714b, HAIR = 0x1d1511, SHOE = 0xe9e6df, SOLE = 0x8d8f92, LIP = 0x7d4336;
const ball = (x, y, z, a, b, c, n = 14) => new THREE.SphereGeometry(1, n, Math.round(n * .7)).scale(a, b, c).translate(x, y, z);

function loft(rings, n = 16) { // corpo liso por anéis ovais, de baixo para cima: [y, meia profundidade, meia largura, avanço]
  const p = [], q = [], last = rings.length - 1;
  for (const [y, a, b, x = 0] of rings) for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2; p.push(x + Math.cos(t) * a, y, Math.sin(t) * b); }
  for (let j = 0; j < last; j++) for (let i = 0; i < n; i++) { const a = j * n + i, b = j * n + (i + 1) % n; q.push(a, a + n, b, b, a + n, b + n); }
  for (const [j, up] of [[0, 0], [last, 1]]) { // tampas
    const c = p.length / 3; p.push(rings[j][3] || 0, rings[j][0], 0);
    for (let i = 0; i < n; i++) { const a = j * n + i, b = j * n + (i + 1) % n; q.push(...up ? [c, b, a] : [c, a, b]); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); g.setIndex(q); g.computeVertexNormals();
  return g;
}

// Alturas do tronco contam a partir do quadril; as dos membros, da junta para baixo.
const PEOPLE = {
  homem: {
    name: "Homem", high: 1.77, thigh: .44, shin: .41, sole: .08, legs: .095, neck: .6, shoulder: [.45, .198], upper: .28,
    hips: [[-.12, .08, .1], [-.05, .118, .165], [.04, .112, .164], [.1, .1, .15]], cloth: 0x3b4657, // bermuda
    shirt: [[-.045, .134, .186], [.03, .13, .184], [.12, .118, .17], [.22, .118, .172], [.34, .132, .195, .005], [.42, .128, .208], [.475, .108, .196], [.52, .078, .125], [.548, .062, .07]],
    thighs: [[-.4, .082, .084], [-.38, .086, .088], [-.2, .092, .092], [-.05, .096, .092], [.04, .07, .07]], bare: true,
    shins: [[-.42, .038, .036], [-.3, .045, .043], [-.14, .058, .054, -.008], [-.04, .052, .05], [.05, .054, .052]],
    sleeve: [[-.17, .06, .058], [-.08, .062, .06], [-.01, .064, .062], [.022, .055, .052], [.045, .034, .03]], arm: .042, head: 1,
  },
  mulher: {
    name: "Mulher", high: 1.67, thigh: .425, shin: .39, sole: .075, legs: .088, neck: .555, shoulder: [.41, .158], upper: .26,
    hips: [[-.12, .085, .1], [-.05, .122, .168], [.03, .108, .16], [.1, .088, .13]], cloth: 0x2c4166, // calça jeans
    shirt: [[-.045, .137, .186], [.02, .13, .18], [.1, .102, .148], [.17, .094, .13], [.25, .106, .142, .008], [.32, .12, .154, .016], [.38, .104, .164, .006], [.435, .086, .158], [.478, .062, .1], [.5, .05, .058]],
    thighs: [[-.44, .056, .054], [-.3, .068, .066], [-.12, .088, .086], [.04, .072, .072]], bare: false,
    shins: [[-.37, .046, .044], [-.28, .046, .044], [-.13, .056, .052, -.008], [-.02, .055, .053], [.04, .052, .05]],
    sleeve: [[-.09, .046, .044], [-.04, .05, .048], [-.005, .052, .05], [.02, .045, .042], [.038, .026, .024]], arm: .034, head: .95, long: true,
  },
};
export const PERSONS = Object.fromEntries(Object.entries(PEOPLE).map(([id, p]) => [id, p.name]));

function headParts(long) { // origem no alto do pescoço
  const y = .115, out = [
    [ball(0, y + .012, 0, .1, .118, .083, 20), SKIN], [ball(.012, y - .05, 0, .076, .072, .062, 16), SKIN], // crânio e queixo
    [ball(.1, y - .012, 0, .018, .026, .014, 10), SKIN], [new THREE.TorusGeometry(.026, .0045, 6, 12, 1.5).rotateZ(-Math.PI / 2 - .75).rotateY(Math.PI / 2).scale(.8, .8, 1).translate(.083, y - .044, 0), LIP],
  ];
  for (const s of [1, -1]) {
    out.push([ball(-.004, y - .004, s * .083, .02, .03, .01, 10), SKIN], [ball(.084, y + .016, s * .034, .012, .011, .016, 10), 0xf4f2ee], [ball(.093, y + .016, s * .034, .0055, .008, .008, 8), 0x24160f]);
    out.push([new THREE.BoxGeometry(.012, .007, .036).rotateX(s * .03).translate(.092, y + .038, s * .035), HAIR]);
  }
  out.push([new THREE.SphereGeometry(1, 22, 10, 0, Math.PI * 2, 0, 1.62).rotateZ(.55).scale(long ? .113 : .108, long ? .13 : .126, long ? .096 : .09).translate(-.006, y + .014, 0), HAIR]);
  if (long) out.push([loft([[-.12, .03, .07, -.098], [-.09, .042, .092, -.094], [0, .052, .098, -.078], [.09, .066, .094, -.05], [.16, .07, .085, -.035]], 18), HAIR]);
  return out;
}

function shoe(sole) { // a origem é o tornozelo
  return [[loft([[-sole, .13, .046, .045], [-sole + .022, .134, .048, .045]]), SOLE], [loft([[-sole + .02, .13, .046, .045], [-sole + .05, .115, .043, .035], [-sole + .078, .066, .04, -.004], [.03, .045, .04, -.008]]), SHOE]];
}

export function buildPerson() {
  const root = new THREE.Group(), group = (to) => { const g = new THREE.Group(); to.add(g); return g; };
  const own = lit(new THREE.MeshLambertMaterial({ vertexColors: true }), { own: "inside" }), dye = lit(new THREE.MeshLambertMaterial(), { own: "inside" });
  const mesh = (to, mat = own) => { const m = new THREE.Mesh(new THREE.BufferGeometry(), mat); m.castShadow = true; to.add(m); return m; };
  const body = group(root), chest = group(body), head = group(chest), hips = mesh(body), neck = mesh(chest), shirt = mesh(chest, dye), face = mesh(head);
  const sides = [1, -1].map((s) => { // perna e braço de cada lado
    const leg = group(body), knee = group(leg), ankle = group(knee), arm = group(chest), elbow = group(arm);
    return { s, leg, knee, ankle, arm, elbow, thigh: mesh(leg), shin: mesh(knee), foot: mesh(ankle), sleeve: mesh(arm, dye), upper: mesh(arm), fore: mesh(elbow) };
  });
  const fill = (m, parts) => { m.geometry.dispose(); m.geometry = merge(parts); };
  let P = null, phase = 0, pace = 0, life = 0;

  return {
    root, id: null, size: null,
    dress(id) {
      P = PEOPLE[id]; this.id = id;
      this.size = { base: .3, track: .15, reach: 0, wide: .3, long: .3, high: P.high };
      fill(hips, [[loft(P.hips, 20), P.cloth]]); fill(shirt, [[loft(P.shirt, 22), 0xffffff]]);
      fill(neck, [[loft([[P.neck - .11, .056 * P.head, .06 * P.head], [P.neck + .05, .05 * P.head, .05 * P.head]]), SKIN]]);
      fill(face, headParts(P.long)); head.position.y = P.neck; head.scale.setScalar(P.head);
      const r = P.arm, u = P.upper, f = u * .92;
      for (const o of sides) {
        o.leg.position.set(0, 0, o.s * P.legs); o.knee.position.y = -P.thigh; o.ankle.position.y = -P.shin;
        o.arm.position.set(0, P.shoulder[0], o.s * P.shoulder[1]); o.elbow.position.y = -u;
        fill(o.thigh, [[loft(P.thighs), P.cloth], ...P.bare ? [[loft([[-P.thigh - .03, .052, .05], [-P.thigh + .12, .066, .064]]), SKIN]] : []]);
        fill(o.shin, [[loft(P.shins), P.bare ? SKIN : P.cloth], ...P.bare ? [[loft([[-P.shin, .042, .04], [-P.shin + .07, .043, .041]]), SHOE]] : []]);
        fill(o.foot, shoe(P.sole));
        fill(o.sleeve, [[loft(P.sleeve), 0xffffff]]);
        fill(o.upper, [[loft([[-u - .02, r * .88, r * .86], [-u * .5, r * 1.06, r], [0, r, r], [.02, r * .7, r * .7]]), SKIN]]);
        fill(o.fore, [[loft([[-f, r * .6, r * .56], [-f * .6, r * .82, r * .78], [-f * .2, r * .98, r * .92], [.02, r * .88, r * .86]]), SKIN],
          [ball(.004, -f - .045, 0, r * .85, .055, r * .5, 10), SKIN], [ball(r * .7, -f - .035, -o.s * .004, r * .32, .032, r * .32, 8), SKIN]]);
      }
    },
    color(hex) { dye.color.set(hex); },
    // Avança o passo: went = metros andados (negativos de costas), turn = quanto girou. Devolve quantas vezes um pé tocou o chão.
    move(went, turn, dt) {
      const speed = dt ? Math.min(7, Math.abs(went) / dt) : 0, k = 1 - Math.exp(-dt * 9);
      pace += (Math.max(speed, Math.min(1, Math.abs(turn) * .35)) - pace) * k; life += dt;
      const run = Math.max(0, Math.min(1, (pace - 2.4) / 2.2)), walk = Math.min(1, pace / 1.1), was = phase;
      phase += (went + (speed < .2 ? Math.abs(turn) * dt * .3 : 0)) / (.8 + .65 * walk + 1.5 * run) * Math.PI * 2;
      const wide = walk * (.44 + .32 * run); // abertura das pernas
      let reach = 0;
      const legs = sides.map((o) => {
        const a = phase + (o.s < 0 ? Math.PI : 0), swing = Math.max(0, Math.cos(a + .35)), hip = wide * Math.sin(a) + .1 * run + .02, bend = .05 + walk * ((.75 + .75 * run) * swing ** 1.3 + .12 * run);
        reach = Math.max(reach, P.thigh * Math.cos(hip) + P.shin * Math.cos(hip - bend));
        return { a, hip, bend, swing };
      });
      sides.forEach((o, i) => {
        const { a, hip, bend, swing } = legs[i], back = -Math.sin(a) * wide;
        o.leg.rotation.z = hip; o.knee.rotation.z = -bend; o.ankle.rotation.z = -(hip - bend) - walk * (.45 * swing * (1 - swing) * 2 - Math.max(0, -back) * .25);
        o.arm.rotation.set(-o.s * (.09 + .05 * run), 0, back * (.75 + .25 * run) + .02 * Math.sin(life * 1.6)); o.elbow.rotation.z = .16 + .2 * walk + 1.15 * run;
      });
      body.position.y = reach + P.sole + run * .05 * Math.abs(Math.cos(phase));
      body.rotation.y = Math.sin(phase) * .07 * walk; chest.rotation.set(0, -Math.sin(phase) * .16 * walk, -.02 - .16 * run + .006 * Math.sin(life * 1.6));
      head.rotation.set(0, Math.sin(phase) * .09 * walk, .02 + .13 * run);
      const foot = (p) => Math.floor(p / Math.PI - .55); // o pé toca o chão pouco depois da maior abertura
      return walk > .3 ? Math.abs(foot(phase) - foot(was)) : 0;
    },
  };
}
