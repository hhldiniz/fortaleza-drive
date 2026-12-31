// Fachadas: uma textura em camadas, desenhada em canvas, com 4 vãos x 4 andares
// por camada. O canal alfa diz quanto da cor da parede entra em cada ponto.
import * as THREE from "./vendor/three.module.min.js";
import { lit } from "./lamps.js";

// Mesma ordem dos estilos em tools/convert.py.
export const STYLES = ["casa", "comercio", "predinho", "varanda", "janela", "vidro", "galpao", "igreja", "sobrado", "colunata"];
export const CANOPY = 10, PAVILION = 11;
export const BLANK = 10; // camada extra: empena
// Só usados em prédios conferidos por foto (estilos 12 a 20); o 21, "liso", é a própria empena.
const PHOTO = ["classico", "grade", "faixa", "brise", "armazem", "pedra", "ferro", "deco", "pele"];
export const RIBBON = ["faixa", "brise", "pele"].map((n) => BLANK + 1 + PHOTO.indexOf(n)); // desenho contínuo: serve em trecho curto de parede curva
export const toLayer = (style) => style < CANOPY ? style : style < PAVILION + 1 || style > PAVILION + PHOTO.length ? BLANK : style - 1;
const UPPER = STYLES.length + 1 + PHOTO.length, S = 512, U = S / 4;

const GLASS = ["#23323b", "#2b3d47", "#1c2930", "#344a55"];

function painter() {
  const make = () => { const c = document.createElement("canvas"); c.width = c.height = S; return c.getContext("2d", { willReadFrequently: true }); };
  const rgb = make(), msk = make();
  let ox = 0, oy = 0;
  const api = {
    at(i, j) { ox = i * U; oy = (3 - j) * U; }, // vão i, andar j contado de baixo
    // Coordenadas em fração do vão, y para baixo. wall = 1 usa a cor da parede.
    r(x, y, w, h, col, wall = 0) {
      rgb.fillStyle = col; rgb.fillRect(ox + x * U, oy + y * U, w * U, h * U);
      msk.fillStyle = wall ? "#fff" : "#000"; msk.fillRect(ox + x * U, oy + y * U, w * U, h * U);
    },
    arch(x, y, w, h, col, wall = 0) { // vão com arco pleno no topo
      for (const [g, c] of [[rgb, col], [msk, wall ? "#fff" : "#000"]]) {
        g.fillStyle = c; g.beginPath();
        g.moveTo(ox + x * U, oy + (y + h) * U); g.lineTo(ox + x * U, oy + (y + w / 2) * U);
        g.arc(ox + (x + w / 2) * U, oy + (y + w / 2) * U, w / 2 * U, Math.PI, 0);
        g.lineTo(ox + (x + w) * U, oy + (y + h) * U); g.fill();
      }
    },
    fill(col = "#fff") { rgb.fillStyle = col; rgb.fillRect(0, 0, S, S); msk.fillStyle = "#fff"; msk.fillRect(0, 0, S, S); },
    data() {
      const a = rgb.getImageData(0, 0, S, S).data, b = msk.getImageData(0, 0, S, S).data, out = new Uint8Array(S * S * 4);
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { // a linha 0 da textura é a de baixo
        const i = (y * S + x) * 4, o = ((S - 1 - y) * S + x) * 4;
        out[o] = a[i]; out[o + 1] = a[i + 1]; out[o + 2] = a[i + 2]; out[o + 3] = b[i];
      }
      return out;
    },
  };
  return api;
}

const each = (fn) => { for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) fn(i, j, (i * 7 + j * 5) % 4); };

function window2(p, x, y, w, h, k, frame = "#e9e7e0") { // janela de correr, duas folhas
  p.r(x - .03, y - .03, w + .06, h + .06, frame);
  p.r(x, y, w / 2 - .01, h, GLASS[k]); p.r(x + w / 2 + .01, y, w / 2 - .01, h, GLASS[(k + 1) % 4]);
  p.r(x, y, w, h * .18, "#141c21");
  p.r(x - .05, y + h + .03, w + .1, .035, "#d6d3ca");
}
function shutter(p, x, y, w, h, col, dark) {
  p.r(x, y, w, h, col);
  for (let k = 0; k < h / .05; k++) p.r(x, y + k * .05, w, .012, dark);
  p.r(x, y + h - .03, w, .03, "#3a3a3a");
}
function grille(p, x, y, w, h, col) {
  for (let k = 0; k <= Math.round(w / .055); k++) p.r(x + Math.min(w - .012, k * .055), y, .012, h, col);
  p.r(x, y, w, .015, col); p.r(x, y + h * .5, w, .015, col); p.r(x, y + h - .015, w, .015, col);
}

