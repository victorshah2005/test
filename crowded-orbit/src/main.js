/**
 * Entry point: build the world (catalogue, sun, coastlines), then wire up each panel.
 *
 *   core/   pure maths, no DOM: orbits, geometry, catalogue, random numbers
 *   sim/    pure models, no DOM: Kessler shell model, Monte Carlo, collision odds
 *   render/ WebGL and CPU point renderers
 *   ui/     DOM + canvas panels that read and write the shared state
 */
import "./styles.css";
import { mulberry32, gaussian } from "./core/rng.js";
import {
  createCatalogue,
  createGroups,
  populateToday,
  populateFiledPlans,
  altitudeCensus,
  decodeLand,
  G,
} from "./core/catalogue.js";
import { sunDirection, earthAngleAt } from "./core/geometry.js";
import { LAND_POINTS } from "./data/land.js";
import { createGlobe } from "./ui/globe.js";
import { createSkyView } from "./ui/skyview.js";
import { createTour } from "./ui/tour.js";
import { createCensus } from "./ui/census.js";
import { renderHistory, startDodgeCounter } from "./ui/history.js";
import { createSandbox } from "./ui/sandbox.js";
import { createMission } from "./ui/mission.js";
import { createCrashClock } from "./ui/crashclock.js";
import { state } from "./ui/state.js";

const SEED = 20261212;
const CAPACITY = 130000; // today (~47k) + fragment ring buffer + filed plans (~59k)
const FRAGMENT_CAPACITY = 6000;

const rng = mulberry32(SEED);
const gauss = gaussian(rng);
const groups = createGroups();
const cat = createCatalogue(CAPACITY, { rng, gauss });
populateToday(cat);
const base = cat.count;
// reserve a ring buffer of slots for break-up fragments, then plans go after it
for (let k = base; k < base + FRAGMENT_CAPACITY; k++) cat.group[k] = G.NONE;
const plansStart = base + FRAGMENT_CAPACITY;
let plansMade = false;

const startDate = new Date();
let tour = null;
const world = {
  cat,
  groups,
  rng,
  gauss,
  base,
  fragCap: FRAGMENT_CAPACITY,
  plansStart,
  bins: altitudeCensus(cat, base, groups),
  land: decodeLand(LAND_POINTS),
  sun: sunDirection(),
  startTime: startDate.getTime(),
  theta0: earthAngleAt(startDate),
  ensurePlans() {
    if (plansMade) return;
    plansMade = true;
    cat.count = plansStart;
    populateFiledPlans(cat);
  },
  isTourIdle: () => !tour || tour.isIdle(),
};

let sky = null;
const globe = createGlobe(world, { onFrame: (now, theta, end) => sky?.draw(now, theta, end) });
sky = createSkyView(world, globe);
const census = createCensus(world.bins, globe);
tour = createTour(globe, census);
renderHistory();
startDodgeCounter();
createMission(globe, world.bins);
createCrashClock(world, globe);
createSandbox({ reduceMotion: globe.reduceMotion });

// handy for poking around in devtools
window.__orbit = { state, world, globe };
