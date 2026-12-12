/**
 * The interactive globe: camera controls, picking, break-ups, and the frame loop.
 *
 * Rendering is layered, back to front:
 *   #globe  Canvas 2D: stars, the Earth disc, graticule, coastline dots, night shading,
 *           and (CPU mode) the objects themselves
 *   #gl     WebGL: the objects, propagated in the vertex shader
 *   #ov     Canvas 2D overlay: selected orbit ring, city pin, re-entry flares, break-up flash
 *
 * Positions are also computed on the CPU every few frames, even in WebGL mode, because
 * picking (click a dot), the city counts and the all-sky view need them.
 */
import { EARTH_RADIUS_KM as RE, DEG, TAU } from "../core/constants.js";
import {
  orbitPosition,
  fragmentElements,
  circularSpeed,
  periodSeconds,
  meanMotion,
  nodalPrecessionRate,
} from "../core/orbit.js";
import { makeCamera, project, siteFrame, earthAngle } from "../core/geometry.js";
import { G } from "../core/catalogue.js";
import { hitOdds, probAtLeastOne, formatOdds } from "../sim/risk.js";
import { fragmentLife } from "../sim/decay.js";
import { createGLRenderer, hexToRgb, SMALL_SLOT } from "../render/webgl.js";
import { createPointLayer, packRGBA, plotSquares, createPointList, pushPoint } from "../render/cpu.js";
import { CITIES } from "../data/cities.js";
import { formatSpeed, formatElapsed, lifetimeWords } from "./format.js";
import { state } from "./state.js";

const ZOOM_MIN = 0.15,
  ZOOM_MAX = 1.6;
const PITCH_LIMIT = 1.45;
const SIN10 = Math.sin(10 * DEG); // objects below 10° elevation don't count as "above" a city
const PICK_RADIUS_PX = 14;
const REENTRIES_PER_DAY = 3.3; // ESA: intact objects re-entering per day

/** Break-ups the visitor can trigger. */
export const BREAKUPS = [
  {
    h: 550,
    inc: 53,
    n: 1500,
    msg: "Two satellites just collided at 550 km. Watch the cloud smear along the orbit, then push time past 100k× to see it wrap the planet. At this height drag clears it in a few years.",
  },
  {
    h: 790,
    inc: 74,
    n: 2000,
    msg: "Re-run of 2009: Iridium 33 hit the dead Cosmos 2251 at 11.7 km/s, making about 2,300 tracked pieces. Many of them are still up 17 years later.",
  },
  {
    h: 865,
    inc: 98.6,
    n: 3000,
    msg: "Re-run of 2007: China destroyed its Fengyun-1C weather satellite with a missile, the worst debris event on record, over 3,500 tracked pieces. Most will orbit for decades.",
  },
];

/**
 * @param {object} world shared simulation data (catalogue, groups, sun, random sources...)
 * @param {object} hooks { onFrame(now, theta, end) } called after each globe frame
 */
