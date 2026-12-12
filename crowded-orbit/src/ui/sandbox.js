/**
 * The 200-year Kessler sandbox: sliders -> shell model -> heat map, line chart,
 * verdict tiles and a table. The deterministic run draws immediately; a 30-run
 * Monte Carlo ensemble fills in the uncertainty band a moment later.
 */
import { runModel, totalOf, SHELLS } from "../sim/kessler.js";
import { runEnsembleAsync } from "../sim/ensemble.js";
import { requirementsAsync } from "../sim/requirements.js";
import { formatCount as fmtN } from "./format.js";

const AVOID = [0, 0.9, 0.99, 0.999],
  AVOID_LABEL = ["Off", "90%", "99%", "99.9%"],
  SOLAR = [0.6, 1, 1.6],
  SOLAR_LABEL = ["Quiet", "Average", "Busy"];
export const PRESETS = [
  { name: "Today's rules", v: { L: 4000, P: 90, A: 2, R: 0, S: 1 } },
  { name: "Megaconstellation boom", v: { L: 12000, P: 90, A: 2, R: 0, S: 1 } },
  { name: "Nobody steers", v: { L: 4000, P: 85, A: 0, R: 0, S: 1 } },
  { name: "Clean-up era", v: { L: 6000, P: 99, A: 3, R: 60, S: 1 } },
];
const START_YEAR = 2026;

/** Slider values -> model parameters. */
export function paramsFrom(v) {
  return {
    launches: +v.L,
    pmd: v.P / 100,
    avoid: AVOID[+v.A],
    adr: +v.R,
    years: 200,
    solar: SOLAR[+v.S],
    explode: 0.5,
    kf: 0.25,
  };
}

/** Classify an outcome from the deterministic run. */
export function verdictOf(R) {
  const T = R.tot.length,
    n0 = totalOf(R.tot[0]),
    n1 = totalOf(R.tot[Math.round((T - 1) / 2)]),
    j0 = R.tot[0].D + R.tot[0].N,
    j2 = R.tot[T - 1].D + R.tot[T - 1].N;
  if (n1 > n0 * 3) return { tag: "Runaway cascade", col: "#ff5c8a" };
  if (j2 > j0 * 1.4) return { tag: "Worsening, cascade building", col: "#ffd0dd" };
  return { tag: "Holding steady", col: "#8fd3ff" };
}

/** Colour ramp for the heat map: deep blue -> sky -> white -> pink. */
export function colormap(t) {
  const stops = [
    [6, 26, 47],
    [20, 70, 120],
    [143, 211, 255],
    [255, 255, 255],
    [255, 92, 138],
  ];
  const x = Math.max(0, Math.min(0.9999, t)) * (stops.length - 1),
    i = Math.floor(x),
    f = x - i;
  return stops[i].map((c, j) => Math.round(c + (stops[i + 1][j] - c) * f));
}

