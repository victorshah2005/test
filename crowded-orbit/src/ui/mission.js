/**
 * "Plan a mission" panel: pick a height, size, mission length and whether the
 * satellite can steer itself down; see what it faces and what it leaves behind.
 * "Show it on the globe" draws the orbit in gold over the live catalogue.
 */
import { missionReport, SIZES, HORIZON_YEARS } from "../sim/mission.js";
import { probAtLeastOne, formatOdds } from "../sim/risk.js";
import { state } from "./state.js";
import { EARTH_RADIUS_KM as RE, DEG, TAU } from "../core/constants.js";
import { orbitPosition, nodalPrecessionRate } from "../core/orbit.js";
import { makeCamera, project } from "../core/geometry.js";

/**
 * Node angle that shows the ring tilted about 60° to the current camera. Face-on, a
 * low orbit is just a circle hugging the limb; edge-on, a line. The projected area of
 * a tilted circle is πa²·|cos θ|, so aim for half the full area (shoelace formula over
 * 24 candidate rings).
 */
export function tiltedRaan(h, inc, yaw, pitch, simT = 0) {
  const cam = makeCamera(yaw, pitch),
    a = RE + h,
    ci = Math.cos(inc * DEG),
    si = Math.sin(inc * DEG);
  let best = 0,
    bestErr = Infinity;
  for (let k = 0; k < 24; k++) {
    const O = (k / 24) * TAU;
    let area = 0,
      prev = null;
    for (let t = 0; t <= 48; t++) {
      const q = project(cam, orbitPosition(a, ci, si, O, (t / 48) * TAU));
      if (prev) area += prev[0] * q[1] - q[0] * prev[1];
      prev = q;
    }
    const err = Math.abs(Math.abs(area) / (2 * Math.PI * a * a) - 0.5);
    if (err < bestErr) [best, bestErr] = [O, err];
  }
  return best - nodalPrecessionRate(a, ci) * simT;
}

const TILTS = [
  { name: "Sun-synchronous", inc: null },
  { name: "Like the ISS (51.6°)", inc: 51.6 },
  { name: "Like Starlink (53°)", inc: 53 },
  { name: "Polar (90°)", inc: 90 },
  { name: "Over the equator (0°)", inc: 0 },
];

/** "3 months", "7 years", "about 420 years", "more than 1,000 years". */
export function yearsWords(y) {
  if (y < 1) return `${Math.max(1, Math.round(y * 12))} month${Math.round(y * 12) > 1 ? "s" : ""}`;
  if (y < 20) return `${Math.round(y)} year${Math.round(y) > 1 ? "s" : ""}`;
  if (y < 1000) return `about ${(Math.round(y / 10) * 10).toLocaleString("en-US")} years`;
  return "more than 1,000 years";
}

/** Odds of at least one event from a Poisson rate, worded. */
const odds = (rate) => (rate <= 0 ? "none" : formatOdds(probAtLeastOne(rate)));

export function createMission(globe, bins) {
  const $ = (id) => document.getElementById(id);
  const inH = $("mH"),
    inY = $("mY"),
    inSize = $("mSize"),
    inTilt = $("mTilt"),
    inThr = $("mThr"),
    out = $("mOut"),
    btn = $("mShow");
  inSize.innerHTML = SIZES.map((s, i) => `<option value="${i}">${s.name}, ${s.mass} kg</option>`).join("");
  inSize.value = 1;
  inTilt.innerHTML = TILTS.map((t, i) => `<option value="${i}">${t.name}</option>`).join("");

  let last = null;
  function read() {
    const h = +inH.value,
      years = +inY.value,
      size = SIZES[+inSize.value],
      thrusters = inThr.checked;
    const r = missionReport({ h, years, size, thrusters }, bins);
    const tilt = TILTS[+inTilt.value];
    const inc = tilt.inc ?? r.sso;
    return { h, years, size, thrusters, r, inc };
  }

  function render() {
    const m = (last = read());
    const { h, years, thrusters, r, inc } = m;
    $("vH").textContent = `${h.toLocaleString()} km`;
    $("vY").textContent = `${years} year${years > 1 ? "s" : ""}`;
    const rule =
      r.rule === "five"
        ? `<em class="ok">Meets the FCC 5-year rule</em>`
        : r.rule === "twentyfive"
          ? `<em class="meh">Fails the 5-year rule</em> (meets only the old 25-year guideline)`
          : `<em class="bad">Fails both rules</em>`;
    const disposalLine = thrusters
      ? `At the end it fires one burn of <b>${Math.round(r.deltaV)} m/s</b> to drop its low point to 250 km, and drag pulls it down within weeks. That takes about <b>${r.propellant.chemical < 10 ? r.propellant.chemical.toFixed(1) : Math.round(r.propellant.chemical)} kg</b> of chemical propellant, or ${r.propellant.electric < 10 ? r.propellant.electric.toFixed(1) : Math.round(r.propellant.electric)} kg with an electric thruster.`
      : `With no way to steer, it stays up until drag brings it down: <b>${yearsWords(r.decayYears)}</b> from ${h.toLocaleString()} km.`;
    const early = r.fallsEarly
      ? `<p class="warn">Without thrusters it would fall out of the sky in ${yearsWords(r.decayYears)}, before its ${years}-year mission ends. Real satellites this low burn fuel to stay up.</p>`
      : "";
    out.innerHTML =
      `<div class="mgrid">` +
      tile(
        `${r.periodMin.toFixed(1)} min`,
        `per lap, ${r.lapsPerDay.toFixed(1)} laps a day at ${r.speedKms.toFixed(2)} km/s`,
      ) +
      tile(
        `${inc.toFixed(1)}°`,
        TILTS[+inTilt.value].inc == null
          ? `the tilt that makes its orbit turn with the Sun, so it passes over at the same local time every day`
          : r.sso
            ? `tilt; a sun-synchronous orbit here would need ${r.sso.toFixed(1)}°`
            : "tilt",
      ) +
      tile(
        `${Math.round(r.dodgesPerYear)}`,
        thrusters
          ? `dodges a year if it steered as carefully as Starlink does`
          : `close calls a year that would make Starlink dodge; with no thrusters it can only hope`,
      ) +
      tile(
        odds(r.hits.undodgeable),
        `chance it is hit by something it can't dodge: untracked fragments while working${thrusters ? "" : ", then anything at all while it drifts down dead"}`,
      ) +
      `</div>` +
      early +
      `<p>${disposalLine} ${rule}.</p>` +
      (thrusters
        ? ""
        : `<p class="note">Most of that risk comes after the mission, when it is just another hulk: ${odds(r.hits.afterMission)} chance of a hit during the drift down alone. A hit on a dead satellite is how new debris clouds start${r.decayYears > HORIZON_YEARS ? `; odds are counted for the first ${HORIZON_YEARS} years only` : ""}.</p>`);
    btn.textContent = state.mission ? "Update the gold orbit on the globe" : "Show this orbit on the globe";
    if (state.mission) show(false);
  }

  function tile(big, small) {
    return `<div><b>${big}</b><span>${small}</span></div>`;
  }

  function show(scroll = true) {
    const { h, inc } = last;
    const raan = scroll || !state.mission ? tiltedRaan(h, inc, state.yaw, state.pitch, state.simT) : state.mission.raan;
    state.mission = { h, inc, raan };
    if (scroll) globe.scrollIntoView();
  }

  for (const i of [inH, inY, inSize, inTilt, inThr]) i.addEventListener("input", render);
  btn.addEventListener("click", () => {
    show();
    render();
  });
  render();
  return { render };
}
