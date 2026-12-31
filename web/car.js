// O carro: monta o modelo e a cor escolhidos (web/models.js), com vidros que refletem a cidade em volta, faróis e lanternas.
// Eixos do modelo: x = frente, y = altura, z = direita.
import * as THREE from "./vendor/three.module.min.js";
import { lit } from "./lamps.js";
import { MODELS } from "./models.js";
import { merge } from "./util.js";

const DARK = 0x16181b, SILVER = 0xc3c7cb;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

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

function wheelGeometry({ r, tyre: wide, hub }) { // hub: roda de aço com calota, em vez de raios
  const tyre = new THREE.LatheGeometry([[.19, -.1], [.285, -.1], [.31, -.07], [.31, .07], [.285, .1], [.19, .1]].map(([x, y]) => new THREE.Vector2(x, y)), 24).rotateX(Math.PI / 2);
  const parts = [[tyre, DARK], [new THREE.CylinderGeometry(.2, .2, .13, 20).rotateX(Math.PI / 2), hub ? 0xd9d6cb : 0x2b2e32]];
  for (const s of [-1, 1]) parts.push([new THREE.TorusGeometry(.2, .014, 6, 24).translate(0, 0, s * .092), SILVER]);
  if (hub) {
    parts.push([new THREE.SphereGeometry(.11, 18, 10).scale(1, 1, .95), SILVER]);
    for (let i = 0; i < 10; i++) parts.push([new THREE.CylinderGeometry(.015, .015, .136, 8).rotateX(Math.PI / 2).translate(.155, 0, 0).rotateZ(i / 5 * Math.PI), DARK]);
  } else {
    parts.push([new THREE.CylinderGeometry(.045, .045, .19, 10).rotateX(Math.PI / 2), SILVER]);
    for (let i = 0; i < 5; i++) for (const o of [-.028, .028]) parts.push([new THREE.BoxGeometry(.17, .022, .17).translate(.11, o, 0).rotateZ(i / 5 * Math.PI * 2), SILVER]);
  }
  return merge(parts).scale(r / .31, r / .31, wide);
}

export function buildCar(renderer, sky, coarse) {
  // O que os vidros refletem: a cidade vista do carro, refeita uma face do cubo por vez.
  const cube = new THREE.WebGLCubeRenderTarget(coarse ? 96 : 192, { type: THREE.HalfFloatType, stencilBuffer: true });
  const eyes = new THREE.CubeCamera(.5, coarse ? 260 : 600, cube);
  eyes.coordinateSystem = renderer.coordinateSystem; eyes.updateCoordinateSystem();

  const root = new THREE.Group(), shell = new THREE.Group(), bright = (c) => new THREE.MeshBasicMaterial({ color: c });
  const gloss = (reflectivity) => lit(new THREE.MeshPhongMaterial({ side: THREE.DoubleSide, envMap: cube.texture, combine: THREE.MixOperation, reflectivity, shininess: 70, specular: 0x444444 }), { own: "inside" });
  const mats = {
    paint: gloss(.045), chrome: gloss(.2), seam: lit(new THREE.MeshLambertMaterial(), { own: "inside" }),
    trim: lit(new THREE.MeshLambertMaterial({ vertexColors: true }), { own: "inside" }),
    glass: glassMaterial(cube.texture, sky.toward, sky.shine), lamps: bright(0xfffaf0), tails: bright(0), back: bright(0),
  };
  mats.chrome.color.setHex(SILVER);
  const parts = {};
  for (const [name, mat] of Object.entries(mats)) {
    const m = parts[name] = new THREE.Mesh(new THREE.BufferGeometry(), mat); m.castShadow = name === "paint" || name === "trim"; shell.add(m);
  }
  const plate = new THREE.MeshLambertMaterial({ map: plateTexture(), emissive: 0xffffff }); plate.emissiveMap = plate.map;
  const plates = [1, -1].map((r) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(.42, .135).rotateY(r * Math.PI / 2), plate); shell.add(m); return m; });

  const halo = glowTexture(), glow = (size, color) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, color, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, fog: false }));
    s.scale.setScalar(size); shell.add(s); return s;
  };
  const heads = [glow(1, 0xfff0cf), glow(1, 0xfff0cf)], stops = [glow(.8, 0xff2a18), glow(.8, 0xff2a18)];

  // Facho: sai de mais alto que o farol, senão a luz rasante mal aparece no asfalto.
  const beam = new THREE.SpotLight(0xfff0d0, 0, 45, .4, .9, 1);
  beam.position.set(1, 3, 0); beam.target.position.set(11.5, 0, 0); root.add(beam, beam.target);

  const wheels = [true, true, false, false].map((front) => { // na ordem: dianteiras e traseiras, direita e esquerda
    const pivot = new THREE.Group(), w = new THREE.Mesh(new THREE.BufferGeometry(), mats.trim);
    w.castShadow = true; pivot.add(w); root.add(pivot);
    return { pivot, w, front };
  });
  root.add(shell);

  let side = 0, dim = 0;
  const to = V(), ahead = V();
  return {
    root, shell, wheels, cube, beam, size: null, id: null,
    dress(id) { // troca o modelo; as medidas dele ficam em size
      const lists = Object.fromEntries(Object.keys(mats).map((name) => [name, []]));
      const size = MODELS[id][1]({ add: (list, geo, color = 0xffffff) => lists[list].push([geo, color]) });
      for (const name in parts) { parts[name].geometry.dispose(); parts[name].geometry = merge(lists[name]); }
      plates.forEach((m, i) => m.position.set(...size.plates[i], 0));
      for (const [pair, [x, y, z]] of [[heads, size.head], [stops, size.stop]]) pair.forEach((s, i) => s.position.set(x, y, i ? -z : z));
      const wheel = wheelGeometry(size);
      wheels.forEach(({ pivot, w }, i) => { w.geometry.dispose(); w.geometry = wheel; pivot.position.set(size.axles[i >> 1], size.r, i % 2 ? -size.track : size.track); });
      this.id = id; this.size = { ...size, base: size.axles[0] - size.axles[1] };
    },
    color(hex) { mats.paint.color.set(hex); mats.seam.color.copy(mats.paint.color).multiplyScalar(.27); },
    lights(camera, dt, { brake, reversing, dark }) {
      dim += (dark - dim) * (1 - Math.exp(-dt * 5));
      beam.intensity = 55 + 20 * dim; plate.emissiveIntensity = .35 * dim;
      mats.tails.color.setHex(brake ? 0xff3322 : 0x8f0f12); mats.back.color.setHex(reversing ? 0xffffff : 0x9a9c9c);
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