const DRAW = {
  casa: {
    up(p) {
      p.fill();
      each((i, j, k) => {
        p.at(i, j); p.r(0, .97, 1, .03, "#d9d9d9", 1);
        if (k !== 3) { window2(p, .24, .3, .52, .36, k, "#f2efe6"); if (k === 1) grille(p, .24, .3, .52, .36, "#e8e6df"); }
      });
    },
    down(p) {
      p.fill();
      const gate = [["#7b8288", "#5d6368"], ["#6b4a33", "#4d3423"], ["#e6e4de", "#bdbab2"], ["#33413b", "#222c28"]];
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        p.at(i, j); p.r(0, .86, 1, .14, "#b9b4aa", 1); p.r(0, 0, 1, .03, "#e2e2e2", 1);
        const b = (i + j) % 4;
        if (b === 0) { // portão de garagem
          p.r(.05, .18, .9, .82, gate[j][0]);
          for (let n = 0; n < 11; n++) p.r(.05 + n * .083, .18, .014, .82, gate[j][1]);
          p.r(.05, .56, .9, .025, gate[j][1]);
        } else if (b === 1) { window2(p, .2, .3, .6, .36, j, "#f2efe6"); grille(p, .2, .3, .6, .36, "#f0eee6"); }
        else if (b === 2) { p.r(.3, .2, .4, .8, gate[(j + 1) % 4][1]); p.r(.33, .23, .34, .77, gate[(j + 1) % 4][0]); p.r(.37, .3, .11, .5, gate[(j + 1) % 4][1]); p.r(.52, .3, .11, .5, gate[(j + 1) % 4][1]); }
        else { p.r(0, .42, 1, .02, "#dedede", 1); p.r(.62, .5, .16, .12, "#d8d6d0"); }
      }
    },
  },
  comercio: {
    up(p) {
      p.fill();
      each((i, j, k) => {
        p.at(i, j); p.r(0, 0, 1, .06, "#cfcfcf", 1); p.r(0, .94, 1, .06, "#dcdcdc", 1);
        window2(p, .12, .28, .76, .4, k, "#c9c7c0");
        if (k === 2) { p.r(.36, .74, .28, .15, "#d9d8d4"); p.r(.39, .765, .16, .1, "#8f9296"); }
      });
    },
    down(p) {
      p.fill();
      const metal = [["#b9bdc0", "#8d9296"], ["#3f6f9b", "#2d5274"], ["#c3c1b8", "#97948a"], ["#8c3b32", "#672a23"]];
      const awn = ["#b8432f", "#2f6d55", "#28558c", "#d09a2c"];
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        p.at(i, j); p.r(0, 0, 1, .2, "#c4c4c4", 1); p.r(0, .19, 1, .02, "#8c8c8c", 1); // testeira onde vai o letreiro
        const b = (i + j * 3) % 4;
        if (b === 0) shutter(p, .06, .24, .88, .76, ...metal[j]);
        else if (b === 1) { // vitrine
          p.r(.04, .24, .92, .76, "#e4e2db"); p.r(.07, .27, .52, .64, "#2c4048"); p.r(.63, .27, .3, .73, "#24353c");
          p.r(.12, .55, .14, .36, "#a8624e"); p.r(.31, .48, .1, .43, "#c9b278"); p.r(.45, .6, .1, .31, "#6b8c97"); p.r(.9, .6, .015, .14, "#d9d9d9");
        } else if (b === 2) { // porta aberta com toldo
          p.r(.08, .28, .84, .72, "#1b2023"); p.r(.14, .55, .2, .45, "#5c4b3a"); p.r(.42, .5, .18, .5, "#8a6a45"); p.r(.68, .58, .18, .42, "#55606a");
          for (let n = 0; n < 8; n++) p.r(.02 + n * .12, .22, .12, .13, n % 2 ? "#f3f0e8" : awn[j]);
        } else { shutter(p, .06, .24, .42, .76, ...metal[(j + 2) % 4]); shutter(p, .52, .24, .42, .76, ...metal[(j + 2) % 4]); }
      }
    },
  },
  predinho: {
    up(p) {
      p.fill();
      each((i, j, k) => {
        p.at(i, j); p.r(0, .95, 1, .05, "#d2d2d2", 1);
        if (i % 2) { window2(p, .16, .28, .68, .4, k); if (k > 1) { p.r(.55, .76, .26, .14, "#dcdad5"); p.r(.58, .78, .14, .1, "#93979a"); } }
        else { window2(p, .1, .28, .5, .4, k); p.r(.74, .3, .14, .18, "#e9e7e0"); p.r(.755, .315, .11, .15, GLASS[k]); }
      });
    },
    down(p) { // pilotis: garagem aberta com pilares
      p.fill();
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        p.at(i, j);
        if ((i + j) % 4 === 3) { p.r(.2, .22, .6, .78, "#d9d7d0"); p.r(.25, .27, .24, .73, "#2b3b43"); p.r(.51, .27, .24, .73, "#2b3b43"); p.r(.1, .14, .8, .05, "#bdbdbd", 1); }
        else { p.r(.12, .16, .88, .84, "#2a2c2e"); p.r(.2, .62, .6, .22, "#454a50"); p.r(.28, .52, .4, .12, "#3a4046"); grille(p, .12, .4, .88, .6, j % 2 ? "#e4e2dc" : "#6d7277"); }
      }
    },
  },
  varanda: {
    up(p) {
      p.fill();
      each((i, j, k) => {
        p.at(i, j);
        if (i === 3) { p.r(0, .95, 1, .05, "#dadada", 1); window2(p, .25, .3, .5, .36, k); return; }
        p.r(0, 0, 1, .62, "#2b3338"); // vão recuado da varanda
        p.r(.1, .1, .8, .52, "#3c4c55"); p.r(.36, .1, .02, .52, "#cfd3d3"); p.r(.62, .1, .02, .52, "#cfd3d3");
        if (k === 1) p.r(.1, .1, .27, .52, "#b9ad97"); if (k === 2) p.r(.64, .1, .26, .52, "#8d9ba1");
        p.r(0, 0, 1, .07, "#171c1f");
        if (i !== 1) p.r(i ? .95 : 0, 0, .05, .62, "#ececec", 1);
        p.r(0, .62, 1, .26, "#ffffff", 1); p.r(0, .62, 1, .03, "#d5d5d5", 1); // guarda-corpo e laje
        p.r(0, .88, 1, .12, "#e6e6e6", 1); p.r(0, .985, 1, .015, "#9a9a9a", 1);
      });
    },
    down: null,
  },
  janela: {
    up(p) { // faixas horizontais de janela, como nas torres da orla
      p.fill();
      each((i, j, k) => {
        p.at(i, j); p.r(0, .3, 1, .42, "#2a363d"); p.r(0, .3, 1, .05, "#12181b"); p.r(0, .72, 1, .03, "#bdbdbd", 1);
        p.r(.32, .3, .02, .42, "#aab0b2"); p.r(.66, .3, .02, .42, "#aab0b2"); p.r(.97, .28, .06, .46, "#f0f0f0", 1);
        p.r(.34, .35, .32, .37, GLASS[k]); if (k === 3) p.r(.02, .35, .3, .37, "#a59b87");
      });
    },
    down: null,
  },
  vidro: {
    up(p) {
      p.fill();
      const g = ["#3d6170", "#466d7c", "#375866", "#507a89"];
      each((i, j, k) => {
        p.at(i, j);
        for (let n = 0; n < 2; n++) { p.r(n * .5, 0, .5, .74, g[(k + n) % 4]); p.r(n * .5, .74, .5, .26, "#2c4854"); p.r(n * .5, 0, .5, .12, "#6b93a0"); }
        p.r(0, 0, .018, 1, "#a9b8bd"); p.r(.5, 0, .018, 1, "#a9b8bd"); p.r(0, .73, 1, .018, "#a9b8bd"); p.r(0, .985, 1, .015, "#a9b8bd");
      });
    },
    down: null,
  },
  galpao: {
    up(p) {
      p.fill();
      each((i, j) => { p.at(i, j); for (let n = 0; n < 10; n++) p.r(n * .1, 0, .012, 1, "#dcdcdc", 1); p.r(0, .96, 1, .04, "#c2c2c2", 1); if (i % 2) { p.r(.12, .22, .76, .16, "#5b6a71"); p.r(.5, .22, .02, .16, "#d5d5d5"); } });
    },
    down(p) {
      p.fill();
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        p.at(i, j); for (let n = 0; n < 10; n++) p.r(n * .1, 0, .012, 1, "#dedede", 1);
        p.r(0, .84, 1, .16, "#a2a2a2", 1);
        if ((i + j) % 4 === 0) shutter(p, .03, .22, .94, .78, "#aeb3b6", "#82888c");
        else if ((i + j) % 4 === 2) { p.r(.05, .28, .9, .72, "#dcdad4"); p.r(.08, .31, .41, .69, "#2c4149"); p.r(.51, .31, .41, .69, "#314852"); }
      }
    },
  },
  igreja: {
    up(p) { p.fill(); each((i, j, k) => { p.at(i, j); p.arch(.27, .1, .46, .8, "#f5f2ea"); p.arch(.32, .15, .36, .73, "#3b4a63"); p.r(.49, .16, .02, .72, "#e9e5da"); p.r(.32, .5, .36, .02, "#e9e5da"); if (k === 1) p.r(.33, .52, .15, .2, "#7c5a3a"); p.r(0, .97, 1, .03, "#dadada", 1); }); },
    down(p) { p.fill(); for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { p.at(i, j); p.r(0, .88, 1, .12, "#bcb8ae", 1); if (i % 2) { p.arch(.2, .1, .6, .9, "#f5f2ea"); p.arch(.26, .16, .48, .84, "#5a3a24"); p.r(.49, .3, .02, .7, "#3c2617"); } else { p.arch(.3, .16, .4, .6, "#f5f2ea"); p.arch(.34, .2, .32, .53, "#3b4a63"); } } },
  },
  sobrado: { // casario da Praia de Iracema: parede forte, molduras brancas
    up(p) {
      p.fill();
      each((i, j, k) => {
        p.at(i, j); p.r(0, 0, 1, .07, "#f7f3e8"); p.r(0, .07, 1, .02, "#c9c4b6"); p.r(0, .95, 1, .05, "#f7f3e8"); p.r(0, .09, .05, .86, "#e2e2e2", 1);
        p.arch(.22, .16, .56, .74, "#f7f3e8"); p.arch(.28, .22, .44, .66, k % 2 ? "#57724f" : "#4a5f78"); p.r(.49, .24, .02, .64, "#f7f3e8");
        p.r(.18, .72, .64, .03, "#f7f3e8"); for (let n = 0; n < 7; n++) p.r(.2 + n * .09, .75, .035, .17, "#f7f3e8"); p.r(.18, .91, .64, .03, "#f7f3e8");
      });
    },
    down(p) {
      p.fill();
      const door = ["#5b3a26", "#3f5a4a", "#6d2f2a", "#38506a"];
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        p.at(i, j); p.r(0, 0, 1, .05, "#f7f3e8"); p.r(0, .86, 1, .14, "#cfc9bb", 1); p.r(0, .05, .05, .81, "#e2e2e2", 1);
        p.arch(.2, .14, .6, .86, "#f7f3e8"); p.arch(.26, .2, .48, .8, door[j]); p.r(.49, .38, .02, .62, "#23170f"); p.r(.26, .43, .48, .025, "#f7f3e8");
        for (const x of [.3, .54]) { p.r(x, .5, .15, .18, "#00000040"); p.r(x, .74, .15, .18, "#00000040"); }
      }
    },
  },
  colunata: { // Dragão do Mar: pilares brancos e vãos na sombra
    up(p) { p.fill(); each((i, j) => { p.at(i, j); p.r(.3, .12, .7, .74, "#4c5358"); p.r(.3, .12, .7, .1, "#2f3438"); p.r(.3, .66, .7, .025, "#ffffff"); for (let n = 0; n < 6; n++) p.r(.32 + n * .115, .68, .02, .18, "#ffffff"); p.r(0, .86, 1, .02, "#cfcfcf", 1); }); },
    down(p) { p.fill(); for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { p.at(i, j); p.r(.3, .1, .7, .9, "#3e4448"); p.r(.3, .1, .7, .1, "#26292c"); p.r(0, .74, .3, .26, "#77746f"); } },
  },
  classico: { // palacetes: pilastras, cornijas e janelas altas com moldura
    up(p) {
      p.fill();
      each((i, j) => {
        p.at(i, j); p.r(0, .93, 1, .07, "#f4f0e5"); p.r(0, .915, 1, .015, "#b9b3a4"); p.r(0, 0, 1, .035, "#f4f0e5");
        p.r(-.0, .035, .07, .88, "#f4f0e5"); p.r(.07, .035, .012, .88, "#c9c3b4");
        p.r(.27, .15, .52, .05, "#f7f3e8"); p.r(.3, .2, .46, .64, "#f7f3e8"); p.r(.35, .25, .36, .56, "#44545c");
        p.r(.35, .25, .17, .56, "#dfe3df"); for (let n = 0; n < 9; n++) p.r(.37, .28 + n * .058, .13, .012, "#aab0ab");
        p.r(.52, .25, .02, .56, "#f7f3e8"); p.r(.54, .5, .17, .02, "#f7f3e8"); p.r(.26, .84, .54, .035, "#f7f3e8"); p.r(.26, .875, .54, .012, "#b9b3a4");
      });
    },
    down(p) {
      p.fill();
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        p.at(i, j); p.r(0, 0, 1, .06, "#f4f0e5"); p.r(0, .06, 1, .015, "#b9b3a4"); p.r(0, .86, 1, .14, "#a8a59c", 1); p.r(0, .075, .07, .785, "#f4f0e5");
        for (let n = 0; n < 4; n++) p.r(.07, .24 + n * .16, .93, .01, "#d4d4d4", 1);
        if ((i + j) % 4 === 1) { p.arch(.25, .14, .56, .86, "#f7f3e8"); p.arch(.31, .2, .44, .8, "#4a3324"); p.r(.52, .36, .02, .64, "#2d1e14"); }
        else { p.arch(.25, .16, .56, .66, "#f7f3e8"); p.arch(.31, .22, .44, .56, "#3d4a50"); p.r(.52, .24, .02, .54, "#f7f3e8"); p.r(.31, .46, .44, .02, "#f7f3e8"); p.r(.23, .8, .6, .03, "#f7f3e8"); }
      }
    },
  },
  grade: { // torre com malha quadrada: moldura saliente e vidro recuado
    up(p) { p.fill(); each((i, j, k) => { p.at(i, j); for (const x of [0, .5]) { p.r(x + .07, .12, .4, .72, "#1d262c"); p.r(x + .1, .22, .36, .6, GLASS[(k + (x ? 1 : 0)) % 4]); p.r(x + .07, .12, .4, .1, "#12181b"); p.r(x + .27, .22, .015, .6, "#8f999d"); } p.r(0, .97, 1, .03, "#cfcfcf", 1); }); },
    down: null,
  },
  faixa: { // lajes salientes cheias e vidro corrido na sombra, com jardineiras
    up(p) {
      p.fill();
      each((i, j, k) => {
        p.at(i, j); p.r(0, 0, 1, .56, "#262e32"); p.r(0, .12, 1, .44, "#47555b"); p.r(0, 0, 1, .12, "#14191c");
        for (const x of [.24, .49, .74, .99]) p.r(x, .12, .018, .44, "#b9c0c1");
        if (k === 1) p.r(.02, .14, .2, .42, "#b7ab95"); if (k === 2) p.r(.5, .1, .24, .46, "#8d8a83");
        p.r(0, .5, 1, .07, "#53663c"); for (let n = 0; n < 7; n++) p.r(n * .145 + (n % 2) * .03, .47, .08, .05, n % 3 ? "#61783f" : "#46582f");
        p.r(0, .57, 1, .43, "#ffffff", 1); p.r(0, .57, 1, .02, "#c9c9c9", 1); p.r(0, .97, 1, .03, "#a9a9a9", 1);
      });
    },
    down: null,
  },
  brise: { // lâminas verticais de concreto na frente do vidro
    up(p) { p.fill(); each((i, j) => { p.at(i, j); p.r(0, 0, 1, .92, "#20272b"); for (let n = 0; n < 6; n++) { p.r(n / 6, 0, .075, 1, "#ffffff", 1); p.r(n / 6 + .075, 0, .022, 1, "#9c9c9c", 1); } p.r(0, .92, 1, .08, "#e4e4e4", 1); }); },
    down: null,
  },
  armazem: { // galpões da antiga estação: arcos altos com caixilho branco
    up(p) { p.fill(); each((i, j) => { p.at(i, j); p.r(0, .93, 1, .07, "#e6e6e6", 1); p.r(0, 0, .09, 1, "#efefef", 1); p.r(.09, 0, .012, 1, "#bdbdbd", 1); }); },
    down(p) {
      p.fill();
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        p.at(i, j); p.r(0, 0, 1, .05, "#e2e2e2", 1); p.r(0, .05, .09, .95, "#efefef", 1); p.r(.09, .05, .012, .95, "#bdbdbd", 1); p.r(0, .9, 1, .1, "#b4b1aa", 1);
        p.arch(.2, .12, .68, .8, "#ffffff", 1); p.arch(.25, .17, .58, .75, "#33434b");
        for (let n = 1; n < 5; n++) p.r(.25 + n * .116, .2, .012, .72, "#eceae4"); for (let n = 0; n < 4; n++) p.r(.25, .42 + n * .13, .58, .014, "#eceae4");
      }
    },
  },
  pedra: { // antiga Alfândega: blocos de pedra e vãos em arco abatido
    up(p) {
      p.fill();
      each((i, j, k) => {
        p.at(i, j);
        for (let r = 0; r < 8; r++) { p.r(0, r * .125, 1, .012, "#a39c90", 1); for (let n = 0; n < 4; n++) { const x = (n + (r % 2) / 2) / 4; p.r(x, r * .125, .01, .125, "#a39c90", 1); if ((n * 3 + r + k) % 4 === 0) p.r(x + .01, r * .125 + .012, .24, .113, "#d2cbbd", 1); } }
        p.r(0, .94, 1, .06, "#d9d2c3"); p.r(.27, .2, .46, .62, "#d9d2c3"); p.r(.33, .26, .34, .54, "#2f4a44"); p.r(.49, .26, .02, .54, "#cfd6cf"); p.r(.33, .48, .34, .018, "#cfd6cf");
      });
    },
    down(p) {
      this.up(p);
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { p.at(i, j); p.arch(.2, .14, .6, .86, "#d9d2c3"); p.arch(.27, .21, .46, .79, i % 2 ? "#2f4a44" : "#4a3626"); p.r(.49, .3, .02, .7, "#1f2a27"); p.r(0, .94, .2, .06, "#8b857a", 1); p.r(.8, .94, .2, .06, "#8b857a", 1); }
    },
  },
  ferro: { // Mercado dos Pinhões: estrutura de ferro e venezianas
    up(p) { p.fill(); each((i, j) => { p.at(i, j); for (let n = 0; n < 12; n++) p.r(0, n / 12, 1, .035, "#a9b0a4", 1); p.r(0, 0, .06, 1, "#dfe4da", 1); p.r(0, .93, 1, .07, "#dfe4da", 1); }); },
    down(p) {
      p.fill();
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        p.at(i, j); p.r(0, .16, 1, .84, "#2b302d"); p.r(0, .8, 1, .2, "#c9c4b8"); grille(p, .06, .3, .94, .5, "#8f9d88"); p.arch(.06, .16, .94, .2, "#525d52");
        p.r(0, 0, .07, 1, "#ffffff", 1); p.r(0, .12, 1, .05, "#ffffff", 1); for (let n = 0; n < 8; n++) p.r(.1 + n * .11, .17, .05, .07, "#ffffff", 1);
      }
    },
  },
  deco: { // art déco do Centro: pilares verticais entre as janelas
    up(p) {
      p.fill();
      each((i, j, k) => {
        p.at(i, j); p.r(0, .7, 1, .3, "#dcdcdc", 1); p.r(0, .7, 1, .015, "#a9a9a9", 1);
        for (const x of [0, .5]) { p.r(x + .11, .2, .35, .5, "#e8e4da"); p.r(x + .14, .23, .29, .45, GLASS[(k + (x ? 2 : 0)) % 4]); p.r(x + .28, .23, .015, .45, "#e8e4da"); p.r(x + .14, .4, .29, .015, "#e8e4da"); p.r(x, 0, .075, 1, "#ffffff", 1); p.r(x + .075, 0, .02, 1, "#b0b0b0", 1); }
      });
    },
    get down() { return DRAW.comercio.down; },
  },
  pele: { // fachada toda de vidro, na cor vista em foto
    up(p) {
      p.fill();
      const g = ["#e2e2e2", "#ffffff", "#cfcfcf", "#f0f0f0"];
      each((i, j, k) => { p.at(i, j); for (let n = 0; n < 2; n++) { p.r(n * .5, 0, .5, .8, g[(k + n) % 4], 1); p.r(n * .5, .8, .5, .2, "#a9a9a9", 1); p.r(n * .5, 0, .02, 1, "#8d9a9e"); } p.r(0, .79, 1, .018, "#8d9a9e"); });
    },
    down: null,
  },
  empena: {
    up(p) { p.fill("#f6f6f6"); each((i, j, k) => { p.at(i, j); p.r(0, .975, 1, .025, "#d9d9d9", 1); if (i === 1) { p.r(.36, .3, .28, .22, "#e6e4de"); p.r(.39, .33, .22, .16, GLASS[k]); p.r(.39, .405, .22, .012, "#d5d5d5"); } }); },
  },
};
function lobby(p) { // térreo de torre: recuado, com portaria de vidro
  p.fill();
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    p.at(i, j); p.r(.1, .12, .9, .88, "#34393c"); p.r(0, .1, 1, .03, "#cccccc", 1);
    if ((i + j) % 4 === 1) { p.r(.14, .16, .82, .84, "#4e6d79"); p.r(.54, .16, .02, .84, "#d7dcde"); p.r(.14, .16, .82, .1, "#8aa7b1"); p.r(.3, .5, .2, .5, "#c9a56a"); }
    else if ((i + j) % 4 === 3) { p.r(.1, .7, .9, .3, "#557a45"); p.r(.1, .7, .9, .06, "#6f9a57"); }
    else p.r(.1, .82, .9, .18, "#55595c");
  }
}

