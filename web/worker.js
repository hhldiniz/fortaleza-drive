// Baixa e monta blocos fora da página, para o jogo não engasgar.
import { backdrop, buildTile, setBase, towers } from "./tile.js";
import { setRelief } from "./relief.js";

function buffers(o, out = new Set()) { // o que dá para entregar sem copiar
  if (ArrayBuffer.isView(o)) out.add(o.buffer);
  else if (o && typeof o === "object") for (const v of Object.values(o)) buffers(v, out);
  return out;
}

onmessage = async ({ data: { id, setup, url, far, horizon, x, y, size } }) => {
  try {
    let out;
    if (setup) { setRelief(setup.relief); setBase(setup.base); return; }
    if (horizon) out = backdrop();
    else if (far) out = towers({ ...far, ox: x, oy: y });
    else {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      out = buildTile(await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).json(), x, y, size);
    }
    postMessage({ id, out }, [...buffers(out)]);
  } catch (e) {
    postMessage({ id, error: String(e.message || e) });
  }
};
