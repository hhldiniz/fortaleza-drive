// O carro: um hatch com vidros que refletem a cidade em volta, faróis e lanternas.
// Eixos do modelo: x = frente, y = altura, z = direita.
import * as THREE from "./vendor/three.module.min.js";
import { lit } from "./lamps.js";
import { merge } from "./util.js";

const PAINT = 0xe4552d, DARK = 0x16181b, TRIM = 0x24272b, SILVER = 0xc3c7cb;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const box = (x, y, z, w, h, d) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const both = (fn) => [fn(1), fn(-1)]; // lado direito e lado esquerdo

// Uma face da cabine: quatro cantos (base a-b, topo d-c) e janelas em frações dela.
function face(corners, windows) {
  const [a, b, c, d] = corners, frame = new THREE.Shape([[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => new THREE.Vector2(u, v)));
  const map = (g) => {
    g = g.toNonIndexed(); g.deleteAttribute("uv"); g.deleteAttribute("normal");
    const p = g.attributes.position, lo = V(), hi = V();
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i), v = p.getY(i);
      lo.lerpVectors(a, b, u).lerp(hi.lerpVectors(d, c, u), v); p.setXYZ(i, lo.x, lo.y, lo.z);
    }
    g.computeVertexNormals(); return g;
  };
  const round = (To, q) => { // cantos arredondados
    const n = q.length, r = .14, P = q.map(([u, v]) => new THREE.Vector2(u, v)), out = new To();
    P.forEach((p, i) => {
      const s = p.clone().lerp(P[(i + n - 1) % n], r), e = p.clone().lerp(P[(i + 1) % n], r);
      if (i) out.lineTo(s.x, s.y); else out.moveTo(s.x, s.y);
      out.quadraticCurveTo(p.x, p.y, e.x, e.y);
    });
    out.closePath(); return out;
  };
  frame.holes = windows.map((w) => round(THREE.Path, w));
  return { frame: map(new THREE.ShapeGeometry(frame, 4)), glass: windows.map((w) => map(new THREE.ShapeGeometry(round(THREE.Shape, w), 4))) };
}

function bodyShape() { // perfil lateral, com as caixas de roda abertas
  const s = new THREE.Shape(), R = .43;
  s.moveTo(-1.82, .3); s.lineTo(-1.2 - R, .3); s.absarc(-1.2, .3, R, Math.PI, 0, true);
  s.lineTo(1.22 - R, .3); s.absarc(1.22, .3, R, Math.PI, 0, true); s.lineTo(1.8, .3);
  for (const [x, y] of [[1.86, .4], [1.86, .6], [1.8, .74], [1.7, .81], [1.35, .88], [.98, .93], [-1.76, .95], [-1.86, .84], [-1.89, .56], [-1.87, .38]]) s.lineTo(x, y);
  s.closePath(); return s;
}

function plateTexture() { // placa no padrão Mercosul, com número inventado
  const c = document.createElement("canvas"); c.width = 256; c.height = 82;
  const g = c.getContext("2d");
  g.fillStyle = "#f3f3ef"; g.fillRect(0, 0, 256, 82); g.fillStyle = "#123c92"; g.fillRect(0, 0, 256, 20);
  g.textAlign = "center"; g.fillStyle = "#fff"; g.font = "800 15px Overpass, sans-serif"; g.fillText("BRASIL", 128, 16);
  g.fillStyle = "#15171a"; g.font = "800 58px Overpass, sans-serif"; g.fillText("FOR0A00", 128, 73, 240);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function glowTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [t, a] of [[0, 1], [.12, .75], [.35, .22], [1, 0]]) r.addColorStop(t, `rgba(255,255,255,${a})`);
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function glassMaterial(env, sun, shine) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true,
    uniforms: { env: { value: env }, sun: { value: sun }, shine },
    vertexShader: `varying vec3 vN, vW;
      void main() { vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vec3 bow = abs(normal.z) < .5 ? vec3(0., 0., position.z * .5) : vec3(position.x * .12, 0., 0.); // vidro levemente curvo
        vN = mat3(modelMatrix) * (normal + bow); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform samplerCube env; uniform vec3 sun; uniform float shine; varying vec3 vN, vW;
      void main() {
        vec3 I = normalize(vW - cameraPosition), N = faceforward(normalize(vN), I, normalize(vN)), R = reflect(I, N);
        if (R.y > 0.) R.y *= .16; // o vidro é inclinado e só veria céu; assim aparecem os prédios
        float f = .42 + .58 * pow(1. - max(0., dot(-I, N)), 4.); // de raspão o vidro vira espelho
        float a = mix(.62, 1., f);
        vec3 c = mix(vec3(.006, .010, .013), textureCube(env, R).rgb, f / a) + pow(max(0., dot(R, sun)), 900.) * 3. * shine;
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
      }`,
  });
}

