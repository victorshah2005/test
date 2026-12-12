# Learning guide: how Crowded orbit works

This is a study guide to the whole codebase. Read it top to bottom once with the code open beside it, then use the interview section to check you can explain each part without notes. The exercises at the end are the way to make the project genuinely yours: each one forces you to change a different subsystem.

**Contents**

1. [The big picture](#1-the-big-picture)
2. [Orbital mechanics: Kepler + J2](#2-orbital-mechanics-kepler--j2)
3. [The catalogue: struct of arrays](#3-the-catalogue-struct-of-arrays)
4. [The frame loop and the CPU path](#4-the-frame-loop-and-the-cpu-path)
5. [The WebGL renderer](#5-the-webgl-renderer)
6. [Camera, occlusion, shadow](#6-camera-occlusion-shadow)
7. [Picking: clicking a dot](#7-picking-clicking-a-dot)
8. [Break-ups: from cloud to ring to shell](#8-break-ups-from-cloud-to-ring-to-shell)
9. [The sky views](#9-the-sky-views)
10. [Collision odds for one satellite](#10-collision-odds-for-one-satellite)
11. [The Kessler shell model and Monte Carlo](#11-the-kessler-shell-model-and-monte-carlo)
12. [Tooling: build, tests, CI](#12-tooling-build-tests-ci)
13. [Interview questions and answers](#13-interview-questions-and-answers)
14. [Starter exercises](#14-starter-exercises)

---

## 1. The big picture

```
main.js
  ├─ builds the world: seeded RNG → catalogue (≈47k objects) → census bins, coastline, sun
  ├─ createGlobe(world)        ui/globe.js     frame loop, controls, picking, break-ups
  │     ├─ render/webgl.js     draws the dots (positions computed on the GPU)
  │     └─ render/cpu.js       fallback dot renderer
  ├─ createSkyView(world)      ui/skyview.js   all-sky long exposure, called from the globe's frame
  ├─ createCensus / createTour ui/census.js, ui/tour.js
  └─ createSandbox()           ui/sandbox.js   200-year model → sim/kessler.js, sim/ensemble.js
```

Three ideas carry the whole design:

1. **Pure core, thin UI.** `core/` and `sim/` are plain functions over numbers and typed arrays. They never touch `document`, so they run under Node and are unit-tested. `ui/` modules own the DOM and canvases.
2. **One shared state object** (`ui/state.js`). The globe, tour, census and sky view all read and write `state.simT`, `state.selBin`, `state.city` and friends. It's the simplest thing that works for a single page; open devtools and type `__orbit.state` to watch it.
3. **The GPU does the per-object work.** Each frame, ~47k (up to 1.6M) orbits are evaluated in a vertex shader. The CPU computes positions only as often as picking and counting need them.

## 2. Orbital mechanics: Kepler + J2

File: `src/core/orbit.js`. Constants: `src/core/constants.js`.

### Describing an orbit with five numbers

Every object here is on a **circular** orbit, so it needs only:

| Symbol       | Name                                  | Meaning                                                                              |
| ------------ | ------------------------------------- | ------------------------------------------------------------------------------------ |
| `a`          | semi-major axis                       | distance from Earth's centre = 6,371 km + altitude                                   |
| `i`          | inclination                           | tilt of the orbit plane from the equator (0° equatorial, 90° polar, >90° retrograde) |
| `Ω` (`raan`) | right ascension of the ascending node | the direction, in space, where the orbit crosses the equator heading north           |
| `u`          | argument of latitude                  | how far round the orbit the object is, measured from that node                       |
| `t`          | time                                  | seconds since the page opened                                                        |

Real orbits are ellipses and need two more elements (eccentricity and argument of perigee). Dropping them is the single biggest simplification in the project, and it is what makes everything else cheap: on a circle, the object moves at constant angular speed, so **Kepler's equation is trivial**.

### Kepler's third law

The angular speed (mean motion) is

```
n = √(μ / a³)          μ = GM⊕ = 398,600.4418 km³/s²
```

so `u(t) = u₀ + n·t`. Period `T = 2π/n`. At 420 km (ISS) this gives 92.8 minutes; at 35,786 km it gives one sidereal day (that's the definition of geostationary). Both are unit tests in `test/orbit.test.js`.

Circular speed is `v = √(μ/a)`: 7.66 km/s at the ISS.

### From elements to a position

Start with the object on a circle in the x–y plane, `(a cos u, a sin u, 0)`. Tilt that plane by `i` about the x axis, then turn it by `Ω` about the z (polar) axis. Multiplying out `R_z(Ω) · R_x(i)` gives `orbitPosition`:

```
x = a (cos Ω cos u − sin Ω sin u cos i)
y = a (sin Ω cos u + cos Ω sin u cos i)
z = a  sin u sin i
```

This is an Earth-centred **inertial** frame: it doesn't rotate with the Earth. The Earth rotates underneath at 7.29×10⁻⁵ rad/s (`earthAngle` in `geometry.js`), which is why the coastline dots are rotated by `θ(t)` each frame but satellites aren't.

### J2: why orbit planes slowly swing round

Earth is not a sphere; it bulges at the equator. The bulge's extra mass pulls on a passing satellite and torques its orbit plane, so the node `Ω` drifts at a steady rate. The size of the bulge is captured by one number, `J2 = 1.08263×10⁻³`, and for a circular orbit the drift is

```
dΩ/dt = −(3/2) · n · J2 · (R⊕/a)² · cos i
```

What to remember:

- **Sign:** prograde orbits (i < 90°) drift west, retrograde ones east, polar orbits (cos 90° = 0) don't drift.
- **Size:** strongest for low orbits (both `n` and `(R/a)²` grow as `a` shrinks). Starlink's 53° shell at 550 km drifts about −4.5°/day.
- **Sun-synchronous orbits** use this on purpose: at ~98° the eastward drift is +0.9856°/day, exactly one turn per year, so the orbit keeps the same angle to the Sun and passes overhead at the same local time every day. That's why Earth-observation satellites cluster at 97–99°.

J2 is what turns a break-up **ring** into a **shell** (section 8).

## 3. The catalogue: struct of arrays

File: `src/core/catalogue.js`.

The naive design is an array of objects: `[{a, inc, raan, u, group}, …]`. The catalogue instead keeps **one typed array per property**:

```js
cat.a        = new Float32Array(130000)  // semi-major axis
cat.cosInc   = new Float32Array(130000)  // cos i, precomputed
cat.sinInc   = …
cat.raan0, cat.raanRate, cat.u0, cat.n   // elements at t=0 and their rates
cat.group    = new Uint8Array(130000)    // which colour/legend group
cat.family   = new Uint8Array(130000)    // index into cat.families (text label)
```

Why:

- **Memory and speed.** 130k objects × 8 floats × 4 bytes = 4 MB in contiguous memory. A loop over `cat.a[k]` streams through cache; an array of JS objects scatters them on the heap and gives the garbage collector work.
- **GPU-ready.** WebGL wants flat `Float32Array`s. Uploading is a simple packing loop (`upload` in `render/webgl.js`).
- **Precompute what's constant.** `cos i`, `sin i`, `n` and `dΩ/dt` never change for an object, so they're computed once in `cat.set`, not 60 times a second.

### Generating the objects

There's no real TLE feed (see the README's data sources). Instead `populateToday` builds the sky from public counts:

- `cat.shell(group, count, altitude, inclination, planes)` makes a **constellation shell**: `planes` orbit planes evenly spaced in Ω, each with evenly phased slots, plus a few km of Gaussian jitter so it doesn't look machine-made. This is how Starlink, OneWeb etc. are really arranged (a Walker constellation).
- `cat.cloud(group, count, altitude, sdAlt, inclination, sdInc)` makes a **diffuse cloud** with random Ω and u: debris families like the 2007 Fengyun-1C fragments at ~865 km, 98.6°.

Everything is drawn from a **seeded** generator (`core/rng.js`, Mulberry32 + Box–Muller), so every page load shows the same sky and tests can assert exact counts (Starlink = 11,158).

### Memory layout of the capacity

```
[0 .............. base)  today's catalogue (~46.7k)
[base ... base+6000)     ring buffer for break-up fragments (group NONE until used)
[plansStart ... count)   filed megaconstellations, generated on first click
```

The ring buffer means you can trigger break-ups forever without growing memory: the 6,001st fragment overwrites the 1st.

## 4. The frame loop and the CPU path

File: `src/ui/globe.js`, function `frame`.

Each animation frame:

1. **Advance time:** `simT += dt × speed`. `dt` is capped at 0.1 s so a background tab doesn't teleport the sky.
2. **Adapt quality** (`adaptQuality`): if more than half of the last 90 frames took >34 ms, first drop the device-pixel-ratio to 1, then, if still slow, abandon WebGL for the CPU renderer.
3. **CPU positions** (the hot loop), unless they can be skipped this frame.
4. **Draw**: stars and Earth on the 2D canvas, dots via WebGL (or the CPU renderer), then the overlay canvas.
5. **Hooks**: the sky view draws using the positions just computed.

### Why compute positions on the CPU at all?

The GPU draws the dots, but the CPU still needs positions for: **picking** (which dot did you click?), **counting** what's above a city, and the **all-sky view**. In WebGL mode the CPU pass runs only every third frame unless something needs it now (`cpuSkip`).

### Incremental rotation: avoiding trig in the hot loop

Exact propagation needs `cos u, sin u, cos Ω, sin Ω` per object: 4 transcendental calls × 50k objects × 60 fps. Instead the loop caches `(cos u, sin u)` and rotates it by the small angle `d = n·Δt` each frame using the angle-addition formula with Taylor-expanded `cos d ≈ 1 − d²/2` and `sin d ≈ d − d³/6`:

```
cos(u+d) = cos u · cos d − sin u · sin d
sin(u+d) = sin u · cos d + cos u · sin d
```

The truncation error is O(d⁴) per step and accumulates, so the loop **re-syncs with exact trig** every 90 frames, after a big time jump (`|Δt| · 0.00125 > 0.05` rad, where 0.00125 rad/s is about the fastest LEO mean motion), or when something sets `state.exactNext` (a break-up, toggling plans). `Ω` moves ~1000× slower than `u`, so a first-order step is enough for it. The standalone, tested version of this is `rotateSmall` in `core/orbit.js`.

### Classifying each dot

For every visible object the loop decides which bucket it goes in, which sets its brightness:

- behind the Earth's disc → skipped
- outside the highlighted altitude band, or below 10° for the chosen city → dimmed (`d`)
- on the far side but visible past the limb → faint (`b`)
- in Earth's shadow → dim (`s`)
- otherwise → front, lit (`f`)

The WebGL shader makes exactly the same decisions per vertex (section 5).

### The CPU renderer

`render/cpu.js` draws dots by writing 32-bit colour words directly into a `Uint32Array` view over an `ImageData` buffer, then calls `putImageData` once. 50k `fillRect` calls would each go through the canvas state machine; direct pixel writes are several times faster. The colour is packed as ABGR because `ImageData` is RGBA bytes and every mainstream CPU is little-endian (`packRGBA`).

## 5. The WebGL renderer

Files: `src/render/shaders.js`, `src/render/webgl.js`.

### The idea

Draw every object as a `gl.POINTS` vertex. Instead of sending positions, send **orbital elements** as vertex attributes: `aA, aI, aO, aU, aG` (a, i, Ω, u, group). The vertex shader computes `n`, `dΩ/dt`, advances `u` and `Ω` by `uT`, builds the 3D position, rotates it into camera space, decides visibility and brightness, and outputs a screen position and point size. The GPU runs that for every vertex in parallel. The CPU sends the buffer once and then only a dozen uniforms per frame.

### Things worth being able to explain

- **Interleaved buffer:** 5 floats per object, stride 20 bytes, each attribute at its own offset (`bind` in `webgl.js`).
- **float32 precision and rebasing.** GPUs compute in 32-bit floats (~7 significant digits). After a few days of simulated time, `n·t` is in the thousands of radians and the fractional part (where the object actually is) loses precision; dots would jitter. So `upload` advances each object's angles to `tBase` **on the CPU in float64**, wraps them to [0, 2π), and the shader only adds `n·(t − tBase)`. When `t − tBase` exceeds 4×10⁵ s the buffer is re-uploaded.
- **Colour per group without dynamic indexing.** GLSL ES 1.0 (WebGL 1) can't index a uniform array with a non-constant, so the shader loops `for (int i = 0; i < 9; i++) if (i == g) col = uCol[i];`. Hiding a group is just setting its alpha to 0, and the shader moves the vertex off-screen.
- **Premultiplied alpha.** The fragment shader outputs `rgb × a`, with `blendFunc(ONE, ONE_MINUS_SRC_ALPHA)`. Overlapping dots then combine correctly.
- **Untracked fragments layer.** 1.5M extra vertices in a separate static buffer, each cloning the orbit of a random tracked debris object with some scatter. Same shader, a different colour slot (8).
- **Fallback.** `createGLRenderer` returns `null` if there's no WebGL or a shader fails to compile; the globe then uses the CPU renderer.
- **Keeping two copies of the maths honest.** The orbit maths exists in JS (for picking) and GLSL (for drawing). `test/shader-parity.test.js` parses the GLSL constants and checks they equal the JS ones. A fuller test would render a known object in headless Chrome and compare pixels (exercise idea).

## 6. Camera, occlusion, shadow

File: `src/core/geometry.js`.

- **Orthographic camera.** The view is a pure rotation: yaw about the polar axis, then pitch. `project` returns `[right, up, towardViewer]`. Screen position is `centre + (right, −up) × scale`. There is no perspective divide, which keeps the maths simple and makes occlusion a 2D test.
- **Behind the Earth?** A point is hidden if it's on the far side (`towardViewer < 0`) **and** its screen position falls inside the Earth's disc (`right² + up² < R⊕²`). With orthographic projection the Earth's silhouette is exactly a circle of radius R⊕.
- **In shadow?** Treat sunlight as parallel rays (the Sun is 23,000 Earth radii away), so Earth's shadow is a cylinder. With `d = p · ŝ` (distance along the sun direction), the point is shadowed if `d < 0` (night side) and its distance from the Earth–Sun axis, `√(|p|² − d²)`, is less than R⊕.
- **The Sun.** Fixed on the +x axis at the December declination (−23°). `earthAngleAt` turns the Earth so the real longitude is at noon for the real UTC time the page opened, so the day/night line matches reality.

## 7. Picking: clicking a dot

`pick` in `globe.js`. During the CPU pass, every **pickable** object's screen coordinates are stored in `SX`, `SY` (−1 if not pickable). On click, a linear scan finds the closest within 14 px.

- A linear scan over 50k entries takes well under a millisecond, and it only runs on click or mouse move, so a spatial index wasn't worth it. If you had millions of pickable points, a uniform grid of screen cells (bucket points by `floor(x/16), floor(y/16)`) would make it O(1).
- A tap that moved more than 6 px is treated as a drag, not a click.
- Hover uses the same function for the orbit ring preview.
- The info card computes period, speed and lifetime from `a` and the hit odds from the census (section 10).

## 8. Break-ups: from cloud to ring to shell

`breakup` in `globe.js` and `fragmentElements` in `core/orbit.js`.

1. **Pick a spot** on the chosen orbit that faces the camera (a coarse search over Ω and u).
2. **Kick each fragment** with a random velocity: Gaussian, σ = 60 m/s along-track and cross-track, 30 m/s radial.
3. **Turn the kick into new elements** with first-order Gauss variational equations for a circular orbit:
   - `Δa/a ≈ 2 Δv_t / v`: speeding up raises the orbit (and slows its angular rate).
   - `Δi ≈ Δv_n cos u / v` and `ΔΩ ≈ Δv_n sin u / (v sin i)`: a sideways kick tilts the plane, most at the nodes for `i` and at the top of the orbit for `Ω`.
4. **Rewind the epoch** so the fragment is exactly at the break point now: `u₀ = u − n·simT` (same trick for Ω).

Then watch what physics does with it:

- **Minutes:** a compact cloud.
- **Days → ring.** Fragments with slightly larger `a` have smaller `n` and fall behind; smaller `a` pulls ahead. The spread in `n` smears the cloud along the orbit until it's a ring.
- **Months → shell.** Each fragment has a slightly different `a` and `i`, so a slightly different J2 drift rate `dΩ/dt`. The planes fan out in Ω until the ring becomes a shell covering every longitude between ±i latitude. That's why one collision eventually threatens every satellite at that altitude, which is the heart of the Kessler argument. The tour shows this at 2M× speed.

## 9. The sky views

**City mode on the globe.** Choosing a city builds a local frame (`siteFrame`: up, east, north unit vectors, rotated with the Earth). An object is "above" the city if the angle between the line of sight `p − R⊕·û` and `û` puts it more than 10° above the horizon: `v·û > sin(10°)·|v|`. The camera eases toward the city with a shortest-angle-difference `atan2(sin d, cos d)`.

**All-sky view** (`ui/skyview.js`):

- **Fisheye projection.** Elevation `el` maps to radius `r(1 − el/90°)`: zenith at the centre, horizon at the edge. Azimuth from `atan2(east, north)`. East is on the left because you're looking up.
- **Long exposure.** Dots are drawn on an offscreen "trail" canvas that's faded by 5% each frame with `destination-out` compositing. Moving satellites leave streaks.
- **Visibility.** Only sunlit objects over a dark sky are visible to the eye; brightness falls with the inverse square of range. At dusk satellites overhead are still in sunlight while the ground is dark, which is why that's the worst time for telescopes.
- **"Jump to dusk"** steps simulated time forward in 2-minute increments until the Sun's elevation crosses −9°.

## 10. Collision odds for one satellite

File: `src/sim/risk.js`.

Treat the objects in a 50 km shell like gas molecules (kinetic gas theory). A satellite with cross-section σ moving at relative speed v sweeps out σ·v km³ every second. If the density of hazards is n = N/V, the expected number of hits per second is

```
λ = n · σ · v
```

Over a year `λT` is small and hits are independent, so the count is Poisson and

```
P(at least one hit) = 1 − e^(−λT) ≈ λT
```

With σ = 10 m² = 10⁻⁵ km² and v = 10 km/s, 1,000 objects in the 550 km shell (volume 4π(R⊕+h)²·50 ≈ 3.0×10¹⁰ km³) give about 1 in 10,000 per year. Untracked 1–10 cm fragments are assumed to follow the tracked debris at 50 per tracked piece (ESA's 1.5M ÷ ~30k), which is why the untracked odds are so much worse: you can't dodge what you can't see.

## 11. The Kessler shell model and Monte Carlo

Files: `src/sim/kessler.js`, `src/sim/ensemble.js`, UI in `src/ui/sandbox.js`.

### State

35 shells (250–2,000 km, 50 km each) × 3 populations of objects >10 cm: **S** working satellites (can dodge), **D** derelicts (dead satellites, rocket bodies), **N** fragments. Time step 0.05 yr (0.1 yr in Monte Carlo runs).

### One step

1. **Collisions** (kinetic gas again). For populations X and Y in a shell, the rate is `K·Nₓ·N_y` with `K = kf·σ·v·(seconds per year)/V`, and ½·K·N² for a population with itself (pairs, not ordered pairs). Collision avoidance multiplies any pair involving a working satellite by `(1 − avoid)`. Fragments get a smaller effective cross-section.
2. **Fragments.** A catastrophic collision between big objects makes ~1,000–1,500 new fragments >10 cm; spread 50% into the same shell, 18% into each neighbour, 7% two shells away.
3. **Launches and retirement.** New satellites go to the shells in `LAUNCH_PROFILE`. Satellites retire after ~5 years; a fraction `1 − pmd` (post-mission disposal failure) become derelicts. Old derelicts occasionally explode.
4. **Active debris removal** tows derelicts out of whichever shell has the most (greedy).
5. **Drag.** A fraction `dt / residence` of each shell sinks to the shell below; the bottom shell's outflow burns up. Residence time comes from `lifetimeYears(h) = 0.1·e^((h−300)/62) / solar`: an exponential atmosphere with a 62 km scale height. A busy Sun heats and expands the upper atmosphere, so `solar > 1` clears debris faster.

`kf = 0.25` is the one calibration knob: it makes today's sky produce roughly one catastrophic collision every 10–15 years, in line with observed history.

The tipping point (the Kessler syndrome) appears when fragments from collisions create more collisions faster than drag removes them. Above ~800 km drag takes centuries, so a cascade can run there even with no new launches.

### Deterministic vs stochastic

- **Deterministic run:** uses expected collision counts (fractions allowed). Smooth curves, drives the heat map.
- **Stochastic run** (`p.rng` given): the number of collisions per shell per step is drawn from a **Poisson** distribution with the expected count as its mean (`samplePoisson`: Bernoulli for tiny means, Knuth's product method below 30, normal approximation above). Each collision's type is then chosen with probability proportional to its rate.
- **Ensemble:** 30 seeded runs (`runSeed(i) = 7919·i + 13`, distinct reproducible streams), summarised per year as the 10th/50th/90th percentiles (`summarise`). That's the white band on the line chart.
- **Why it matters:** collisions are rare, so the timing of the first few is random and matters a lot. Relative noise on a Poisson count is `1/√λ`; when only a handful of collisions are expected, two futures with identical rules can look very different.
- **Not freezing the page:** runs execute 3 at a time inside `setTimeout`, so the browser can paint between chunks. Moving a slider cancels the in-flight ensemble (`cancelMC`) and starts a new one.

### The bug the tests found

`addAround` placed constellations "within 25 km of the shell centre" using `< 25`. Shell centres are at 275, 325, …, so constellations at exactly 550, 800, 1,100 and 1,200 km were exactly 25 km from two centres and got **zero** weight: ~3,900 satellites vanished from the model. The test that the initial population sums to the input counts caught it; the fix uses `<= 25` and splits evenly. Good story for "tell me about a bug you found".

## 12. Tooling: build, tests, CI

- **Vite** serves ES modules in development (`npm run dev`, instant reload) and bundles for production. `vite-plugin-singlefile` inlines all JS and CSS into one `dist/index.html` (~112 KB, ~44 KB gzipped) that works from any static host or straight from disk.
- **Vitest** runs the tests in Node. It shares Vite's config and understands ES modules natively. `npm run coverage` reports ~95% line coverage for `core/` and `sim/`.
- **ESLint** (flat config) and **Prettier** keep style consistent; CI fails on either.
- **GitHub Actions:** `crowded-orbit-ci.yml` runs lint, format check, tests with coverage and the build on every PR touching the folder; `crowded-orbit-pages.yml` builds and deploys to GitHub Pages from `main`.
- **Screenshots:** `scripts/screenshots.mjs` drives headless Chromium with Playwright (SwiftShader for WebGL) to regenerate the README images and GIF.

---

## 13. Interview questions and answers

Practise answering these out loud in under a minute each.

**Q: Give me the 30-second overview.**
A: It's an interactive model of low Earth orbit. About 47,000 objects are generated from public counts per constellation and debris family and propagated in real time. Positions are computed in a WebGL vertex shader, so it holds 60 fps even with 1.6 million points. You can inspect objects, trigger collisions and watch the debris spread into a shell, see the sky over a city, and run a 200-year Kessler syndrome model with a Monte Carlo uncertainty band. The maths lives in pure modules with unit tests; the UI is a thin layer on top.

**Q: Why compute positions in the vertex shader instead of JavaScript?**
A: Each frame needs a position for every object: trig, a 3×3 rotation, a projection. That's embarrassingly parallel, which is exactly what a GPU is for. Doing it in the shader means I upload orbital elements once and send a handful of uniforms per frame, instead of computing and uploading 100k positions every frame. The CPU still computes positions every few frames for picking and counting.

**Q: What's the downside of that approach?**
A: The maths is duplicated in JS and GLSL, and GPUs use float32. I handle precision by advancing angles to a base time in float64 on the CPU and rebasing every 4×10⁵ simulated seconds. I handle duplication with a test that checks the shader's constants match the JS ones; I'd like a pixel-level comparison test too.

**Q: How does an object move?**
A: Circular orbit, so it advances at constant mean motion n = √(μ/a³) along the orbit, which is Kepler's third law. The orbit plane also precesses because of Earth's equatorial bulge, the J2 term: dΩ/dt = −1.5·n·J2·(R/a)²·cos i. Position comes from rotating a point on a circle by the inclination and then the node.

**Q: What is J2 and why does it matter visually?**
A: It's the main term describing Earth's oblateness. It makes orbit planes swing round at a rate that depends on altitude and inclination. After a collision, fragments have slightly different orbits, so their planes drift apart at different rates and the ring of debris becomes a shell around the whole planet. That's why one collision eventually threatens every satellite at that altitude.

**Q: What's a sun-synchronous orbit?**
A: An orbit tilted to about 98°, slightly retrograde, so J2 makes its plane drift east by 360° a year, matching the Earth's motion round the Sun. It crosses the equator at the same local solar time every day, which is ideal for imaging.

**Q: Why a struct of arrays?**
A: Typed arrays per property are compact and contiguous, so loops are cache-friendly and there's no garbage collection churn, and they can be handed straight to WebGL. An array of 130k JS objects would be slower and use several times the memory.

**Q: How does clicking a dot work?**
A: During the CPU pass I store each pickable object's screen coordinates; a click does a linear scan for the nearest within 14 px. It's O(n) but n is 50k and it only runs on input, so it's under a millisecond. With millions of points I'd bucket them in a screen-space grid.

**Q: How do you avoid calling sin and cos 200,000 times a frame on the CPU?**
A: I cache cos and sin of each angle and rotate them by the small angle n·Δt with the angle-addition formula, using Taylor approximations for the small angle. That's a few multiplies. Error is fourth order per step, so I re-sync with exact trig every 90 frames or after large time jumps.

**Q: How do you decide whether a satellite is in Earth's shadow?**
A: Sunlight is effectively parallel, so the shadow is a cylinder. Project the position onto the sun direction to get d. If d is negative (night side) and the perpendicular distance √(|p|² − d²) is under one Earth radius, it's in shadow.

**Q: Explain the collision probability on the info card.**
A: Kinetic gas theory: the expected hits per unit time are density × cross-section × relative speed, n·σ·v. Hits are rare and independent, so the yearly count is Poisson and the probability of at least one is 1 − e^(−λT), which is about λT when small.

**Q: What is the Kessler syndrome, and how does your model capture it?**
A: It's when collisions produce fragments faster than drag removes them, so collisions cause more collisions. My model splits space into 50 km shells with three populations. Each step it computes collision rates from kinetic gas theory, adds fragments to nearby shells, adds launches and retirements, removes debris, and lets drag move objects down. Drag weakens exponentially with altitude, so above ~800 km fragments stay for centuries and the cascade can sustain itself.

**Q: Why run a Monte Carlo ensemble?**
A: Collisions are rare events, and when few are expected the Poisson noise (1/√λ) is large. Thirty seeded runs show the spread between the 10th and 90th percentiles, so you can see how much of an outcome is policy and how much is luck.

**Q: How do you keep the page responsive while running 30 simulations?**
A: I run three at a time in `setTimeout` chunks so the browser paints in between, and cancel the batch if the inputs change. A Web Worker would be the next step if it got heavier.

**Q: How do you know the physics is right?**
A: Unit tests against known values: ISS period 92.8 min, geostationary period equals a sidereal day, polar orbits don't precess, 98.6° at 800 km is sun-synchronous, Δa/a = 2Δv/v for a prograde kick, the camera preserves lengths, shadow and horizon edge cases. The model has invariants: with no sources the population only falls; retired satellites are conserved as derelicts; more launches make it worse and removal makes it better. Those tests found a real bug where satellites on shell boundaries were silently dropped.

**Q: What are the biggest simplifications?**
A: Circular orbits and synthetic positions rather than real TLEs propagated with SGP4; no drag on the globe; one cross-section and speed for collision odds; and the shell model ignores inclination and the size spectrum of debris. It's built to show what drives the outcome, not to forecast a specific conjunction.

**Q: How would you use real data?**
A: Fetch CelesTrak's GP data (OMM JSON), propagate with SGP4 (satellite.js) in a Web Worker, and either upload positions each frame or, better, fit a circular-plus-J2 approximation per object every few minutes so the existing GPU path still works.

**Q: What happens on a device without WebGL or a slow GPU?**
A: `createGLRenderer` returns null and the CPU renderer writes pixels into an ImageData buffer. The frame loop also measures frame times and steps down automatically: first device-pixel-ratio, then WebGL to CPU.

**Q: How much of this did you write?**
A: Be honest, and specific. For example: "I built it with an AI assistant; it generated most of the initial code from my direction, and I reviewed and steered it. Then I restructured it into tested modules, studied every subsystem until I could explain it, and implemented [the exercises you've done] myself." Then show a commit you wrote.

---

## 14. Starter exercises

Do these in order; each touches a different layer. Write the test first where there is one. Commit each as its own PR so your history shows the work.

### Exercise 1: Show the orbital period of the shell under the cursor (core + UI, easy)

When you hover a census row, show the orbital period and speed for that altitude next to it ("~95 min, 7.6 km/s").

- Use `periodSeconds` and `circularSpeed` from `core/orbit.js` with `a = 6371 + bin.lo + 25`.
- Add a test in `test/orbit.test.js` that a 550 km orbit has a period between 95 and 96 minutes.
- **You'll learn:** the module boundaries, how census rows are built, Kepler's third law in practice.

### Exercise 2: Add a fourth break-up preset: the 2021 Kosmos 1408 test (data + physics, easy)

Kosmos 1408 was destroyed at ~480 km, 82.6° inclination, creating ~1,500 tracked pieces.

- Add an entry to `BREAKUPS` in `ui/globe.js` and a button in `index.html` with `data-b="3"`.
- Compare how fast its debris spreads into a shell against the 865 km one. Why is it faster? (Hint: look at what `n` and `(R/a)²` do in the J2 formula, and at drag.)
- **You'll learn:** the fragment ring buffer, `fragmentElements`, J2 differential precession.

### Exercise 3: Eccentric orbits for rocket bodies (physics, medium)

The "Rocket stage on a stretched orbit" family is faked as a circular cloud. Give the catalogue an eccentricity array and solve Kepler's equation for those objects.

- Add `e` and `argPerigee` arrays to `createCatalogue`. Keep `e = 0` for everything else.
- Write `solveKepler(M, e)` with Newton's method: `E ← E − (E − e sin E − M)/(1 − e cos E)`. Then true anomaly `ν = 2·atan2(√(1+e)·sin(E/2), √(1−e)·cos(E/2))`, radius `r = a(1 − e cos E)`, `u = ω + ν`.
- Test it: for `e = 0`, `E = M`; for any `e < 1`, `E − e sin E` gives back `M` to 1e-12; perigee and apogee radii are `a(1−e)` and `a(1+e)`.
- Use it in the CPU path (skip the incremental trick for eccentric objects). For the shader, add the same Newton loop with a fixed 5 iterations.
- **You'll learn:** real Kepler propagation, why the project chose circular orbits, numerical root finding, GLSL loops.

### Exercise 4: A pixel-parity test for the shader (testing + WebGL, medium)

Prove the GPU and CPU agree on where a dot is.

- With Playwright, open the built page, set `__orbit.state` to a fixed time and camera, hide every group except one object (you can expose a helper), read the WebGL canvas pixels, and find the bright pixel.
- Compute the expected screen position in Node with `orbitPosition` and `project`, and assert they match within 1 px.
- Add it as a separate `npm run test:e2e` and a CI job.
- **You'll learn:** how the projection maps km to pixels, `readPixels`, end-to-end testing of graphics.

### Exercise 5: Move the deterministic run into the worker too (architecture, medium)

The Monte Carlo ensemble and the clean-up solver already run in a Web Worker: read `src/sim/jobs.js` (pure job functions), `src/sim/worker.js` (a three-line message handler) and `src/sim/offload.js` (request ids, "newest answer wins", a 150 ms debounce and a main-thread fallback when workers are blocked). `test/offload.test.js` tests it with a fake Worker class.

- The two deterministic `runModel` calls in `ui/sandbox.js` still run on the main thread on every slider move (they need the heat map, which is big). Add a `"deterministic"` job, send `R.heat` back as one `Float32Array` with a transfer list (`postMessage(msg, [buf])`) so it isn't copied.
- Measure the worst frame gap while dragging the launch slider before and after (v11: 67 ms, v12: 33 ms in headless Chrome).
- **You'll learn:** structured cloning vs transferables, why the pure `sim/` layer made this easy, race conditions with stale results.

### Stretch ideas

- Load real CelesTrak data for one constellation and propagate with `satellite.js`.
- Keyboard-accessible picking: Tab cycles through the brightest visible objects.
- A conjunction finder: for the selected satellite, list objects that come within 5 km in the next 24 hours (needs a smarter search than all-pairs: sort by altitude band first).