export function facadeTexture(renderer) {
  const names = [...STYLES, "empena", ...PHOTO], all = new Uint8Array(S * S * 4 * UPPER * 2), p = painter();
  names.forEach((n, k) => {
    const d = DRAW[n];
    d.up(p); const up = p.data();
    all.set(up, k * S * S * 4);
    if (n !== "empena") d.down ? d.down(p) : lobby(p);
    all.set(n === "empena" ? up : p.data(), (k + UPPER) * S * S * 4);
  });
  const t = new THREE.DataArrayTexture(all, S, S, UPPER * 2);
  Object.assign(t, { colorSpace: THREE.SRGBColorSpace, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter,
    minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()), needsUpdate: true });
  return t;
}

export const layer = (style, ground) => style + (ground ? UPPER : 0);

export function facadeMaterial(renderer) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true }), map = { value: facadeTexture(renderer) };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.fmap = map;
    sh.vertexShader = sh.vertexShader.replace("#include <common>", `#include <common>
      attribute vec2 fac; attribute vec3 sty; varying vec2 vFac; flat varying vec3 vSty; flat varying vec2 vWall;`)
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFac = fac; vSty = sty; vWall = position.xz;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
      uniform highp sampler2DArray fmap; varying vec2 vFac; flat varying vec3 vSty; flat varying vec2 vWall;
      float hash3(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }`)
      .replace("#include <color_fragment>", `
      vec2 fdx = dFdx(vFac) * .25, fdy = dFdy(vFac) * .25; // fora do if: a derivada precisa existir em todo pixel
      vec3 window = vec3(0.); // luz de dentro, só no vidro
      if (vFac.y > -.5) {
        bool low = vFac.y < 1.;
        vec2 uv = low ? vec2(vFac.x, clamp(vFac.y, .01, .99) + vSty.z) * .25 : vFac * .25;
        vec4 tx = textureGrad(fmap, vec3(uv, low ? vSty.y : vSty.x), fdx, fdy);
        diffuseColor.rgb = tx.rgb * mix(vec3(1.), vColor.rgb, tx.a);
        if (awake > 0.) {
          vec3 cell = vec3(floor(vFac), floor(vWall.x * 1.7 + vWall.y * 3.1)); float r = hash3(cell), glass = (1. - tx.a) * (1. - smoothstep(.09, .3, dot(tx.rgb, vec3(.3, .5, .2)))) * step(tx.r, tx.b * 1.05);
          window = step(r, low ? min(.6, awake * 1.2) : awake) * glass * mix(vec3(1., .66, .33), vec3(.86, .92, 1.), step(.72, fract(r * 91.7))) * (.35 + .5 * fract(r * 37.3));
        }
      } else diffuseColor.rgb *= vColor.rgb;`)
      .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += window;");
  };
  return lit(m);
}
