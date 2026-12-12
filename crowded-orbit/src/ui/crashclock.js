/**
 * The CRASH Clock panel in the Dodging section: the published values, the same number
 * recomputed from this page's catalogue (today, and with every filed plan), and a
 * "Stop all steering" button that plays the wait out on the globe and sets off a
 * collision at a randomly drawn moment and height.
 */
import { crashClock, sampleFirstCollision, clockWords, PUBLISHED } from "../sim/crashclock.js";
import { altitudeCensus } from "../core/catalogue.js";
import { state } from "./state.js";

const MAX_DAYS = 164;

export function createCrashClock(world, globe) {
  const $ = (id) => document.getElementById(id);
  const bars = $("clockbars"),
    btn = $("noSteer"),
    status = $("noSteerStatus");
  const today = crashClock(world.bins);
  let plans = null; // computed lazily: populating 59k plans takes a moment

  function plansClock() {
    if (!plans) {
      world.ensurePlans();
      const extra = altitudeCensus(world.cat, world.cat.count, world.groups, { start: world.plansStart });
      plans = { bins: world.bins.map((b, k) => ({ lo: b.lo, a: b.a + extra[k].a, d: b.d + extra[k].d })) };
      plans.clock = crashClock(plans.bins);
    }
    return plans;
  }

  function row(label, days, cls = "") {
    const w = Math.max(0.4, (days / MAX_DAYS) * 100);
    return `<div class="cb"><span class="y">${label}</span><div class="t ${cls}" style="width:${w}%">${clockWords(days)}</div></div>`;
  }

  function render() {
    bars.innerHTML =
      PUBLISHED.map((p, i) => row(p.when, p.days, i ? "hot" : "")).join("") +
      row("This page, Dec 2026", today.tauDays, "hot mine") +
      (plans ? row("With every filed plan", plans.clock.tauDays, "hot mine") : "");
  }
  render();
  // compute the filed-plans line once the page has settled
  setTimeout(() => {
    plansClock();
    render();
  }, 2500);

  let run = null;
  const family = world.cat.beginFamily("Fragment from the collision after everyone stopped steering");

  function stop(msg) {
    run = null;
    btn.textContent = "Stop all steering";
    btn.classList.remove("act");
    if (msg) status.textContent = msg;
  }

  function tick() {
    if (!run) return;
    const days = (state.simT - run.t0) / 86400;
    status.textContent = `Nobody is steering: ${days.toFixed(1)} days so far.`;
    if (++run.frames % 20 === 0) globe.say(`Nobody is steering: ${clockWords(Math.max(days, 0.001))} so far.`);
    if (days >= run.hit.days) {
      globe.breakup({
        h: run.hit.h,
        inc: run.hit.h < 650 ? 53 : 98,
        n: 1500,
        family,
        msg: `Collision at ${run.hit.h} km after ${clockWords(run.hit.days)} with nobody steering. The wait is random: the clock gives the average, ${clockWords(run.clock.tauDays)}, and this run drew ${clockWords(run.hit.days)}.`,
      });
      globe.setSpeedExp(2.6);
      stop(
        `This run: a collision at ${run.hit.h} km after ${clockWords(run.hit.days)}. Press again for another roll of the dice.`,
      );
      return;
    }
    requestAnimationFrame(tick);
  }

  btn.addEventListener("click", () => {
    if (run) return stop("Steering is back on.");
    const src = state.plansOn ? plansClock() : { bins: world.bins, clock: today };
    const hit = sampleFirstCollision(src.clock, src.bins, Math.random);
    run = { t0: state.simT, hit, clock: src.clock, frames: 0 };
    // play the expected wait in about 12 seconds
    const speed = Math.min(1e6, Math.max(200, (src.clock.tauDays * 86400) / 12));
    globe.setSpeedExp(Math.log10(speed));
    globe.say(
      `Every operator just stopped steering${state.plansOn ? ", with every filed plan flying" : ""}. A collision is expected in about ${clockWords(src.clock.tauDays)} on average. Watch the clock.`,
    );
    globe.scrollIntoView();
    btn.textContent = "Turn steering back on";
    btn.classList.add("act");
    requestAnimationFrame(tick);
  });
}