export function createSandbox({ reduceMotion }) {
  const el = (id) => document.getElementById(id);
  const inputs = { L: el("pL"), P: el("pP"), A: el("pA"), R: el("pR"), S: el("pS") };
  const heat = el("heat"),
    hx = heat.getContext("2d"),
    tip = el("tip"),
    svg = el("line");
  let R = null, // deterministic run
    RC = null, // comparison: same launches with strong clean-up
    MC = null, // Monte Carlo summary
    cancelMC = () => {},
    cancelReq = () => {},
    reveal = 1, // 0..1 for the left-to-right reveal animation
    revealRaf = 0;

  el("presets").innerHTML = PRESETS.map((p, i) => `<button class="chip" data-p="${i}">${p.name}</button>`).join("");
  function setPreset(i, animate) {
    const v = PRESETS[i].v;
    for (const k in v) inputs[k].value = v[k];
    document.querySelectorAll("[data-p]").forEach((b) => b.classList.toggle("act", +b.dataset.p === i));
    run();
    if (animate && !reduceMotion) animateReveal();
  }
  function animateReveal() {
    const t0 = performance.now();
    cancelAnimationFrame(revealRaf);
    const tick = (n) => {
      reveal = Math.min(1, (n - t0) / 2600);
      drawHeat();
      drawLine();
      if (reveal < 1) revealRaf = requestAnimationFrame(tick);
    };
    reveal = 0;
    revealRaf = requestAnimationFrame(tick);
  }
  el("presets").addEventListener("click", (e) => {
    const b = e.target.closest("[data-p]");
    if (b) setPreset(+b.dataset.p, true);
  });
  Object.values(inputs).forEach((x) =>
    x.addEventListener("input", () => {
      document.querySelectorAll("[data-p]").forEach((b) => b.classList.remove("act"));
      run();
    }),
  );

  function run() {
    const v = Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value]));
    const p = paramsFrom(v);
    el("vL").textContent = (+v.L).toLocaleString();
    el("vP").textContent = v.P + "%";
    el("vA").textContent = AVOID_LABEL[+v.A];
    el("vR").textContent = v.R;
    el("vS").textContent = SOLAR_LABEL[+v.S];
    R = runModel(p);
    RC =
      p.pmd >= 0.99 && p.adr >= 50
        ? null
        : runModel({ ...p, pmd: 0.99, adr: Math.max(p.adr, 50), avoid: Math.max(p.avoid, 0.99) });
    MC = null;
    cancelMC();
    cancelReq();
    el("need").innerHTML = '<span class="note">Working out what it would take to hold steady…</span>';
    cancelReq = requirementsAsync(p, { onDone: (r) => renderNeed(r, p) });
    cancelMC = runEnsembleAsync(p, {
      onDone: (summary) => {
        MC = summary;
        drawLine();
        renderVerdict();
      },
    });
    drawHeat();
    drawLine();
    renderVerdict();
  }

  function drawHeat() {
    const w = heat.clientWidth,
      h = heat.clientHeight,
      d = Math.min(2, devicePixelRatio || 1);
    heat.width = w * d;
    heat.height = h * d;
    hx.setTransform(d, 0, 0, d, 0, 0);
    const pl = 62,
      pb = 22,
      cw = w - pl - 6,
      ch = h - pb - 6;
    const T = R.heat.length,
      B = SHELLS.n;
    hx.fillStyle = "#061a2f";
    hx.fillRect(0, 0, w, h);
    const shown = Math.ceil(T * reveal);
    for (let t = 0; t < shown; t++)
      for (let b = 0; b < B; b++) {
        // log scale: ~400 objects per shell is dark, ~1M is pink
        const c = colormap((Math.log10(1 + R.heat[t][b]) - 2.6) / 3.4);
        hx.fillStyle = `rgb(${c})`;
        hx.fillRect(pl + (t * cw) / T, 6 + ((B - 1 - b) * ch) / B, cw / T + 1, ch / B + 1);
      }
    hx.fillStyle = "#a9bfd6";
    hx.font = '12px "Hanken Grotesk",sans-serif';
    hx.textAlign = "right";
    hx.textBaseline = "middle";
    for (const a of [500, 1000, 1500, 2000]) {
      const y = 6 + ch - ((a - 250) / 1750) * ch;
      hx.fillText(a + " km", pl - 6, Math.max(12, Math.min(6 + ch - 6, y)));
    }
    hx.textAlign = "center";
    hx.textBaseline = "alphabetic";
    for (const y of [0, 50, 100, 150, 200])
      hx.fillText(START_YEAR + y, Math.min(w - 22, Math.max(pl + 16, pl + (y / 200) * cw)), h - 5);
    heat._g = { pl, cw, ch, T, B };
  }
  heat.addEventListener("pointermove", (e) => {
    if (!heat._g) return;
    const r = heat.getBoundingClientRect(),
      g = heat._g;
    const x = e.clientX - r.left,
      y = e.clientY - r.top;
    const t = Math.floor(((x - g.pl) / g.cw) * g.T),
      b = g.B - 1 - Math.floor(((y - 6) / g.ch) * g.B);
    if (t < 0 || t >= g.T || b < 0 || b >= g.B) {
      tip.style.display = "none";
      return;
    }
    tip.style.display = "block";
    tip.textContent = `${START_YEAR + Math.round(R.years[t])}, ${250 + b * 50} to ${300 + b * 50} km: ${Math.round(R.heat[t][b]).toLocaleString()} objects`;
    tip.style.left = Math.min(r.width - tip.offsetWidth, Math.max(0, x - tip.offsetWidth / 2)) + "px";
    tip.style.top = y - 40 + "px";
  });
  heat.addEventListener("pointerleave", () => (tip.style.display = "none"));

  function drawLine() {
    const w = svg.clientWidth,
      h = svg.clientHeight,
      pl = 44,
      pr = 10,
      pt = 10,
      pb = 24;
    const T = R.tot.length;
    const tot = R.tot.map(totalOf),
      dead = R.tot.map((t) => t.D + t.N),
      cmp = RC ? RC.tot.map(totalOf) : null;
    const maxV = Math.max(...tot, ...(MC ? MC.hi : []), ...(cmp || [])) * 1.08,
      X = (i) => pl + (i / (T - 1)) * (w - pl - pr),
      Y = (v) => pt + (1 - v / maxV) * (h - pt - pb);
    const path = (a) => a.map((v, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(v).toFixed(1)).join("");
    const ticks = [0, 0.5, 1].map((f) => (f * maxV) / 1.08);
    const mid = Math.round((T - 1) / 2);
    const clipW = pl + reveal * (w - pl - pr);
    const band =
      MC && MC.lo.length === T
        ? `<path d="${path(MC.hi)} ${MC.lo.map((_, i) => "L" + X(T - 1 - i).toFixed(1) + " " + Y(MC.lo[T - 1 - i]).toFixed(1)).join("")}Z" fill="rgba(255,255,255,.24)"/>`
        : "";
    const comparison = cmp
      ? `<path d="${path(cmp)}" fill="none" stroke="#ffffff" stroke-width="1.5" stroke-dasharray="5 5" opacity=".8"/><text class="axis" x="${X(T - 1)}" y="${Math.min(h - 28, Y(cmp[T - 1]) - 7)}" text-anchor="end" fill="#fff">dashed: same launches, 99% removed and 50 tows a year: ${fmtN(cmp[T - 1])}</text>`
      : "";
    svg.innerHTML =
      `<defs><clipPath id="clipL"><rect x="0" y="0" width="${clipW}" height="${h}"/></clipPath></defs>` +
      ticks
        .map(
          (v) =>
            `<line x1="${pl}" x2="${w - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="rgba(143,211,255,.15)"/><text class="axis" x="${pl - 6}" y="${Y(v) + 4}" text-anchor="end">${fmtN(v)}</text>`,
        )
        .join("") +
      `<g clip-path="url(#clipL)">` +
      band +
      `<path d="${path(tot)}" fill="none" stroke="#8fd3ff" stroke-width="2"/><path d="${path(dead)}" fill="none" stroke="#ff5c8a" stroke-width="2"/>` +
      comparison +
      `<text class="axis" x="${X(T - 1)}" y="${Y(tot[T - 1]) - 8}" text-anchor="end" fill="#8fd3ff">all objects over 10 cm: ${fmtN(tot[T - 1])}</text>` +
      `<text class="axis" x="${X(T - 1) - 6}" y="${Y(dead[T - 1]) + 18}" text-anchor="end" fill="#ff5c8a">of which junk and dead satellites: ${fmtN(dead[T - 1])}</text>` +
      `<circle cx="${X(mid)}" cy="${Y(tot[mid])}" r="4" fill="#fff"/><text class="axis" x="${X(mid) - 8}" y="${Y(tot[mid]) - 10}" text-anchor="end">${START_YEAR + 100}: ${fmtN(tot[mid])}</text>` +
      "</g>" +
      [0, 100, 200]
        .map(
          (y) =>
            `<text class="axis" x="${X((y / 200) * (T - 1))}" y="${h - 4}" text-anchor="${y ? (y === 200 ? "end" : "middle") : "start"}">${START_YEAR + y}</text>`,
        )
        .join("");
  }

  function renderVerdict() {
    const T = R.tot.length,
      mid = Math.round((T - 1) / 2),
      n0 = totalOf(R.tot[0]),
      n1 = totalOf(R.tot[mid]),
      n2 = totalOf(R.tot[T - 1]);
    const j0 = R.tot[0].D + R.tot[0].N;
    const crashesCentury = R.col.slice(0, mid + 1).reduce((a, b) => a + b, 0);
    const lateRate = R.col.slice(-10).reduce((a, b) => a + b, 0) / 10;
    const dbl = R.tot.findIndex((t) => t.D + t.N >= 2 * j0);
    const doublingYear = dbl < 0 ? null : START_YEAR + Math.round(R.years[dbl]);
    const { tag, col } = verdictOf(R);

    let cum = 0;
    const rows = [];
    R.col.forEach((c, i) => {
      cum += c;
      if (i % 25 === 0) {
        const t = R.tot[i];
        rows.push(
          `<tr><td>${START_YEAR + i}</td><td>${fmtN(totalOf(t))}</td><td>${fmtN(t.D + t.N)}</td><td>${MC ? fmtN(MC.lo[i]) + " to " + fmtN(MC.hi[i]) : "…"}</td><td>${cum < 10 ? cum.toFixed(1) : Math.round(cum)}</td></tr>`,
        );
      }
    });
    el("mtab").innerHTML =
      "<thead><tr><th>Year</th><th>Objects over 10 cm</th><th>Junk and dead</th><th>Range, 30 runs</th><th>Crashes so far</th></tr></thead><tbody>" +
      rows.join("") +
      "</tbody>";
    heat.setAttribute(
      "aria-label",
      `Map of object density by altitude from ${START_YEAR} to ${START_YEAR + 200}. Verdict: ${tag}. Objects over 10 cm reach ${fmtN(n1)} in ${START_YEAR + 100} and ${fmtN(n2)} in ${START_YEAR + 200}.`,
    );
    el("verdict").innerHTML =
      `<div class="fig"><span>Verdict</span><b style="font-size:22px;margin-top:6px"><span class="vtag" style="background:${col};color:#06213a">${tag}</span></b></div>
 <div class="fig"><b>${fmtN(n1)}</b><span>objects over 10 cm in ${START_YEAR + 100}, ${(n1 / n0).toFixed(1)}× today</span></div>
 <div class="fig ${doublingYear && doublingYear < START_YEAR + 100 ? "hot" : ""}"><b>${doublingYear || "Not by " + (START_YEAR + 200)}</b><span>year the junk population doubles</span></div>
 ${MC ? `<div class="fig"><b>${fmtN(MC.lo[mid])} to ${fmtN(MC.hi[mid])}</b><span>${START_YEAR + 100} range across 30 randomised runs, middle 80%</span></div>` : '<div class="fig"><b>…</b><span>running 30 randomised futures</span></div>'}
 <div class="fig"><b>${crashesCentury < 10 ? crashesCentury.toFixed(1) : Math.round(crashesCentury)}</b><span>catastrophic collisions this century</span></div>
 <div class="fig ${lateRate > 1 ? "hot" : ""}"><b>${lateRate < 1 ? "1 per " + Math.max(1, Math.round(1 / Math.max(lateRate, 0.001))) + " yr" : lateRate.toFixed(0) + " a year"}</b><span>crash rate by ${START_YEAR + 200}</span></div>`;
  }

  /** "What would it take?" panel, from the bisection in sim/requirements.js. */
  function renderNeed(r, p) {
    const end = START_YEAR + p.years;
    if (r.growth <= 1) {
      el("need").innerHTML =
        `<b>These rules hold the line.</b> <span>Junk in ${end} ends at ${r.growth.toFixed(2)}× today's level.</span>`;
      return;
    }
    const pmd = r.pmd.reachable
      ? `remove at least <em>${(r.pmd.value * 100).toFixed(1)}%</em> of retired satellites`
      : `even removing <em>100%</em> of retired satellites is not enough`;
    const adr = r.adr.reachable
      ? `tow away <em>${Math.ceil(r.adr.value).toLocaleString()}</em> dead satellites a year`
      : `even <em>3,000</em> tows a year are not enough`;
    el("need").innerHTML =
      `<b>What would it take to keep junk at today's level until ${end}?</b><span>Junk grows ${r.growth.toFixed(1)}× under these rules. Keeping everything else the same, you would need to ${pmd}, or at the current ${Math.round(p.pmd * 100)}% disposal rate ${adr}.</span>`;
  }

  new ResizeObserver(() => {
    if (R) {
      drawHeat();
      drawLine();
    }
  }).observe(el("heatWrap"));
  setPreset(0);
  return { setPreset, run };
}
