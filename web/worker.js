// Baixa e monta blocos fora da página, para o jogo não engasgar.
import { buildTile, towers } from "./tile.js";

function buffers(o, out = new Set()) { // o que dá para entregar sem copiar
  if (ArrayBuffer.isView(o)) out.add(o.buffer);
  else if (o && typeof o === "object") for (const v of Object.values(o)) buffers(v, out);
  return out;
}

onmessage = async ({ data: { id, url, far } }) => {
  try {
    let out;
    if (far) out = towers(far);
    else {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      out = buildTile(await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).json());
    }
    postMessage({ id, out }, [...buffers(out)]);
  } catch (e) {
    postMessage({ id, error: String(e.message || e) });
  }
};
