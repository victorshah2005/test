# Crowded orbit

**An interactive simulator of low Earth orbit: ~47,000 satellites and debris objects propagated live on the GPU, a city-sky view, break-up physics, and a 200-year Kessler syndrome model.**

[![Crowded orbit CI](https://github.com/victorshah2005/test/actions/workflows/crowded-orbit-ci.yml/badge.svg)](https://github.com/victorshah2005/test/actions/workflows/crowded-orbit-ci.yml)

**Live demo:** https://victorshah2005.github.io/test/crowded-orbit/

![A satellite collision at 550 km: the fragment cloud smears along the orbit, then wraps the planet as time speeds up](docs/breakup.gif)

## What it does

- **Globe of every tracked object.** About 17,000 working satellites and 30,000 pieces of debris, built from public counts per constellation and debris family, orbiting in real time. Drag, pinch or use the arrow keys; speed time up to 2 million×.
- **Tap any dot** to see what it is, its orbit ring, period, speed, how long it would stay up, and its yearly odds of being hit.
- **Break something.** Trigger a collision (or replay 2007 Fengyun-1C and 2009 Iridium–Cosmos) and watch the cloud spread into a ring and then, through J2 precession, a shell around the planet. Each fragment gets its own drag lifetime, so a cloud at 550 km thins out and falls back within years while one at 865 km lingers.
- **Your sky.** Pick a city to see what is overhead right now, or open the all-sky "long exposure" view to see why dusk and dawn are the worst times for telescopes.
- **Show the future.** Add every filed megaconstellation (+59,000 satellites) or ESA's 1.5 million untracked 1–10 cm fragments.
- **Stop all steering.** The CRASH Clock (Thiele et al. 2025) recomputed from this page's catalogue with the paper's 10-5-10 cross-sections: 2.9 days against the published 2.5 days for May 2026, and about 6 hours with every filed plan. One button plays the wait out on the globe and sets off a collision at an exponentially drawn time, in a shell drawn by its share of the rate.
- **Plan your own satellite.** Pick a height, size, mission length and whether it has thrusters. It computes the sun-synchronous tilt from J2, dodges per year, the odds of a hit it can't dodge (including the dead drift down), natural decay time, the deorbit burn and propellant from the rocket equation, checks the FCC 5-year rule, and draws the orbit in gold on the globe.
- **Play 200 years forward.** A shell model of the Kessler syndrome with launch rate, disposal, collision avoidance, debris removal and solar activity sliders, plus a 30-run Monte Carlo uncertainty band and a "what would it take?" solver (both in a Web Worker) that bisects for the disposal rate or tow-truck count that holds the junk population steady.

| Globe                    | Fragment shell after 120 days             |
| ------------------------ | ----------------------------------------- |
| ![Globe](docs/globe.jpg) | ![Break-up shell](docs/breakup-shell.jpg) |
| **Sky over Tokyo**       | **All-sky view at dusk**                  |
| ![City](docs/city.jpg)   | ![Sky](docs/sky.jpg)                      |

![Kessler sandbox](docs/sandbox.jpg)

## Quick start

```bash
cd crowded-orbit
npm install
npm run dev        # http://localhost:5173 with hot reload
npm test           # 111 unit tests (Vitest)
npm run build      # dist/index.html, one self-contained ~112 KB file
```

Node 20 or newer. `npm run lint`, `npm run format` and `npm run coverage` do what they say.

## Architecture

```mermaid
flowchart LR
  subgraph data["data/ (static)"]
    land[land.js<br/>packed coastline]
    hist[history.js · cities.js]
  end
  subgraph core["core/ (pure maths, no DOM)"]
    rng[rng.js<br/>seeded PRNG]
    orbit[orbit.js<br/>Kepler + J2]
    geo[geometry.js<br/>camera, shadow, sky]
    cat[catalogue.js<br/>struct-of-arrays]
  end
  subgraph sim["sim/ (pure models, no DOM)"]
    kes[kessler.js<br/>shell model]
    ens[ensemble.js<br/>Monte Carlo]
    risk[risk.js<br/>hit odds]
  end
  subgraph render["render/"]
    gl[webgl.js + shaders.js<br/>GPU propagation]
    cpu[cpu.js<br/>ImageData fallback]
  end
  subgraph ui["ui/ (DOM + canvas)"]
    globe[globe.js<br/>frame loop, picking]
    sky[skyview.js]
    tour[tour.js · census.js]
    sandbox[sandbox.js]
    state[(state.js)]
  end
  main[main.js] --> cat & globe & sky & tour & sandbox
  rng --> cat
  orbit --> cat & globe
  geo --> globe & sky
  land --> main
  cat --> globe
  globe --> gl & cpu
  globe -- onFrame --> sky
  risk --> globe
  kes --> ens --> sandbox
  globe & sky & tour --- state
```

```
crowded-orbit/
├── index.html            page markup (copy, sections, sources)
├── src/
│   ├── main.js           builds the world and wires the panels together
│   ├── core/             orbital mechanics, geometry, catalogue, RNG — pure and unit-tested
│   ├── sim/              Kessler shell model, Monte Carlo, collision odds — pure and unit-tested
│   ├── render/           WebGL vertex-shader renderer and CPU fallback
│   ├── ui/               globe, sky view, tour, census, sandbox, shared state
│   └── data/             coastline points, history, cities
├── test/                 Vitest specs for core/, sim/ and the formatters
├── scripts/screenshots.mjs  regenerates docs/ images with Playwright
└── LEARNING.md           how every subsystem works, interview prep, exercises
```

The rule that shapes the layout: **`core/` and `sim/` never touch the DOM**, so everything with real maths in it runs in Node and is tested. `ui/` is the thin layer that reads and writes one shared `state` object and draws.

## Key technical decisions

| Decision                                          | Why                                                                                                                                          | Trade-off                                                                              |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| **Propagate orbits in the WebGL vertex shader**   | ~100k objects (1.6M with fragments) × 60 fps is too much trig for one CPU thread; the GPU does each point in parallel.                       | The orbit maths lives twice (JS and GLSL). A test checks the shader's constants match. |
| **Struct-of-arrays catalogue in `Float32Array`s** | Compact, cache-friendly, no GC pauses, and uploads straight to a GPU buffer.                                                                 | Less readable than an array of objects; you index by number.                           |
| **Circular orbits + J2 only**                     | Captures what matters visually (shells, planes, precession that turns a ring into a shell) with a closed-form position.                      | No eccentricity, drag decay or SGP4; individual dots are illustrative, not real TLEs.  |
| **Incremental rotation between exact syncs**      | On the CPU path, advancing cos/sin by a small-angle Taylor step avoids 4 trig calls per object per frame.                                    | Error grows as O(Δθ⁴); exact trig every 90 frames or after big time jumps.             |
| **Rebase GPU time every 4×10⁵ s**                 | float32 has ~7 significant digits; `n·t` at large `t` would make dots jitter.                                                                | One buffer re-upload every few simulated days.                                         |
| **Automatic quality fallback**                    | Measures frame time: first drops device-pixel-ratio, then falls back from WebGL to an ImageData renderer.                                    | Two renderers to maintain.                                                             |
| **Seeded PRNG everywhere**                        | Same sky every load; tests can assert exact numbers; Monte Carlo runs are reproducible.                                                      | None worth mentioning.                                                                 |
| **Shell model for the 200-year sandbox**          | Kinetic-gas collision rates per 50 km shell are the standard first-order approach (NASA/ESA source-sink models) and run 200 years in ~20 ms. | Ignores inclination, object size spectrum and orbital eccentricity.                    |
| **Heavy sandbox jobs in a Web Worker**            | 30 stochastic runs and the clean-up solver never block the globe; the worker is inlined, so the build is still one file.                     | Falls back to `setTimeout` chunks where workers are blocked.                           |
| **Single-file build** (`vite-plugin-singlefile`)  | One HTML file can be hosted anywhere or opened from disk.                                                                                    | No code-splitting; the whole app is ~44 KB gzipped, so it doesn't matter.              |

Each of these is explained properly, with the maths, in [LEARNING.md](LEARNING.md).

## Testing

`npm test` runs 78 unit tests over the physics and models, for example:

- Kepler's third law: the ISS period at 420 km is 92.8 minutes, geostationary orbit is one sidereal day.
- J2: polar orbits don't precess; a 98.6° orbit at 800 km is sun-synchronous (~1°/day eastward).
- Break-up kicks: Δa/a = 2Δv/v, and cross-track kicks tilt the plane most at the nodes.
- Geometry: the camera is a pure rotation; shadow and horizon tests; Sun at the zenith at the subsolar point.
- Catalogue: Starlink count is exactly 11,158; totals match CelesTrak and ESA within 1%.
- Kessler model: Poisson sampler has mean ≈ variance; with no sources the population only falls; retiring satellites are conserved as derelicts; today's calibration gives a catastrophic collision every ~13 years; more launches make it worse and debris removal makes it better.
- Shader parity: the GLSL constants match `core/constants.js`.

Writing these tests found a real bug: the shell model silently dropped every constellation sitting exactly on a 50 km shell boundary (550, 800, 1,100 and 1,200 km), about 3,900 satellites. It is fixed and covered by a test.

CI ([`crowded-orbit-ci.yml`](../.github/workflows/crowded-orbit-ci.yml)) runs lint, format check, tests with coverage, and the build on every pull request.

## Deploying

[`pages.yml`](../.github/workflows/pages.yml) builds `dist/` and publishes it, along with every other page in the repo, to GitHub Pages on each push to `main` (Pages source: GitHub Actions).

## Data sources

- Satellite and constellation counts, 11 Dec 2026: [azmth.space](https://azmth.space/stats) (CelesTrak data); tracked-object estimate from the [ESA Space Environment Report 2026](https://www.esa.int/Space_Safety/Space_Debris/ESA_Space_Environment_Report_2026)
- Starlink avoidance manoeuvres, Dec 2025 – May 2026: SpaceX FCC report via [Gigazine](https://www.gigazine.net/gsc_news/en/20260706-spacex-starlink-satelite)
- Satellite trails in Hubble images: Kruk et al., _Nature Astronomy_ 2023; Borlaff et al., Dec 2025 via [Space.com](https://www.space.com/space-exploration/satellites/satellite-constellations-could-obscure-most-space-telescope-observations-by-late-2030s-that-part-of-the-image-will-be-forever-lost)
- Launch counts: [Flight Atlas](https://www.flightatlas.org/history/2026/statistics) (2023–2026), Wikipedia yearly summaries (2020–2022)
- Working-satellite history: Jonathan McDowell's catalogue via [planet4589.org](https://www.planet4589.org/stats/acdec.html)
- Chinese constellation altitudes: [Orbital Radar](https://orbitalradar.com/satellite-internet/guowang-qianfan)
- CRASH Clock: [Thiele et al., arXiv 2512.09643](https://arxiv.org/abs/2512.09643)

Positions are synthetic: generated per constellation shell or debris family from these counts, not from real two-line elements. The overall picture (what is where, and how much) is right; any individual dot is illustrative.

## Limitations

- Circular orbits only, no drag decay on the globe, no SGP4. Fine for a picture of the environment, wrong for predicting any one object.
- The Kessler sandbox is a teaching model calibrated to one number (about one catastrophic collision every 10–15 years today). Treat its curves as "what drives the outcome", not a forecast.
- Hit odds use a single 10 m² cross-section and 10 km/s closing speed per shell; real tools such as NASA's ORDEM model the size and velocity spectrum.

## How this was built

This project was built with heavy AI assistance (Anthropic's Claude), and I want to be upfront about that. The first version was generated as a single-file interactive page through many iterations of prompting, reviewing and redirecting. I then had it restructured into this modular codebase with tests, CI and documentation, and wrote [LEARNING.md](LEARNING.md) as my own study guide to every subsystem.

What I can speak to: the design decisions above, the orbital mechanics and collision maths, and how the renderer works. The exercises at the end of LEARNING.md are features I am adding myself; commits after the initial import are mine unless marked otherwise.

## License

MIT, see [LICENSE](LICENSE).
