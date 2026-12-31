#!/usr/bin/env python3
"""Recorta gravações de carros em laços de giro constante para web/sound.js.

Uso: sons.py GRAVACOES web/sons      (precisa de numpy, scipy e ffmpeg; os arquivos estão em FONTES)

Para cada giro pedido, junta os trechos da gravação perto dele, uniformiza a rotação (reamostra pela fase do motor) e
emenda pedaços sorteados onde as ondas casam, até formar um laço sem costura.
"""
import html
import json
import pathlib
import subprocess
import sys

import numpy as np
from scipy.signal import butter, sosfilt, sosfiltfilt, stft

SR, LOW, PAD = 32000, 4000, .2  # taxa dos laços, taxa da análise e folga em volta de cada laço, em segundos

COMMONS = "https://commons.wikimedia.org/wiki/File:"
VEICULOS = "https://archive.org/details/SSE_Library_VEHICLES"
# nome do arquivo em GRAVACOES: página, autor, licença, descrição
FONTES = {
    "twingo": (COMMONS + "Renault_Twingo_(2002)_-_engine_and_exhaust_sound_(YouTube_1iwuiuqE2QY).opus", "Sound Effects HD Indie Studios", "CC BY 3.0", "Renault Twingo (2002)"),
    "accord": (COMMONS + "Honda_Accord_-_engine_and_exhaust_sound_(YouTube_rO67a1hqacY).opus", "djindoe", "CC BY 3.0", "Honda Accord"),
    "toledo": (COMMONS + "Seat_Toledo_-_engine_and_exhaust_sound_(YouTube_zxgRsS4UvfM).opus", "Sound Effects HD Indie Studios", "CC BY 3.0", "Seat Toledo"),
    "omega": (COMMONS + "Opel_Omega_B_3.0_V6_-_engine_and_exhaust_sound_(YouTube_pK-1MhnSEuk).opus", "SzPHamer", "CC BY 3.0", "Opel Omega B 3.0 V6"),
    "p306": (COMMONS + "Peugeot_306_TD_-_engine_and_exhaust_sound_(YouTube_m_Yb2OAQCJE).opus", "Symba205", "CC BY 3.0", "Peugeot 306 TD"),
    "beetle1300": (COMMONS + "Volkswagen_Beetle_1300_(1972)_-_engine_and_exhaust_sound_(YouTube_6eRGDPTtxYI).opus", "LUNI Classic Cars", "CC BY 3.0", "Volkswagen Fusca 1300 (1972)"),
    "buggy": (VEICULOS, "USC Cinema / Sunset Editorial", "CC0", "VW dune buggy starts & drives around"),
    "skid2": (VEICULOS, "USC Cinema / Sunset Editorial", "CC0", "Choice heavy car skids; medium distance"),
    "steps4": ("https://archive.org/details/Red_Library_Footsteps_1", "USC Cinema / Red Library", "CC0", "Steady Light Steps"),
    "crash": (VEICULOS, "USC Cinema / Sunset Editorial", "CC0", "Heavy short car crash"),
}

# Rastreio do giro: ordem da explosão, faixa dela em Hz, trecho e, quando as meias ordens confundem, o espaçamento entre picos.
GIRO = {
    "twingo": (2, 24, 215, 5.5, 29, None), "accord": (2, 45, 150, 0, 48, None),
    "p306": (2, 22, 150, .6, 36, None), "beetle1300": (2, 22, 150, 9, 63, None), "buggy": (2, 38, 170, 1, 108, (.5, 70)),
}
# O V6 só foi gravado em aceleradas curtas, rápidas demais para o rastreio: valem as descidas de giro, medidas uma a uma.
# início, fim e giro no começo, no meio e no fim.
DESCIDAS = {
    "omega": [(16.9, 17.52, 4738, 4049, 3297), (17.75, 18.5, 3349, 2559, 1917), (20.7, 21.32, 5027, 4307, 3525), (23.55, 24.25, 3432, 2687, 1994), (24.8, 25.9, 3304, 2211, 1203),
              (27.62, 28.27, 3462, 2810, 2133), (28.62, 29.2, 2432, 2020, 1480), (34.4, 35.15, 2653, 2018, 1334), (35.7, 36.6, 2913, 2044, 1242)],
}
ABAFA = {"toledo": 260, "twingo": 450}  # gravadas perto do capô, chiam muito: corte suave dos agudos, em Hz
# modelo: laços (giro, gravação, trechos [início, fim, correção do giro] ou, se parado, [início, fim] e giro fixo)
CARROS = {
    "hatch": [(1173, "twingo", [(7.2, 9.2)]), (1800, "twingo", [(9.5, 29, 1)]), (2500, "twingo", [(9.5, 29, 1)]), (3300, "twingo", [(9.5, 28, 1)]), (4300, "twingo", [(9.5, 28, 1)])],
    "seda": [(840, "toledo", [(42, 49.5)]), (1750, "accord", [(0, 48, 1)]), (2300, "accord", [(0, 48, 1)]), (3000, "accord", [(0, 48, 1)]), (3650, "accord", [(0, 48, 1)])],
    "suv": [(790, "omega", [(7.9, 9.8)]), (1550, "omega", [(17, 37, 1)]), (2100, "omega", [(17, 37, 1)]), (2900, "omega", [(16, 37, 1)]), (4100, "omega", [(16, 37, 1)])],
    "picape": [(1040, "p306", [(7, 14)]), (1700, "p306", [(15.5, 33, 1)]), (2300, "p306", [(15.5, 33, 1)]), (3000, "p306", [(15.5, 33, 1)]), (3800, "p306", [(15.5, 33, 1)])],
    "besouro": [(870, "beetle1300", [(9.5, 13.4)]), (1400, "beetle1300", [(13.8, 31, 1)]), (2000, "beetle1300", [(13.8, 38.4, 1)]), (2600, "beetle1300", [(18, 38.4, 1)])],
    "bugue": [(1336, "buggy", [(1.2, 7)]), (2300, "buggy", [(17, 32, 1), (38, 50, 1), (56, 63, 1), (75, 85.5, 1)]), (3000, "buggy", [(12, 47, 1), (56, 85.5, 1)]),
              (3700, "buggy", [(12, 47, 1), (56, 85.5, 1)]), (4300, "buggy", [(12, 47, 1), (56, 85.5, 1)])],
}