export function createGlobe(world, hooks = {}) {
  const { cat, groups, sun, theta0, startTime, rng, gauss } = world;
  const $ = (id) => document.getElementById(id);
  const stage = $("stage"),
    cv = $("globe"),
    ctx = cv.getContext("2d"),
    glc = $("gl"),
    ovc = $("ov"),
    octx = ovc.getContext("2d");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- renderer selection ---------- */
  let glr = createGLRenderer(glc);
  if (!glr) glc.hidden = true;
  let glSlowStrikes = 0;

  let dprCap = 2,
    dpr = 1,
    W = 0,
    H = 0;
  function resize() {
    dpr = Math.min(dprCap, devicePixelRatio || 1);
    W = stage.clientWidth;
    H = stage.clientHeight;
    cv.width = W * dpr;
    cv.height = H * dpr;
  }
  new ResizeObserver(resize).observe(stage);
  resize();
  let globeVisible = true;
  new IntersectionObserver((es) => (globeVisible = es[0].isIntersecting)).observe(stage);

  const stars = Array.from({ length: 260 }, () => [rng(), rng(), rng() * 0.6 + 0.2]);

  /* ---------- toast ---------- */
  const toast = $("toast");
  let toastTimer = 0;
  function say(m) {
    toast.textContent = m;
    toast.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("on"), 9000);
  }

  /* ---------- layer chips ---------- */
  const layers = $("layers");
  layers.innerHTML = groups
    .map((g, i) =>
      g.hidden
        ? ""
        : `<button class="chip" aria-pressed="true" data-g="${i}"><i style="background:${g.col}"></i>${g.name}</button>`,
    )
    .join("");
  layers.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const g = groups[+b.dataset.g];
    g.on = !g.on;
    b.setAttribute("aria-pressed", g.on);
    if (g.id === "debris") groups[G.FRAG].on = g.on;
  });

  /* ---------- camera controls: drag, pinch, wheel, keys ---------- */
  let drag = null;
  const pointers = new Map();
  const clampZoom = (z) => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
  stage.addEventListener("pointerdown", (e) => {
    state.follow = false;
    if (e.target.closest("button,input,select")) return;
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    drag = { x: e.clientX, y: e.clientY, yaw: state.yaw, pitch: state.pitch };
  });
  stage.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 2) {
      // pinch: scale zoom by the change in finger distance
      const [p1, p2] = [...pointers.values()];
      const d = Math.hypot(p1[0] - p2[0], p1[1] - p2[1]);
      const other = [...pointers.entries()].find(([k]) => k !== e.pointerId)[1];
      const d0 = Math.hypot(prev[0] - other[0], prev[1] - other[1]);
      if (d0 > 0) state.zoomTarget = clampZoom((state.zoomTarget * d) / d0);
      return;
    }
    if (drag) {
      state.yaw = drag.yaw + (e.clientX - drag.x) * 0.006;
      state.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, drag.pitch + (e.clientY - drag.y) * 0.006));
    }
  });
  const release = (e) => {
    pointers.delete(e.pointerId);
    if (!pointers.size) drag = null;
  };
  stage.addEventListener("pointerup", release);
  stage.addEventListener("pointercancel", release);
  stage.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      state.zoomTarget = clampZoom(state.zoomTarget * Math.exp(-e.deltaY * 0.0012));
    },
    { passive: false },
  );
  stage.addEventListener("keydown", (e) => {
    if (e.target !== stage) return;
    const k = e.key;
    let used = true;
    if (k === "ArrowLeft") state.yaw -= 0.12;
    else if (k === "ArrowRight") state.yaw += 0.12;
    else if (k === "ArrowUp") state.pitch = Math.min(PITCH_LIMIT, state.pitch + 0.1);
    else if (k === "ArrowDown") state.pitch = Math.max(-PITCH_LIMIT, state.pitch - 0.1);
    else if (k === "+" || k === "=") state.zoomTarget = Math.min(ZOOM_MAX, state.zoomTarget * 1.2);
    else if (k === "-") state.zoomTarget = Math.max(ZOOM_MIN, state.zoomTarget / 1.2);
    else used = false;
    if (used) {
      e.preventDefault();
      state.follow = false;
    }
  });
  $("viewLow").onclick = () => (state.zoomTarget = 1);
  $("viewAll").onclick = () => (state.zoomTarget = 0.17);

  /* ---------- time warp (slider is log10 of the speed) ---------- */
  const spd = $("spd"),
    spdLabel = $("spdv");
  function setSpeedExp(v) {
    if (v !== undefined) spd.value = v;
    state.speed = 10 ** +spd.value;
    spdLabel.textContent = formatSpeed(state.speed);
  }
  spd.oninput = () => setSpeedExp();
  if (reduceMotion) spd.value = 0;
  setSpeedExp();

  /* ---------- extra layers ---------- */
  const smallBtn = $("small");
  if (!glr) smallBtn.hidden = true;
  smallBtn.onclick = () => {
    smallBtn.textContent = "Building 1.5 million fragments…";
    setTimeout(() => {
      glr.buildSmall(cat, world.base, G.DEBRIS, { rng, gauss });
      state.showSmall = !state.showSmall;
      smallBtn.classList.toggle("act", state.showSmall);
      smallBtn.textContent = state.showSmall ? "Hide untracked fragments" : "Show 1.5 million untracked fragments";
      if (state.showSmall)
        say(
          "ESA's models estimate about 1.5 million fragments between 1 and 10 cm: too small to track, big enough to destroy a satellite. Each faint pink dot is one, spread like the tracked debris they come from.",
        );
    }, 30);
  };
  const plansBtn = $("plans");
  plansBtn.onclick = () => {
    world.ensurePlans();
    state.plansOn = !state.plansOn;
    state.exactNext = true;
    plansBtn.classList.toggle("act", state.plansOn);
    plansBtn.textContent = state.plansOn ? "Back to today" : "Add every filed plan";
    if (state.plansOn)
      say(
        "Adding about 60,000 satellites that SpaceX, China's Guowang and Qianfan, and Amazon have filed for. Orbits are approximate. About 76,000 working satellites in all, four and a half times today.",
      );
  };
  /** Objects currently in play: plans live after the fragment ring buffer. */
  const activeEnd = () => (state.plansOn ? cat.count : Math.min(cat.count, world.plansStart));

  /* ---------- break-ups ---------- */
  for (const b of BREAKUPS) b.family = cat.beginFamily("Fragment from the break-up at " + b.h + " km you triggered");
  let fragNext = 0,
    flash = null;
  // when each fragment re-enters (sim seconds); drag pulls low clouds down within years
  const fragDie = new Float64Array(world.fragCap).fill(Infinity);
  function decayFragments() {
    let changed = false;
    for (let i = 0; i < world.fragCap; i++) {
      const idx = world.base + i;
      if (cat.group[idx] === G.FRAG && state.simT > fragDie[i]) {
        cat.group[idx] = G.NONE;
        fragDie[i] = Infinity;
        changed = true;
      }
    }
    if (changed) {
      state.exactNext = true;
      if (glr) glr.markDirty();
    }
  }
  let cam = makeCamera(state.yaw, state.pitch);

  function breakup(b) {
    const a = RE + b.h,
      inc = b.inc * DEG,
      ci = Math.cos(inc),
      si = Math.sin(inc);
    // choose the spot on this orbit that faces the viewer best (near screen centre)
    let raan = 0,
      u = 0,
      best = -9;
    for (let O = 0; O < 6.28; O += 0.1)
      for (let uu = 0; uu < 6.28; uu += 0.1) {
        const q = project(cam, orbitPosition(a, ci, si, O, uu));
        const score = q[2] - Math.abs(q[1]) * 0.6;
        if (score > best) {
          best = score;
          u = uu;
          raan = O;
        }
      }
    // fragments go into a ring buffer just after the base catalogue
    for (let k = 0; k < b.n; k++) {
      const idx = world.base + fragNext;
      fragDie[fragNext] = Infinity;
      if (idx >= cat.count) cat.count = idx + 1;
      const el = fragmentElements({ a, inc, raan, u }, { dvT: gauss() * 60, dvN: gauss() * 60, dvR: gauss() * 30 });
      cat.set(idx, G.FRAG, el.a, el.inc, el.raan, u, b.family);
      // rewind epoch so every fragment is exactly at the break point at the current simT
      cat.raan0[idx] = el.raan - cat.raanRate[idx] * state.simT;
      cat.u0[idx] = u - cat.n[idx] * state.simT;
      fragDie[fragNext] = state.simT + fragmentLife(el.a - RE, Math.random());
      fragNext = (fragNext + 1) % world.fragCap;
    }
    flash = { p: orbitPosition(a, ci, si, raan, u), t: performance.now() };
    state.exactNext = true;
    if (glr) glr.markDirty();
    say(b.msg);
    if (state.speed < 150) setSpeedExp(2.3);
  }
  document.querySelectorAll("[data-b]").forEach((el) => (el.onclick = () => breakup(BREAKUPS[+el.dataset.b])));

  /* ---------- city sky picker ---------- */
  const citySel = document.createElement("select");
  citySel.id = "city";
  citySel.className = "chip";
  citySel.setAttribute("aria-label", "Show the sky over a city");
  citySel.innerHTML = CITIES.map((c, i) => `<option value="${i}">${c[0]}</option>`).join("");
  const skyInfo = document.createElement("div");
  skyInfo.className = "skyinfo";
  skyInfo.hidden = true;
  document.querySelector(".hud.top").append(citySel);
  stage.append(skyInfo);
  citySel.onchange = () => {
    state.city = +citySel.value;
    state.follow = state.city > 0;
    skyInfo.hidden = !state.city;
    if (state.city) {
      state.zoomTarget = 1.25;
      selObj = -1;
      card.hidden = true;
    }
  };

  /* ---------- picking: click a dot to inspect it ---------- */
  const card = document.createElement("div");
  card.className = "card";
  card.hidden = true;
  stage.append(card);
  let selObj = -1,
    hovObj = -1,
    downXY = null;

  /** Nearest visible object to a screen point, or -1. Linear scan over cached screen coords. */
  function pick(mx, my) {
    let best = -1,
      bd = PICK_RADIUS_PX * PICK_RADIUS_PX;
    const end = activeEnd();
    for (let k = 0; k < end; k++) {
      if (SX[k] < 0) continue;
      const dx = SX[k] - mx,
        dy = SY[k] - my,
        d = dx * dx + dy * dy;
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    return best;
  }

  function describe(k) {
    const a = cat.a[k],
      h = a - RE,
      inc = Math.acos(cat.cosInc[k]) / DEG,
      per = periodSeconds(a) / 60,
      v = circularSpeed(a);
    const g = groups[cat.group[k]];
    const dead = cat.group[k] >= G.DEBRIS;
    const laps =
      per < 1440
        ? `${Math.round(per)} min a lap, ${(1440 / per).toFixed(1)} laps a day`
        : `one lap every ${(per / 60).toFixed(1)} h`;
    let risk = "";
    const odds = hitOdds(h, world.bins);
    if (odds)
      risk = `<span class="risk">A 10 m² satellite at this height that never dodged has these odds of a hit this year: ${formatOdds(probAtLeastOne(odds.tracked))} by tracked objects, ${formatOdds(probAtLeastOne(odds.untracked))} by untracked 1–10 cm fragments</span>`;
    return (
      `<b style="color:${g.col}">${cat.families[cat.family[k]]}</b>` +
      `<span>${Math.round(h).toLocaleString()} km up, ${inc.toFixed(1)}° inclination</span>` +
      `<span>${laps}</span>` +
      `<span>${v.toFixed(2)} km/s, ${Math.round(v * 3600).toLocaleString()} km/h</span>` +
      (dead ? `<span>Left alone it ${lifetimeWords(h)}</span>` : "") +
      risk
    );
  }
  stage.addEventListener("pointerdown", (e) => (downXY = [e.clientX, e.clientY]));
  stage.addEventListener("pointerup", (e) => {
    if (!downXY || e.target.closest("button,input,select")) return;
    const moved = Math.hypot(e.clientX - downXY[0], e.clientY - downXY[1]);
    downXY = null;
    if (moved > 6) return; // it was a drag, not a tap
    const r = stage.getBoundingClientRect();
    const k = pick(e.clientX - r.left, e.clientY - r.top);
    selObj = k;
    card.hidden = k < 0;
    if (k >= 0) card.innerHTML = describe(k);
  });
  stage.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || drag) return;
    const r = stage.getBoundingClientRect();
    hovObj = pick(e.clientX - r.left, e.clientY - r.top);
    stage.style.cursor = hovObj >= 0 ? "pointer" : "";
  });

  /* ---------- re-entry flares ---------- */
  let reentryAcc = 0.6,
    reentries = 0,
    firstFlare = true;
  const flares = [];
  function spawnFlare(now) {
    let best = null,
      bs = -9;
    for (let i = 0; i < 12; i++) {
      // try a dozen random orbits at 105 km and keep the one most facing the viewer
      const inc = (30 + rng() * 70) * DEG,
        O = rng() * TAU,
        u = rng() * TAU,
        a = RE + 105,
        q = project(cam, orbitPosition(a, Math.cos(inc), Math.sin(inc), O, u));
      if (q[2] > bs) {
        bs = q[2];
        best = { a, ci: Math.cos(inc), si: Math.sin(inc), O, u, t: now };
      }
    }
    flares.push(best);
    if (firstFlare && world.isTourIdle()) {
      firstFlare = false;
      say(
        "That streak was a dead satellite or rocket stage burning up as it fell back. ESA counts more than three intact objects re-entering every day.",
      );
    }
  }

  /* ---------- per-object scratch buffers ---------- */
  const CAP = cat.capacity;
  // screen coords of pickable objects (-1 = not pickable this frame)
  const SX = new Float32Array(CAP),
    SY = new Float32Array(CAP);
  // cached cos/sin of u and Ω, advanced incrementally between exact syncs
  const CU = new Float32Array(CAP),
    SU = new Float32Array(CAP),
    CO = new Float32Array(CAP),
    SO = new Float32Array(CAP);
  // inertial positions (km), shared with the all-sky view
  const PX = (world.px = new Float32Array(CAP)),
    PY = (world.py = new Float32Array(CAP)),
    PZ = (world.pz = new Float32Array(CAP));
  // CPU-mode point lists per group: front lit, front shadowed, behind limb, dimmed
  const BUF = groups.map(() => ({
    f: createPointList(CAP),
    s: createPointList(CAP),
    b: createPointList(CAP),
    d: createPointList(CAP),
  }));
  let layerBack = null,
    layerFront = null;
  let fcExact = 0,
    slowFrames = 0,
    last = performance.now();
  const clock = $("clock");
  const colors = new Float32Array(36);

  function groupColors() {
    groups.forEach((g, i) => {
      if (i >= SMALL_SLOT) return;
      const alpha = g.on ? (g.id === "debris" ? 0.8 : g.id === "frag" ? 1 : g.id === "none" ? 0 : 0.92) : 0;
      colors.set([...hexToRgb(g.col), alpha], i * 4);
    });
    colors.set([1, 0.42, 0.6, state.showSmall && groups[G.DEBRIS].on ? 0.12 : 0], SMALL_SLOT * 4);
    return colors;
  }

  /** Watch the frame rate and degrade gracefully: first drop pixel ratio, then WebGL. */
  function adaptQuality(dt) {
    if (dt > 0.034) slowFrames++;
    if (state.frame % 90 !== 0) return;
    if (slowFrames > 45) {
      if (dprCap > 1 && dpr > 1) {
        dprCap = 1;
        resize();
      } else if (glr && !state.showSmall && ++glSlowStrikes >= 2) {
        glr = null;
        glc.hidden = true;
        smallBtn.hidden = true;
      }
    } else glSlowStrikes = 0;
    slowFrames = 0;
  }

  /** Ease the camera toward the selected city so it sits under the viewer. */
  function cityVector(theta, dt) {
    if (!state.city) return null;
    const c = CITIES[state.city];
    const cc = siteFrame(c[1], c[2], theta).u;
    if (state.follow) {
      const ty = Math.atan2(-cc[0], -cc[1]),
        tp = Math.atan2(cc[2], Math.hypot(cc[0], cc[1]));
      let d = ty - state.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d)); // shortest way round
      const f = Math.min(1, dt * 3);
      state.yaw += d * f;
      state.pitch += (tp - state.pitch) * f;
    }
    return cc;
  }

  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    state.frame++;
    adaptQuality(dt);
    state.simT += dt * state.speed;
    if (state.frame % 10 === 0) decayFragments();
    state.zoom += (state.zoomTarget - state.zoom) * Math.min(1, dt * 6);
    const theta = earthAngle(theta0, state.simT);
    const cc = cityVector(theta, dt);
    cam = makeCamera(state.yaw, state.pitch);
    const { cy, sy, cp, sp } = cam;
    const S = ((Math.min(W, H) * (W < 700 ? 0.47 : 0.4) * state.zoom) / RE) * (1 / 1.1), // km -> CSS px
      cx = W / 2,
      cyy = H / 2,
      R = RE * S,
      R2 = RE * RE;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#cfe6ff";
    for (const s of stars) {
      ctx.globalAlpha = s[2] * 0.5;
      ctx.fillRect(s[0] * W, s[1] * H, 1, 1);
    }
    ctx.globalAlpha = 1;

    // In WebGL mode the CPU pass is only for picking/counting, so skip 2 of 3 frames
    // unless something needs exact positions right now.
    const cpuSkip =
      glr &&
      !state.skyVisible &&
      !cc &&
      state.frame % 3 !== 0 &&
      !state.exactNext &&
      Math.abs(state.simT - state.lastSim) * 0.00125 < 0.04;
    if (!cpuSkip) for (const b of BUF) b.f.n = b.s.n = b.b.n = b.d.n = 0;
    const band = { on: state.selBin >= 0, lo: state.selBin >= 0 ? 250 + state.selBin * 50 : 0, hi: 0 };
    band.hi = band.lo + 50 * state.selSpan;
    let visActive = 0,
      visDebris = 0;
    const s0 = sun[0],
      s2 = sun[2]; // sun[1] is 0 by construction
    const end = activeEnd();
    const dT = state.simT - state.lastSim;
    let exact = false;
    if (!cpuSkip) {
      state.lastSim = state.simT;
      // fastest LEO motion is n ≈ 0.00125 rad/s; past ~0.05 rad the Taylor step drifts
      exact = state.exactNext || Math.abs(dT) * 0.00125 > 0.05 || ++fcExact % 90 === 0;
      state.exactNext = false;
    }

    // Hot loop: kept inline and allocation-free on purpose; it runs ~50k-110k times a frame.
    for (let k = 0, kE = cpuSkip ? 0 : end; k < kE; k++) {
      SX[k] = -1;
      const g = cat.group[k];
      let cu, su, cO, sO;
      if (exact) {
        const u = cat.u0[k] + cat.n[k] * state.simT,
          O = cat.raan0[k] + cat.raanRate[k] * state.simT;
        cu = CU[k] = Math.cos(u);
        su = SU[k] = Math.sin(u);
        cO = CO[k] = Math.cos(O);
        sO = SO[k] = Math.sin(O);
      } else {
        // advance by small angles without trig (see rotateSmall in core/orbit.js)
        const d = cat.n[k] * dT,
          d2 = d * d,
          cd = 1 - d2 / 2,
          sd = d - (d2 * d) / 6;
        cu = CU[k] * cd - SU[k] * sd;
        su = SU[k] * cd + CU[k] * sd;
        CU[k] = cu;
        SU[k] = su;
        const e = cat.raanRate[k] * dT; // Ω moves so slowly that first order is plenty
        cO = CO[k] - SO[k] * e;
        sO = SO[k] + CO[k] * e;
        CO[k] = cO;
        SO[k] = sO;
      }
      if (!groups[g].on) continue;
      const a = cat.a[k],
        ci = cat.cosInc[k];
      const px = a * (cO * cu - sO * su * ci),
        py = a * (sO * cu + cO * su * ci),
        pz = a * su * cat.sinInc[k];
      PX[k] = px;
      PY[k] = py;
      PZ[k] = pz;
      if (!globeVisible) continue;
      const x = px * cy - py * sy,
        y = px * sy + py * cy,
        up = pz * cp + y * sp,
        tw = pz * sp - y * cp;
      const X = cx + x * S,
        Y = cyy - up * S;
      let inSky = true;
      if (cc) {
        const vx = px - RE * cc[0],
          vy = py - RE * cc[1],
          vz = pz - RE * cc[2];
        inSky = vx * cc[0] + vy * cc[1] + vz * cc[2] > SIN10 * Math.sqrt(vx * vx + vy * vy + vz * vz);
        if (inSky) groups[g].active ? visActive++ : visDebris++;
      }
      if (X < -2 || X > W + 2 || Y < -2 || Y > H + 2) continue;
      const B = BUF[g];
      if (tw < 0 && x * x + up * up < R2) continue; // behind the Earth
      if ((band.on && (a - RE < band.lo || a - RE >= band.hi)) || !inSky) {
        pushPoint(B.d, X, Y);
        continue;
      }
      SX[k] = X;
      SY[k] = Y;
      if (tw < 0) {
        pushPoint(B.b, X, Y);
        continue;
      }
      const d = px * s0 + pz * s2;
      if (d < 0 && a * a - d * d < R2) pushPoint(B.s, X, Y);
      else pushPoint(B.f, X, Y);
    }
    if (!globeVisible) {
      hooks.onFrame?.(now, theta, end);
      requestAnimationFrame(frame);
      return;
    }

    const size = state.zoom < 0.4 || state.plansOn ? 1 : state.zoom > 1.15 ? 1.6 : 1.2;
    if (glr)
      glr.draw({
        cat,
        end,
        t: state.simT,
        cam,
        scale: S,
        W,
        H,
        dpr,
        size,
        colors: groupColors(),
        band,
        city: cc,
        sun,
        showSmall: state.showSmall,
      });
    else {
      if (!layerBack || layerBack.w !== cv.width || layerBack.h !== cv.height) {
        layerBack = createPointLayer(cv.width, cv.height);
        layerFront = createPointLayer(cv.width, cv.height);
      }
      layerBack.u.fill(0);
      layerFront.u.fill(0);
      groups.forEach((g, i) => plotSquares(layerBack, BUF[i].b, size, packRGBA(g.col, 0.3), dpr));
      layerBack.x.putImageData(layerBack.id, 0, 0);
      ctx.drawImage(layerBack.c, 0, 0, W, H);
    }

    drawEarth(ctx, { cx, cy: cyy, R, S, theta, cam });

    if (!glr) {
      if (band.on || cc)
        groups.forEach((g, i) => plotSquares(layerFront, BUF[i].d, size, packRGBA(g.col, cc ? 0.12 : 0.08), dpr));
      groups.forEach((g, i) => plotSquares(layerFront, BUF[i].s, size, packRGBA(g.col, 0.25), dpr));
      groups.forEach((g, i) =>
        plotSquares(
          layerFront,
          BUF[i].f,
          g.id === "frag" ? size + 1.3 : cc || band.on ? size + 0.8 : size,
          packRGBA(g.col, g.id === "debris" ? 0.8 : g.id === "frag" ? 1 : 0.92),
          dpr,
        ),
      );
      layerFront.x.putImageData(layerFront.id, 0, 0);
      ctx.drawImage(layerFront.c, 0, 0, W, H);
    }

    drawOverlay(now, dt, { cx, cyy, S, R2, cc, visActive, visDebris });
    hooks.onFrame?.(now, theta, end);
    updateLabels();
    requestAnimationFrame(frame);
  }

  /** Earth disc, graticule, coastline dots and the night-side gradient (Canvas 2D). */
  function drawEarth(c, { cx, cy, R, S, theta, cam: cm }) {
    const sv = project(cm, sun);
    const glow = c.createRadialGradient(cx, cy, R * 0.98, cx, cy, R * 1.14);
    glow.addColorStop(0, "rgba(143,211,255,.35)");
    glow.addColorStop(1, "rgba(143,211,255,0)");
    c.fillStyle = glow;
    c.beginPath();
    c.arc(cx, cy, R * 1.14, 0, 7);
    c.fill();
    const lx = cx + sv[0] * R * 0.55,
      ly = cy - sv[1] * R * 0.55;
    const eg = c.createRadialGradient(lx, ly, R * 0.05, cx, cy, R);
    eg.addColorStop(0, "#2f7fb8");
    eg.addColorStop(0.55, "#123f68");
    eg.addColorStop(1, "#071a2d");
    c.fillStyle = eg;
    c.beginPath();
    c.arc(cx, cy, R, 0, 7);
    c.fill();

    // graticule: 12 meridians and 5 parallels, drawn only on the near side
    c.strokeStyle = "rgba(143,211,255,.14)";
    c.lineWidth = 1;
    c.beginPath();
    const polyline = (f) => {
      let pen = false;
      for (let t = 0; t <= 48; t++) {
        const q = project(cm, f(t / 48));
        if (q[2] < 0) {
          pen = false;
          continue;
        }
        const X = cx + q[0] * S,
          Y = cy - q[1] * S;
        pen ? c.lineTo(X, Y) : c.moveTo(X, Y);
        pen = true;
      }
    };
    const surface = (la, L) => [RE * Math.cos(la) * Math.cos(L), RE * Math.cos(la) * Math.sin(L), RE * Math.sin(la)];
    for (let m = 0; m < 12; m++) {
      const L = (m * Math.PI) / 6 + theta;
      polyline((s) => surface((s - 0.5) * Math.PI, L));
    }
    for (let lat = -60; lat <= 60; lat += 30) polyline((s) => surface(lat * DEG, s * TAU));
    c.stroke();

    // coastline dots, brighter on the day side and toward the disc centre
    const { land } = world;
    const ls = Math.max(1.5, R / 110);
    for (let i = 0; i < land.count; i++) {
      const L = land.lon[i] + theta,
        cl = land.cosLat[i];
      const px = RE * cl * Math.cos(L),
        py = RE * cl * Math.sin(L),
        pz = RE * land.sinLat[i];
      const x = px * cm.cy - py * cm.sy,
        y = px * cm.sy + py * cm.cy,
        up = pz * cm.cp + y * cm.sp,
        tw = pz * cm.sp - y * cm.cp;
      if (tw < 0) continue;
      const lit = (px * sun[0] + py * sun[1] + pz * sun[2]) / RE;
      c.globalAlpha = (0.22 + 0.78 * Math.max(0, lit)) * (0.4 + 0.6 * (tw / RE));
      c.fillStyle = lit > 0 ? "#d6f0ff" : "#6f9fc8";
      c.fillRect(cx + x * S - ls / 2, cy - up * S - ls / 2, ls, ls);
    }
    c.globalAlpha = 1;
    const ng = c.createLinearGradient(cx + sv[0] * R, cy - sv[1] * R, cx - sv[0] * R, cy + sv[1] * R);
    ng.addColorStop(0, "rgba(3,10,20,0)");
    ng.addColorStop(0.5, "rgba(3,10,20,.3)");
    ng.addColorStop(1, "rgba(3,10,20,.7)");
    c.fillStyle = ng;
    c.beginPath();
    c.arc(cx, cy, R, 0, 7);
    c.fill();
  }

  /** Gold ring and marker for the planned mission orbit (inertial frame, J2 drift included). */
  function drawMission(toScreen, R2) {
    const { h, inc, raan } = state.mission,
      a = RE + h,
      ci = Math.cos(inc * DEG),
      si = Math.sin(inc * DEG),
      O = raan + nodalPrecessionRate(a, ci) * state.simT,
      u0 = meanMotion(a) * state.simT;
    octx.strokeStyle = "#ffd479";
    octx.lineWidth = 2;
    for (let pass = 0; pass < 2; pass++) {
      octx.globalAlpha = pass ? 0.95 : 0.3;
      octx.beginPath();
      let pen = false;
      for (let t = 0; t <= 160; t++) {
        const q = project(cam, orbitPosition(a, ci, si, O, (t / 160) * TAU));
        const hidden = q[2] < 0 && q[0] * q[0] + q[1] * q[1] < R2;
        const want = pass ? q[2] >= 0 : !hidden && q[2] < 0;
        if (!want) {
          pen = false;
          continue;
        }
        const [X, Y] = toScreen(q);
        pen ? octx.lineTo(X, Y) : octx.moveTo(X, Y);
        pen = true;
      }
      octx.stroke();
    }
    const q = project(cam, orbitPosition(a, ci, si, O, u0));
    if (q[2] >= 0 || q[0] * q[0] + q[1] * q[1] >= R2) {
      const [X, Y] = toScreen(q);
      octx.globalAlpha = 1;
      octx.fillStyle = "#ffd479";
      octx.beginPath();
      octx.arc(X, Y, 4.5, 0, 7);
      octx.fill();
      octx.font = "600 12px system-ui, sans-serif";
      octx.fillText("your satellite", X + 9, Y - 7);
    }
    octx.globalAlpha = 1;
  }

  /** City pin, selected orbit ring, re-entry flares, break-up flash. */
  function drawOverlay(now, dt, { cx, cyy, S, R2, cc, visActive, visDebris }) {
    if (ovc.width !== cv.width || ovc.height !== cv.height) {
      ovc.width = cv.width;
      ovc.height = cv.height;
    }
    const toScreen = (q) => [cx + q[0] * S, cyy - q[1] * S];
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    octx.clearRect(0, 0, W, H);

    if (cc) {
      const q = project(cam, [cc[0] * RE, cc[1] * RE, cc[2] * RE]);
      if (q[2] > 0) {
        const [X, Y] = toScreen(q);
        octx.fillStyle = "#fff";
        octx.beginPath();
        octx.arc(X, Y, 4, 0, 7);
        octx.fill();
        octx.strokeStyle = "#fff";
        octx.globalAlpha = 0.6;
        octx.beginPath();
        octx.arc(X, Y, 9 + 3 * Math.sin(now / 300), 0, 7);
        octx.stroke();
        octx.globalAlpha = 1;
      }
      if (state.frame % 6 === 0)
        skyInfo.innerHTML = `<b>Above ${CITIES[state.city][0]} right now</b><span><em style="color:var(--sky)">${visActive.toLocaleString()}</em> working satellites and <em style="color:var(--pink)">${visDebris.toLocaleString()}</em> tracked pieces of junk more than 10° above the horizon</span>`;
    }

    // orbit ring: faint pass for the far side, bright pass for the near side
    const so = selObj >= 0 ? selObj : hovObj;
    if (so >= 0) {
      const a = cat.a[so],
        [O, u0] = cat.anglesAt(so, state.simT);
      octx.strokeStyle = groups[cat.group[so]].col;
      octx.lineWidth = 1.2;
      for (let pass = 0; pass < 2; pass++) {
        octx.globalAlpha = pass ? 0.9 : 0.25;
        octx.beginPath();
        let pen = false;
        for (let t = 0; t <= 128; t++) {
          const q = project(cam, orbitPosition(a, cat.cosInc[so], cat.sinInc[so], O, u0 + (t / 128) * TAU));
          const hidden = q[2] < 0 && q[0] * q[0] + q[1] * q[1] < R2;
          const want = pass ? q[2] >= 0 : !hidden && q[2] < 0;
          if (!want) {
            pen = false;
            continue;
          }
          const [X, Y] = toScreen(q);
          pen ? octx.lineTo(X, Y) : octx.moveTo(X, Y);
          pen = true;
        }
        octx.stroke();
      }
      octx.globalAlpha = 1;
      const [X, Y] = toScreen(project(cam, orbitPosition(a, cat.cosInc[so], cat.sinInc[so], O, u0)));
      octx.beginPath();
      octx.arc(X, Y, 6, 0, 7);
      octx.stroke();
      if (selObj >= 0 && !card.hidden) {
        card.style.left = Math.min(W - card.offsetWidth - 10, Math.max(10, X + 14)) + "px";
        card.style.top = Math.min(H - card.offsetHeight - 70, Math.max(60, Y - 20)) + "px";
      }
    }

    // the satellite planned in "Plan a mission": a gold ring with a moving marker
    if (state.mission) drawMission(toScreen, R2);

    // re-entries arrive at a steady average rate in simulated time
    reentryAcc += (dt * state.speed * REENTRIES_PER_DAY) / 86400;
    while (reentryAcc >= 1) {
      reentryAcc--;
      reentries++;
      if (globeVisible && state.speed < 3e4 && flares.length < 6) spawnFlare(now);
    }
    for (let i = flares.length - 1; i >= 0; i--) {
      const f = flares[i],
        age = (now - f.t) / 1000;
      if (age > 1.8) {
        flares.splice(i, 1);
        continue;
      }
      const p = project(cam, orbitPosition(f.a, f.ci, f.si, f.O, f.u + age * 0.02)),
        q = project(cam, orbitPosition(f.a, f.ci, f.si, f.O, f.u + age * 0.02 - 0.09));
      if (p[2] < 0) continue;
      const [X, Y] = toScreen(p),
        [X2, Y2] = toScreen(q);
      const al = Math.min(1, age * 4) * (1 - age / 1.8);
      const lg = octx.createLinearGradient(X2, Y2, X, Y);
      lg.addColorStop(0, "rgba(255,140,90,0)");
      lg.addColorStop(1, `rgba(255,220,180,${al})`);
      octx.strokeStyle = lg;
      octx.lineWidth = 3;
      octx.lineCap = "round";
      octx.beginPath();
      octx.moveTo(X2, Y2);
      octx.lineTo(X, Y);
      octx.stroke();
      const rg = octx.createRadialGradient(X, Y, 0, X, Y, 14);
      rg.addColorStop(0, `rgba(255,245,230,${al})`);
      rg.addColorStop(0.3, `rgba(255,170,110,${al * 0.6})`);
      rg.addColorStop(1, "rgba(255,120,80,0)");
      octx.fillStyle = rg;
      octx.beginPath();
      octx.arc(X, Y, 14, 0, 7);
      octx.fill();
    }

    if (flash) {
      const age = (now - flash.t) / 1000;
      if (age > 2.5) flash = null;
      else {
        const [X, Y] = toScreen(project(cam, flash.p));
        octx.strokeStyle = "#ff5c8a";
        octx.lineWidth = 2;
        octx.globalAlpha = 1 - age / 2.5;
        octx.beginPath();
        octx.arc(X, Y, 6 + age * 40, 0, 7);
        octx.stroke();
        octx.globalAlpha = 1;
      }
    }
  }

  /** Accessible description and the on-screen clock (throttled). */
  function updateLabels() {
    if (state.frame % 240 === 0) {
      let active = 0;
      for (let i = 0; i < G.DEBRIS; i++) active += BUF[i].f.n + BUF[i].s.n;
      const debris = BUF[G.DEBRIS].f.n + BUF[G.DEBRIS].s.n + BUF[G.FRAG].f.n;
      cv.setAttribute(
        "aria-label",
        `Globe of Earth seen from space, time running at ${formatSpeed(state.speed)}. On the side facing you: about ${active.toLocaleString()} working satellites and ${debris.toLocaleString()} pieces of debris.${state.plansOn ? " Filed plans are shown." : ""}`,
      );
    }
    if (state.frame % 10 === 0) {
      const d = new Date(startTime + state.simT * 1000);
      clock.textContent =
        d.toLocaleString(undefined, {
          day: "numeric",
          month: "short",
          year: state.simT > 2e7 ? "numeric" : undefined,
          hour: "2-digit",
          minute: "2-digit",
        }) +
        "  ·  " +
        formatElapsed(state.simT) +
        (reentries ? `  ·  ${reentries.toLocaleString()} burned up` : "");
    }
  }

  requestAnimationFrame(frame);

  return {
    say,
    breakup,
    setSpeedExp,
    hideToast: () => toast.classList.remove("on"),
    /** Reset the city view and selection (used when the tour starts). */
    resetView() {
      state.city = 0;
      citySel.value = 0;
      skyInfo.hidden = true;
      selObj = -1;
      card.hidden = true;
    },
    scrollIntoView: () => stage.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" }),
    reduceMotion,
    get usingWebGL() {
      return !!glr;
    },
  };
}
