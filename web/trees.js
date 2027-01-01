// Modelos das plantas, em três níveis de detalhe: de perto, a meia distância e ao longe.
import * as THREE from "./vendor/three.module.min.js";
import { merge } from "./util.js";

const trunk = (r0, r1, h, n = 5) => new THREE.CylinderGeometry(r1, r0, h, n, 1, true).translate(0, h / 2, 0);

function crown(r, detail, x, y, z, flat = .8, rough = .16) { // copa: esfera amassada, com a luz de uma superfície lisa
  const g = new THREE.IcosahedronGeometry(r, detail), p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const a = p.getX(i) / r, b = p.getY(i) / r, c = p.getZ(i) / r, k = 1 + rough * Math.sin(a * 5.1 + x * 3) * Math.cos(c * 4.3 + y) + rough * .6 * Math.sin(b * 7 + z * 5);
    p.setXYZ(i, a * r * k, b * r * k * flat, c * r * k); n.setXYZ(i, a * .8, b * .8 + .25, c * .8);
  }
  return g.translate(x, y, z);
}

function fronds(count, curve, width, droop) { // folhas de palmeira: fitas curvas que saem do topo
  return Array.from({ length: count }, (_, i) => {
    const rise = i % 2 ? .75 : .2, v = [];
    for (let k = 0; k + 1 < curve.length; k++) {
      const a = curve[k], b = curve[k + 1], wa = width[k], wb = width[k + 1], ya = a[1] + (k && rise), yb = b[1] + rise;
      // Cada folha é uma calha: duas abas que caem a partir da nervura.
      for (const s of [1, -1]) v.push(...[[a[0], ya, 0], [b[0], yb, 0], [b[0], yb - wb * droop, s * wb], [a[0], ya, 0], [b[0], yb - wb * droop, s * wb], [a[0], ya - wa * droop, s * wa]].flat());
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    g.computeVertexNormals(); g.rotateY(i / count * Math.PI * 2);
    return [g, i % 2 ? 0x6f9a3f : 0x5b8736];
  });
}

export function treeGeometries() { // [folhosa, palmeira, arbusto, mangue], cada uma com seus níveis
  const BARK = 0x73604b, top = [[0, 7], [1.3, 7], [2.7, 6.5], [3.5, 5.3]];
  const roots = (n) => Array.from({ length: n }, (_, i) => [new THREE.CylinderGeometry(.05, .04, 1.9, 3, 1, true).rotateZ(.62).translate(.56, .75, 0).rotateY(i / n * Math.PI * 2 + .3), 0x7a6650]);
  const levels = [
    [
      [[trunk(.22, .13, 3.2), BARK], [crown(2.2, 1, 0, 4.3, 0), 0x4f8240], [crown(1.5, 1, 1.2, 5.1, .5), 0x5c9048], [crown(1.35, 1, -1, 4.9, -.9), 0x578a44]],
      [[trunk(.2, .14, 3.2, 3), BARK], [crown(2.3, 1, 0, 4.5, 0, .82, .22), 0x528542]],
      [[crown(2.7, 0, 0, 4, 0, 1, .1), 0x528542]],
    ], [
      [[trunk(.2, .11, 7), 0x8f7a60], ...fronds(11, top, [.05, .42, .34, .03], .45)],
      [[trunk(.18, .12, 7, 3), 0x8f7a60], ...fronds(6, top, [.1, .55, .45, .05], .3)],
      [[trunk(.18, .12, 7, 3), 0x8f7a60], ...fronds(4, [[0, 7.1], [1.8, 7.2], [3.4, 5.6]], [.3, .8, .1], .2)],
    ], [
      [[crown(.62, 1, 0, .42, 0, .8, .2), 0x5f8c3e], [crown(.42, 0, .5, .32, .2, .8, .2), 0x6f9c49]],
      [[crown(.72, 0, .1, .42, 0, .8, .15), 0x648f42]],
    ], [
      [...roots(6), [trunk(.12, .09, 3).translate(0, .8, 0), 0x7a6650], [crown(1.9, 1, 0, 4, 0, .75, .2), 0x47733c], [crown(1.2, 1, .9, 4.7, .6, .75), 0x52803f]],
      [...roots(3), [trunk(.14, .1, 2.6, 3).translate(0, .8, 0), 0x7a6650], [crown(2.1, 1, 0, 4, 0, .8, .22), 0x4a773d]],
      [[crown(2.6, 0, 0, 3.4, 0, 1, .1), 0x4a773d]],
    ],
  ];
  return levels.map((kind) => kind.map(merge));
}