def find(folder, name):
    return next(f for f in pathlib.Path(folder).iterdir() if f.stem == name)


def load(path, rate):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(rate), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(float)


def track(x, order, lo, hi, t0, t1, comb):
    """Giro (rpm) ao longo do tempo: soma os harmônicos de cada candidato e segue o caminho mais suave."""
    F, T, Z = stft(x, LOW, nperseg=1024, noverlap=924, nfft=8192)
    L = np.log(abs(Z) + 1e-5)
    base = np.apply_along_axis(lambda c: np.convolve(np.pad(c, 60, mode="edge"), np.ones(121) / 121, "valid"), 0, L)
    L = np.clip(L - base, -1.5, 3)
    f = np.exp(np.arange(np.log(lo), np.log(hi), .008))
    turn, df = f / order, F[1]
    at = lambda fr: L[np.clip((fr / df).round().astype(int), 0, len(F) - 1)]
    S = np.zeros((len(f), len(T)))
    if comb:  # dentes do pente menos os vãos entre eles
        for i, c in enumerate(turn):
            h = np.arange(1, int(520 / (c * comb[0])))
            h = h[h * c * comb[0] > comb[1]]
            S[i] = 4 * (at(h * c * comb[0]).mean(0) - at((h + .5) * c * comb[0]).mean(0)) if len(h) > 3 else -9
    else:
        for h, w in ((1, 1.6), (2, 1.2), (3, .9), (4, .7), (5, .5), (6, .4), (.5, .25), (1.5, .25), (2.5, .25)):
            S += w * at(f * h) * (f * h < 900)[:, None]
    m = (T >= t0) & (T <= t1)
    S, T = S[:, m], T[m]
    n, M = S.shape
    best, came = S[:, 0].copy(), np.zeros(S.shape, int)
    for j in range(1, M):
        c = np.stack([np.concatenate([np.full(max(0, -d), -1e9), best[max(0, d):n + min(0, d)], np.full(max(0, d), -1e9)]) - .36 * abs(d) for d in range(-6, 7)])
        b = c.argmax(0)
        best, came[:, j] = c[b, np.arange(n)] + S[:, j], np.arange(n) + b - 6
    path = [best.argmax()]
    for j in range(M - 1, 0, -1):
        path.append(came[path[-1], j])
    return T, np.convolve(np.pad(turn[path[::-1]] * 60, 3, mode="edge"), np.ones(7) / 7, "valid")


def falls(spans):
    """O mesmo que track, a partir de DESCIDAS; fora delas o giro é zero."""
    T, R = np.arange(0, spans[-1][1] + 1, .01), 0
    for a, b, *rpm in spans:
        R = R + np.where((T >= a) & (T <= b), np.polyval(np.polyfit([a, (a + b) / 2, b], rpm, 2), T), 0)
    return T, R


