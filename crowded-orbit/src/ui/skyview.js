/**
 * "Look up": an all-sky fisheye view from a city, drawn as a long exposure.
 *
 * Each frame, objects above the horizon are plotted at (azimuth, elevation) onto a
 * trail canvas that slowly fades (destination-out), so moving satellites leave
 * streaks the way they do on a real long-exposure photo. Objects in Earth's shadow
 * are invisible to the eye, which is why satellites crowd the sky at dusk and dawn.
 */
import { EARTH_RADIUS_KM as RE } from "../core/constants.js";
import { siteFrame, sunElevationDeg, earthAngle } from "../core/geometry.js";
import { CITIES, guessHomeCity } from "../data/cities.js";
import { state } from "./state.js";

/** Elevation -> radius on an equidistant fisheye: zenith at the centre, horizon at the edge. */
export const fisheyeRadius = (el, r) => r * (1 - el / (Math.PI / 2));

export function createSkyView(world, globe) {
  const { cat, groups, sun, theta0, startTime, rng } = world;
  const $ = (id) => document.getElementById(id);
  const cv = $("sky"),
    sx = cv.getContext("2d"),
    citySel = $("skyCity"),
    stat = $("skyStat");
  const trail = document.createElement("canvas"),
    tx = trail.getContext("2d");
  let size = 0,
    dpr = 1,
    showShadow = false,
    city = 4;
  new IntersectionObserver((es) => (state.skyVisible = es[0].isIntersecting)).observe(cv);
  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1);
    size = cv.clientWidth;
    cv.width = trail.width = size * dpr;
    cv.height = trail.height = size * dpr;
  }
  new ResizeObserver(resize).observe(cv);
  resize();

  citySel.innerHTML = CITIES.slice(1)
    .map((c, i) => `<option value="${i + 1}">${c[0]}</option>`)
    .join("");
  city = guessHomeCity(new Date().getTimezoneOffset());
  citySel.value = city;
  const clearTrails = () => tx.clearRect(0, 0, trail.width, trail.height);
  citySel.onchange = () => {
    city = +citySel.value;
    clearTrails();
  };
  $("skyShadow").onchange = (e) => (showShadow = e.target.checked);

  // 8 alpha steps per colour, prebuilt so the loop doesn't create strings
  const palette = [
    [235, 245, 255], // working satellite
    [255, 150, 180], // debris
    [120, 150, 190], // in shadow
  ].map((c) => Array.from({ length: 8 }, (_, q) => `rgba(${c},${q / 7})`));
  const skyStars = Array.from({ length: 520 }, () => [rng() * 6.283, Math.asin(rng()), rng() ** 3]);

  const frameAt = (t) => {
    const c = CITIES[city];
    return siteFrame(c[1], c[2], earthAngle(theta0, t));
  };
  const sunEl = (t) => sunElevationDeg(frameAt(t), sun);

  /**
   * Jump simulated time to the next dusk / dawn (Sun crossing −9°) or the darkest
   * moment in the next 12 h, by stepping forward in 2-minute increments.
   */
  function jump(kind) {
    const t0 = state.simT;
    let prev = sunEl(t0),
      best = t0,
      bestV = 99;
    for (let i = 1; i <= 26 * 30; i++) {
      const t = t0 + i * 120,
        v = sunEl(t);
      if (kind === "dusk" && prev >= -9 && v < -9) {
        best = t;
        break;
      }
      if (kind === "dawn" && prev <= -9 && v > -9) {
        best = t - 1800;
        break;
      }
      if (kind === "mid" && i <= 12 * 30 * 2 && v < bestV) {
        bestV = v;
        best = t;
      }
      prev = v;
    }
    state.simT = best;
    state.lastSim = best;
    state.exactNext = true;
    globe.setSpeedExp(1.78);
    clearTrails();
  }
  document.querySelectorAll("[data-j]").forEach((b) => (b.onclick = () => jump(b.dataset.j)));

  /** Called by the globe after it has refreshed world.px/py/pz. */
  function draw(now, theta, end) {
    if (!state.skyVisible || !size) return;
    const f = frameAt(state.simT),
      U = f.u,
      E = f.e,
      N = f.n,
      ox = RE * U[0],
      oy = RE * U[1],
      oz = RE * U[2];
    const se = sunElevationDeg(f, sun);
    const w = size * dpr,
      c = w / 2,
      r = c * 0.96;
    // fade old trails a little each frame
    tx.globalCompositeOperation = "destination-out";
    tx.fillStyle = "rgba(0,0,0,.05)";
    tx.fillRect(0, 0, w, w);
    tx.globalCompositeOperation = "source-over";
    const day = Math.max(0, Math.min(1, (se + 12) / 14)); // 0 dark .. 1 bright
    let lit = 0,
      dark = 0,
      litWorking = 0;
    const R2 = RE * RE,
      dot = Math.max(1.5, dpr * 1.3);
    const { px: PX, py: PY, pz: PZ } = world;
    for (let k = 0; k < end; k++) {
      const g = cat.group[k];
      if (!groups[g].on || cat.a[k] - RE > 40000) continue;
      const px = PX[k],
        py = PY[k],
        pz = PZ[k],
        vx = px - ox,
        vy = py - oy,
        vz = pz - oz;
      const vu = vx * U[0] + vy * U[1] + vz * U[2];
      if (vu <= 0) continue; // below the horizon
      const range = Math.sqrt(vx * vx + vy * vy + vz * vz),
        el = Math.asin(vu / range);
      const d = px * sun[0] + py * sun[1] + pz * sun[2],
        shadowed = d < 0 && px * px + py * py + pz * pz - d * d < R2;
      if (shadowed) dark++;
      else {
        lit++;
        if (groups[g].active) litWorking++;
      }
      if (shadowed && !showShadow) continue;
      const az = Math.atan2(vx * E[0] + vy * E[1] + vz * E[2], vx * N[0] + vy * N[1] + vz * N[2]);
      const rr = fisheyeRadius(el, r),
        X = c - rr * Math.sin(az), // east on the left: we are looking up
        Y = c - rr * Math.cos(az);
      // brightness falls with the square of distance (inverse-square law)
      let al = Math.min(1, (900 / range) ** 2) * (groups[g].active ? 1 : 0.55);
      if (shadowed) al = Math.min(al, 0.3);
      const q = Math.min(7, Math.round(al * 7));
      if (q < 1) continue;
      tx.fillStyle = (shadowed ? palette[2] : groups[g].active ? palette[0] : palette[1])[q];
      tx.fillRect(X - dot / 2, Y - dot / 2, dot, dot);
    }

    // compose: sky gradient, stars, trails, rings, labels
    sx.setTransform(1, 0, 0, 1, 0, 0);
    sx.clearRect(0, 0, w, w);
    const top = day > 0.6 ? "#3b7fc4" : day > 0.25 ? "#123d6e" : "#040b18",
      hor = day > 0.6 ? "#9fd0f5" : day > 0.15 ? "#e98b6d" : "#0b2440";
    const gr = sx.createRadialGradient(c, c, 0, c, c, r);
    gr.addColorStop(0, top);
    gr.addColorStop(0.75, top);
    gr.addColorStop(1, hor);
    sx.fillStyle = gr;
    sx.beginPath();
    sx.arc(c, c, r, 0, 7);
    sx.fill();
    sx.save();
    sx.beginPath();
    sx.arc(c, c, r, 0, 7);
    sx.clip();
    sx.fillStyle = "#fff";
    const starAlpha = Math.max(0, 1 - day * 1.6);
    if (starAlpha > 0)
      for (const s of skyStars) {
        const rr = fisheyeRadius(s[1], r),
          a = s[0] + theta;
        sx.globalAlpha = starAlpha * (0.25 + 0.75 * s[2]);
        const z = (s[2] > 0.8 ? 2 : 1) * dpr;
        sx.fillRect(c - rr * Math.sin(a) - z / 2, c - rr * Math.cos(a) - z / 2, z, z);
      }
    sx.globalAlpha = Math.max(0.15, 1 - day * 0.9);
    sx.drawImage(trail, 0, 0);
    sx.globalAlpha = 1;
    sx.strokeStyle = "rgba(143,211,255,.18)";
    sx.lineWidth = dpr;
    for (const q of [1 / 3, 2 / 3]) {
      sx.beginPath();
      sx.arc(c, c, r * q, 0, 7);
      sx.stroke();
    }
    sx.restore();
    sx.strokeStyle = "rgba(143,211,255,.5)";
    sx.beginPath();
    sx.arc(c, c, r, 0, 7);
    sx.stroke();
    sx.fillStyle = "#a9bfd6";
    sx.font = `${13 * dpr}px "Hanken Grotesk",sans-serif`;
    sx.textAlign = "center";
    sx.textBaseline = "middle";
    [
      ["N", c, c - r + 14 * dpr],
      ["S", c, c + r - 14 * dpr],
      ["E", c - r + 14 * dpr, c],
      ["W", c + r - 14 * dpr, c],
    ].forEach(([t, x, y]) => sx.fillText(t, x, y));
    sx.fillText("30°", c + 4 * dpr, c - (r * 2) / 3 + 10 * dpr);
    sx.fillText("60°", c + 4 * dpr, c - r / 3 + 10 * dpr);

    if (state.frame % 8 === 0) {
      const d = new Date(startTime + state.simT * 1000);
      const status =
        se > 0
          ? "Daytime: the Sun washes satellites out."
          : se > -6
            ? "Twilight: the sky is darkening while satellites overhead are still in sunlight. The worst time for telescopes."
            : se > -18
              ? "Night, with satellites still catching sunlight high above."
              : "Deep night: most low satellites are in Earth's shadow, but higher ones still shine.";
      stat.innerHTML = `<b>${CITIES[city][0]}, ${d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC</b><span>Sun ${Math.abs(se).toFixed(0)}° ${se < 0 ? "below" : "above"} the horizon. ${status}</span><span class="row2"><em style="color:#fff">${lit.toLocaleString()}</em> sunlit objects above the horizon, ${litWorking.toLocaleString()} of them working satellites</span><span class="row2"><em style="color:var(--mute)">${dark.toLocaleString()}</em> more in Earth's shadow, invisible</span>`;
    }
  }

  return { draw, jump };
}