function wheelGeometry() {
  const tyre = new THREE.LatheGeometry([[.19, -.1], [.285, -.1], [.31, -.07], [.31, .07], [.285, .1], [.19, .1]].map(([x, y]) => new THREE.Vector2(x, y)), 24).rotateX(Math.PI / 2);
  const parts = [[tyre, DARK], [new THREE.CylinderGeometry(.2, .2, .13, 20).rotateX(Math.PI / 2), 0x2b2e32], [new THREE.CylinderGeometry(.045, .045, .19, 10).rotateX(Math.PI / 2), SILVER]];
  for (const s of [-1, 1]) parts.push([new THREE.TorusGeometry(.2, .014, 6, 24).translate(0, 0, s * .092), SILVER]);
  for (let i = 0; i < 5; i++) for (const o of [-.028, .028]) parts.push([new THREE.BoxGeometry(.17, .022, .17).translate(.11, o, 0).rotateZ(i / 5 * Math.PI * 2), SILVER]);
  return merge(parts);
}

export function buildCar(renderer, sky, coarse) {
  // O que os vidros refletem: a cidade vista do carro, refeita uma face do cubo por vez.
  const cube = new THREE.WebGLCubeRenderTarget(coarse ? 96 : 192, { type: THREE.HalfFloatType, stencilBuffer: true });
  const eyes = new THREE.CubeCamera(.5, coarse ? 260 : 600, cube);
  eyes.coordinateSystem = renderer.coordinateSystem; eyes.updateCoordinateSystem();

  const paint = [], trim = [], glass = [], lamps = [], tails = [], back = [];
  const add = (list, geo, color) => list.push([geo, color]);

  add(paint, new THREE.ExtrudeGeometry(bodyShape(), { depth: 1.54, bevelEnabled: true, bevelSize: .06, bevelThickness: .08, bevelSegments: 3, curveSegments: 14 }).translate(0, 0, -.77), PAINT);
  add(trim, box(0, .5, 0, 3.44, .5, 1.22), DARK); // assoalho e fundo das caixas de roda

  // Cabine: colunas na cor do carro e vidros vazados entre elas.
  const y0 = 1, y1 = 1.46, F0 = .98, F1 = .28, B0 = -1.8, B1 = -1.42, W0 = .76, W1 = .6;
  const cabin = [
    face([V(F0, y0, -W0), V(F0, y0, W0), V(F1, y1, W1), V(F1, y1, -W1)], [[[.05, .06], [.95, .06], [.945, .95], [.055, .95]]]),
    face([V(B0, y0, W0), V(B0, y0, -W0), V(B1, y1, -W1), V(B1, y1, W1)], [[[.08, .2], [.92, .2], [.9, .9], [.1, .9]]]),
    ...both((s) => face([V(F0, y0, s * W0), V(B0, y0, s * W0), V(B1, y1, s * W1), V(F1, y1, s * W1)],
      [[[.06, .08], [.4, .08], [.275, .9], [.045, .9]], [[.435, .08], [.725, .08], [.74, .9], [.325, .9]], [[.76, .1], [.885, .1], [.875, .84], [.79, .88]]])),
  ];
  for (const { frame, glass: g } of cabin) { add(paint, frame, PAINT); for (const q of g) add(glass, q, 0xffffff); }
  const roof = new THREE.Shape([[F1, -W1], [F1, W1], [B1, W1], [B1, -W1]].map(([x, z]) => new THREE.Vector2(x, z)));
  add(paint, new THREE.ExtrudeGeometry(roof, { depth: .004, bevelEnabled: true, bevelSize: .008, bevelThickness: .016, bevelSegments: 3 }).rotateX(Math.PI / 2).translate(0, y1 + .014, 0), PAINT);

  // Dentro: painel, volante e bancos.
  add(trim, box(-.41, 1.013, 0, 2.7, .008, 1.46), 0x101214);
  add(trim, box(.68, 1.05, 0, .3, .08, 1.3), 0x1d2024);
  add(trim, new THREE.TorusGeometry(.17, .016, 6, 18).rotateY(Math.PI / 2).rotateZ(-.45).translate(.42, 1.08, -.34), 0x0c0d0f);
  for (const [x, h] of [[-.2, .2], [-1.05, .14]]) for (const s of [-.34, .34]) {
    add(trim, box(x, 1.01 + h / 2, s, .12, h, .46), 0x34383e); add(trim, box(x - .02, 1.07 + h, s, .08, .12, .24), 0x34383e);
  }

  // Frente: grade, para-choque, limpadores e vincos do capô.
  add(trim, box(1.9, .63, 0, .06, .1, .8), DARK); add(paint, box(1.925, .63, 0, .02, .018, .8), SILVER);
  add(trim, box(1.91, .43, 0, .05, .13, 1.0), DARK); add(trim, box(1.85, .29, 0, .16, .07, 1.5), TRIM);
  add(paint, new THREE.CylinderGeometry(.04, .04, .02, 14).rotateZ(Math.PI / 2).translate(1.94, .63, 0), SILVER);
  for (const s of [-.35, .22]) add(trim, new THREE.BoxGeometry(.014, .014, .55).rotateX(.05).translate(.955, 1.035, s), DARK);
  for (const s of both((k) => k * .6)) add(trim, new THREE.BoxGeometry(.66, .006, .01).rotateZ(-.135).translate(1.33, .952, s), 0x7a2f1a);
  // Traseira: tampa, para-choque, limpador, escapamento e antena.
  add(trim, box(-1.9, .31, 0, .12, .09, 1.45), TRIM); add(trim, box(-1.952, .505, 0, .008, .01, 1.36), 0x7a2f1a);
  for (const s of both((k) => k * .52)) add(trim, box(-1.942, .72, s, .008, .42, .01), 0x7a2f1a);
  add(trim, box(-1.945, .765, 0, .02, .035, .3), DARK);
  add(trim, new THREE.BoxGeometry(.012, .012, .42).rotateX(.12).translate(-1.75, 1.12, .1), DARK);
  add(trim, new THREE.CylinderGeometry(.03, .03, .16, 10).rotateZ(Math.PI / 2).translate(-1.93, .27, .45), 0x8b8f93);
  add(trim, new THREE.CylinderGeometry(.005, .008, .34, 5).translate(0, .17, 0).rotateZ(.75).translate(-1.25, y1 + .05, 0), DARK);
  // Laterais: portas, maçanetas, frisos, soleira e retrovisores.
  for (const s of [1, -1]) {
    for (const [x, a, b] of [[.74, .34, .93], [-.2, .34, .93], [-.98, .76, .93]]) add(trim, box(x, (a + b) / 2, s * .85, .012, b - a, .006), 0x7a2f1a);
    for (const x of [-.06, -.84]) add(trim, box(x, .86, s * .858, .15, .025, .03), TRIM);
    add(trim, box(.01, .55, s * .855, 1.44, .055, .02), TRIM); add(trim, box(.01, .27, s * .81, 1.5, .08, .1), TRIM);
    add(trim, box(.74, 1.035, s * .83, .05, .03, .16), DARK);
    add(paint, new THREE.SphereGeometry(.1, 10, 7).scale(.75, .75, 1.05).translate(.76, 1.08, s * .94), PAINT);
    add(glass, new THREE.PlaneGeometry(.17, .11).rotateY(-Math.PI / 2 - s * .18).translate(.68, 1.08, s * .94), 0xffffff);
    // Faróis, com moldura escura, e lanternas.
    const lean = (g) => g.rotateZ(.38).translate(1.878, .695, 0); // acompanha a inclinação da frente
    add(trim, lean(box(-.03, 0, s * .6, .09, .165, .38)), DARK);
    for (const [z, r] of [[.67, .064], [.52, .052]]) {
      add(lamps, lean(new THREE.CylinderGeometry(r, r, .02, 16).rotateZ(Math.PI / 2).translate(.016, 0, s * z)), 0xffffff);
      add(paint, lean(new THREE.TorusGeometry(r + .008, .009, 6, 18).rotateY(Math.PI / 2).translate(.018, 0, s * z)), SILVER);
    }
    add(trim, lean(box(-.045, 0, s * .8, .09, .1, .035)), 0xe08a1e); // seta
    add(tails, box(-1.9, .83, s * .69, .12, .17, .23), 0xffffff);
    add(back, box(-1.9, .705, s * .69, .115, .07, .23), 0xffffff);
  }
  add(tails, box(-1.455, 1.445, 0, .03, .022, .3), 0xffffff);

  const root = new THREE.Group(), shell = new THREE.Group(), bright = (c) => new THREE.MeshBasicMaterial({ color: c });
  const put = (parts, mat, cast) => { const m = new THREE.Mesh(merge(parts), mat); m.castShadow = !!cast; shell.add(m); return m; };
  const dull = lit(new THREE.MeshLambertMaterial({ vertexColors: true }), { own: "inside" });
  put(paint, lit(new THREE.MeshPhongMaterial({ vertexColors: true, side: THREE.DoubleSide, envMap: cube.texture, combine: THREE.MixOperation, reflectivity: .045, shininess: 70, specular: 0x444444 }), { own: "inside" }), true);
  put(trim, dull, true); put(glass, glassMaterial(cube.texture, sky.toward, sky.shine));
  put(lamps, bright(0xfffaf0));
  const tail = put(tails, bright(0)).material, reverse = put(back, bright(0)).material;
  const plate = new THREE.MeshLambertMaterial({ map: plateTexture(), emissive: 0xffffff }); plate.emissiveMap = plate.map;
  for (const [x, y, r] of [[1.945, .43, 1], [-1.96, .62, -1]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(.42, .135).rotateY(r * Math.PI / 2), plate); m.position.set(x, y, 0); shell.add(m);
  }

  const halo = glowTexture(), glow = (x, y, z, size, color) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, color, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, fog: false }));
    s.position.set(x, y, z); s.scale.setScalar(size); shell.add(s); return s;
  };
  const heads = both((s) => glow(1.93, .7, s * .6, 1, 0xfff0cf)), stops = both((s) => glow(-2, .83, s * .69, .8, 0xff2a18));

  // Facho: sai de mais alto que o farol, senão a luz rasante mal aparece no asfalto.
  const beam = new THREE.SpotLight(0xfff0d0, 0, 45, .4, .9, 1);
  beam.position.set(1, 3, 0); beam.target.position.set(11.5, 0, 0); root.add(beam, beam.target);

  const wg = wheelGeometry(), wheels = [[1.22, .74], [1.22, -.74], [-1.2, .74], [-1.2, -.74]].map(([x, z]) => {
    const pivot = new THREE.Group(), w = new THREE.Mesh(wg, dull);
    pivot.position.set(x, .31, z); w.castShadow = true; pivot.add(w); root.add(pivot);
    return { pivot, w, front: x > 0 };
  });
  root.add(shell);

  let side = 0, dim = 0;
  const to = V(), ahead = V();
  return {
    root, shell, wheels, cube, beam,
    lights(camera, dt, { brake, reversing, dark }) {
      dim += (dark - dim) * (1 - Math.exp(-dt * 5));
      beam.intensity = 55 + 20 * dim; plate.emissiveIntensity = .35 * dim;
      tail.color.setHex(brake ? 0xff3322 : 0x8f0f12); reverse.color.setHex(reversing ? 0xffffff : 0x9a9c9c);
      root.updateMatrixWorld();
      ahead.setFromMatrixColumn(root.matrixWorld, 0); to.copy(camera.position).sub(root.position).normalize();
      const front = to.dot(ahead);
      for (const s of heads) s.material.opacity = Math.max(0, front) * (.65 + .35 * dim);
      for (const s of stops) s.material.opacity = Math.max(0, -front) * (brake ? .7 : .22 * dim);
    },
    reflect(scene, all) { // uma face por chamada; todas depois de um salto no mapa
      eyes.position.copy(root.position); eyes.position.y += 1.3; eyes.updateMatrixWorld();
      const auto = renderer.shadowMap.autoUpdate, seen = shell.visible;
      renderer.shadowMap.autoUpdate = shell.visible = false; for (const w of wheels) w.pivot.visible = false;
      for (let i = all ? 6 : 1; i--; side = (side + 1) % 6) { renderer.setRenderTarget(cube, side); renderer.render(scene, eyes.children[side]); }
      renderer.setRenderTarget(null); renderer.shadowMap.autoUpdate = auto; shell.visible = seen; for (const w of wheels) w.pivot.visible = true;
      return eyes.position;
    },
  };
}