def level(x):
    """Tira as variações lentas de volume, para o laço não pulsar."""
    n = int(.25 * SR)
    loud = np.sqrt(np.convolve(np.pad(x ** 2, n // 2, mode="reflect"), np.ones(n) / n, "same")[n // 2:][:len(x)])
    return x / np.maximum(loud, .15 * loud.max())


def steady(x, T, R, rpm, spans, near):
    """Pedaços da gravação perto do giro pedido, reamostrados para ficar exatamente nele."""
    out = []
    for a, b, k in spans:
        m = (T >= a) & (T <= b) & (abs(R * k / rpm - 1) < near)
        for run in np.split(np.arange(len(T)), np.flatnonzero(np.diff(m)) + 1):
            if not m[run[0]] or len(run) < 5:
                continue
            t = np.arange(int(T[run[0]] * SR), min(len(x), int(T[run[-1]] * SR)))
            phase = np.cumsum(np.interp(t / SR, T, R * k)) / rpm
            out.append(np.interp(np.arange(0, phase[-1]), phase, x[t]))
    return out


def weave(pieces, rpm, seconds, rng):
    """Emenda pedaços sorteados onde as ondas casam e fecha o laço."""
    cycle = int(SR * 120 / rpm)
    over = int(max(cycle * 1.5, .035 * SR))
    pieces = [level(p) for p in pieces if len(p) > over * 2 + cycle * 1.3]
    if not pieces:
        raise SystemExit(f"faltam trechos para {rpm} rpm")
    fade = np.sin(np.linspace(0, np.pi / 2, over)) ** 2
    slow = butter(2, 700, "low", fs=SR, output="sos")
    soft = [sosfiltfilt(slow, p) for p in pieces]
    weight = np.array([len(p) for p in pieces], float)

    def match(tail, i, start):  # melhor começo, em até um ciclo, para continuar de tail
        ref = sosfiltfilt(slow, tail)
        s = soft[i][start:start + cycle + over]
        c = np.correlate(s, ref, "valid")
        e = np.sqrt(np.convolve(s ** 2, np.ones(over), "valid")) + 1e-9
        k = int((c / e).argmax())
        return start + k, (c / e)[k] / (np.linalg.norm(ref) + 1e-9)

    first = int(weight.argmax())
    grain = int(min(max(cycle * 8, .3 * SR), len(pieces[first]) - 1))
    y = pieces[first][:grain].copy()
    want, fits = int(seconds * SR), []
    while len(y) < want + over + cycle:
        tail, tries = y[-over:], []
        for _ in range(14):
            i = rng.choice(len(pieces), p=weight / weight.sum())
            room = len(pieces[i]) - cycle - over * 2
            tries.append((*match(tail, i, int(rng.integers(0, max(1, room)))), i))
        s, fit, i = max(tries, key=lambda t: t[1])
        fits.append(fit)
        g = pieces[i][s:s + grain]
        y = np.concatenate([y[:-over], tail * fade[::-1] + g[:over] * fade, g[over:]])
    ref = sosfiltfilt(slow, y)  # fecha: o fim tem de casar com o começo
    c = [np.dot(ref[k:k + over], ref[:over]) / np.linalg.norm(ref[k:k + over]) for k in range(want, want + cycle, 4)]
    end = want + 4 * int(np.argmax(c))
    fits.append(max(c) / np.linalg.norm(ref[:over]))
    loop = y[:end].copy()
    loop[:over] = y[end:end + over] * fade[::-1] + y[:over] * fade
    return loop, float(np.mean(fits))


def pack(loops, path, rate):
    """Junta os laços em um MP3, cada um com uma folga que o repete dos dois lados (o MP3 desloca o som alguns ms)."""
    parts, marks, at = [], [], 0
    pad = int(PAD * SR)
    for y in loops:
        parts.append(np.pad(y, pad, mode="wrap"))
        marks.append([round((at + pad) / SR, 5), round((at + pad + len(y)) / SR, 5)])
        at += len(y) + 2 * pad
    y = np.concatenate(parts)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-", "-b:a", rate, "-map_metadata", "-1", str(path)], input=y.astype(np.float32).tobytes(), check=True)
    return marks


def credits(path):
    """As licenças CC BY pedem autor, licença e aviso de que houve mudança."""
    use = {}
    for car, layers in CARROS.items():
        for _, name, _ in layers:
            use.setdefault(name, []).append(car) if car not in use.get(name, []) else None
    use |= {"skid2": ["pneus"], "crash": ["batida"], "steps4": ["passos"]}
    licence = {"CC BY 3.0": "https://creativecommons.org/licenses/by/3.0/deed.pt-br", "CC0": "https://creativecommons.org/publicdomain/zero/1.0/deed.pt-br"}
    rows = "".join(f'<tr><td>{", ".join(cars).replace("seda", "sedã")}</td><td><a href="{html.escape(FONTES[n][0])}">{html.escape(FONTES[n][3])}</a></td><td>{html.escape(FONTES[n][1])}</td>'
                   f'<td><a href="{licence[FONTES[n][2]]}">{FONTES[n][2]}</a></td></tr>\n' for n, cars in use.items())
    path.write_text(f"""<!doctype html>
<html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Créditos dos sons</title>
<style>body{{font:16px/1.5 system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem}}td,th{{text-align:left;padding:.3rem .8rem .3rem 0;vertical-align:top}}</style>
<h1>Créditos dos sons</h1>
<p>Os sons do jogo vêm das gravações abaixo. Elas foram recortadas, filtradas e emendadas em laços de giro constante. Os autores não têm relação com o jogo.</p>
<table><tr><th>No jogo</th><th>Gravação</th><th>Autor</th><th>Licença</th></tr>
{rows}</table>
<p><a href="../">Voltar ao jogo</a></p></html>
""")


def main(source, target):
    target = pathlib.Path(target)
    target.mkdir(exist_ok=True)
    rng, index, seen = np.random.default_rng(7), {}, {}
    clean, heard = butter(2, 32, "high", fs=SR, output="sos"), butter(1, 220, "high", fs=SR, output="sos")
    for car, layers in CARROS.items():
        loops = []
        for rpm, name, spans in layers:
            if name not in seen:
                x = sosfiltfilt(clean, load(find(source, name), SR))
                if name in ABAFA:
                    x = sosfilt(butter(1, ABAFA[name], "low", fs=SR, output="sos"), x)
                seen[name] = (x, *(falls(DESCIDAS[name]) if name in DESCIDAS else track(load(find(source, name), LOW), *GIRO[name]) if name in GIRO else (None, None)))
            x, T, R = seen[name]
            still = len(spans[0]) == 2
            pieces = [x[int(a * SR):int(b * SR)] for a, b in spans] if still else steady(x, T, R, rpm, spans, .28 if name in DESCIDAS else .18)
            y, fit = weave(pieces, rpm, 3 if still else 2.2, rng)
            y *= .11 / np.sqrt(np.mean(sosfilt(heard, y) ** 2))  # mesmo volume para o ouvido, inclusive em alto-falante de celular
            y = np.tanh(y * 1.2) / 1.2
            loops.append(y)
            print(f"{car:8} {rpm:5} rpm  {sum(map(len, pieces)) / SR:5.1f} s de material  encaixe {fit:.2f}  pico {abs(y).max():.2f}")
        index[car] = [[rpm, *m] for (rpm, _, _), m in zip(layers, pack(loops, target / f"{car}.mp3", "96k"))]
    # Pneu cantando (laço, sem o motor ao fundo) e batida.
    skid = sosfiltfilt(butter(4, 420, "high", fs=SR, output="sos"), load(find(source, "skid2"), SR))
    y, fit = weave([skid[int(33.6 * SR):int(37.2 * SR)], skid[int(22.3 * SR):int(27.6 * SR)]], 1200, 3, rng)
    crash = load(find(source, "crash"), SR)
    crash = crash[max(0, int(np.argmax(abs(crash) > .12 * abs(crash).max())) - 200):][:int(2.2 * SR)]
    crash *= np.minimum(1, np.linspace(6, 0, len(crash))) / abs(crash).max() * .9
    marks = pack([y * .14 / np.sqrt(np.mean(y ** 2)), crash], target / "comum.mp3", "96k")
    index["comum"] = dict(zip(("pneu", "batida"), marks))
    # Passos soltos, um por clipe: do ataque até o silêncio.
    x = sosfilt(butter(2, 60, "high", fs=SR, output="sos"), load(find(source, "steps4"), SR))
    loud = np.sqrt(np.convolve(x ** 2, np.ones(320) / 320, "same"))
    steps, at = [], int(.3 * SR)
    while at < len(x) - SR and len(steps) < 10:
        at += int(np.argmax(loud[at:] > .02))
        peak = at + int(np.argmax(loud[at:at + int(.25 * SR)]))
        s = x[max(0, peak - int(.05 * SR)):peak + int(.27 * SR)].copy()
        s[:320] *= np.linspace(0, 1, 320); s *= np.minimum(1, np.linspace(2.2, 0, len(s)))
        if .03 < loud[peak] < .25:
            steps.append(np.pad(s * .2 / loud[peak] / max(1, abs(s).max() * .2 / loud[peak] / .9), (1600, 3200)))
        at = peak + int(.4 * SR)
    print(len(steps), "passos")
    index["passos"] = pack(steps, target / "passos.mp3", "96k")
    (target / "sons.json").write_text(json.dumps(index, separators=(",", ":")) + "\n")
    credits(target / "creditos.html")


if __name__ == "__main__":
    main(*sys.argv[1:3])
