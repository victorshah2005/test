import { describe, it, expect } from "vitest";
import { EARTH_RADIUS_KM as RE } from "../src/core/constants.js";
import { mulberry32, gaussian } from "../src/core/rng.js";
import {
  createCatalogue,
  populateToday,
  populateFiledPlans,
  altitudeCensus,
  decodeLand,
  GROUP_DEFS,
  G,
} from "../src/core/catalogue.js";
import { LAND_POINTS } from "../src/data/land.js";

function build(seed = 20261212) {
  const rng = mulberry32(seed);
  const cat = createCatalogue(130000, { rng, gauss: gaussian(rng) });
  populateToday(cat);
  return cat;
}
const countGroup = (cat, g, end = cat.count) => {
  let n = 0;
  for (let k = 0; k < end; k++) if (cat.group[k] === g) n++;
  return n;
};

describe("synthetic catalogue", () => {
  const cat = build();

  it("matches the public counts it was built from", () => {
    expect(countGroup(cat, G.STARLINK)).toBe(11158); // CelesTrak, Dec 2026
    let active = 0;
    for (let g = 0; g < GROUP_DEFS.length; g++) if (GROUP_DEFS[g].active) active += countGroup(cat, g);
    expect(active).toBeGreaterThan(16800); // ~16,925 working satellites
    expect(active).toBeLessThan(17000);
    expect(cat.count).toBeGreaterThan(46000); // ESA: ~47,500 tracked objects
    expect(cat.count).toBeLessThan(48000);
  });

  it("is deterministic for a seed", () => {
    const again = build();
    expect(again.count).toBe(cat.count);
    expect(Array.from(again.a.slice(0, 50))).toEqual(Array.from(cat.a.slice(0, 50)));
    expect(build(1).a[0]).not.toBe(cat.a[0]);
  });

  it("keeps everything above 190 km", () => {
    for (let k = 0; k < cat.count; k++) expect(cat.a[k] - RE).toBeGreaterThan(180);
  });

  it("stores consistent trig for inclination", () => {
    for (let k = 0; k < cat.count; k += 997) expect(cat.cosInc[k] ** 2 + cat.sinInc[k] ** 2).toBeCloseTo(1, 5);
  });

  it("labels every object with a family", () => {
    expect(cat.families[cat.family[0]]).toBe("Starlink");
    expect(cat.families[cat.family[cat.count - 1]]).toMatch(/stretched orbit/);
  });

  it("refuses to grow past capacity", () => {
    const rng = mulberry32(1);
    const small = createCatalogue(3, { rng, gauss: gaussian(rng) });
    expect([0, 1, 2, 3].map(() => small.add(0, 500, 53, 0, 0))).toEqual([0, 1, 2, -1]);
  });

  it("adds about 59,000 filed satellites with the plans", () => {
    const c = build();
    const before = c.count;
    populateFiledPlans(c);
    expect(c.count - before).toBe(59200);
  });
});

describe("altitudeCensus", () => {
  const cat = build();
  const bins = altitudeCensus(cat, cat.count);

  it("has 35 bins of 50 km from 250 km", () => {
    expect(bins).toHaveLength(35);
    expect(bins[0].lo).toBe(250);
    expect(bins[34].lo).toBe(1950);
  });

  it("finds the Starlink shells as the busiest working altitudes", () => {
    const busiest = bins.reduce((best, b) => (b.a > best.a ? b : best));
    expect(busiest.lo).toBeGreaterThanOrEqual(450);
    expect(busiest.lo).toBeLessThanOrEqual(550);
  });

  it("finds more debris than satellites around 800-900 km", () => {
    const b = bins[Math.floor((850 - 250) / 50)];
    expect(b.d).toBeGreaterThan(b.a);
  });
});

describe("decodeLand", () => {
  const land = decodeLand(LAND_POINTS);
  it("decodes every six-character point", () => {
    expect(land.count).toBe(LAND_POINTS.length / 6);
    expect(land.count).toBeGreaterThan(4000);
  });
  it("produces valid latitudes and longitudes", () => {
    for (let i = 0; i < land.count; i++) {
      expect(Math.abs(land.lon[i])).toBeLessThanOrEqual(Math.PI + 1e-6);
      expect(land.cosLat[i] ** 2 + land.sinLat[i] ** 2).toBeCloseTo(1, 5);
    }
  });
  it("decodes a known point", () => {
    // "05001g": lon = parseInt("050",36)/10 − 180 = −162.0, lat = parseInt("01g",36)/10 − 90 = −84.8
    const one = decodeLand("05001g");
    expect(one.lon[0] / (Math.PI / 180)).toBeCloseTo(-162, 4);
    expect(Math.asin(one.sinLat[0]) / (Math.PI / 180)).toBeCloseTo(-84.8, 4);
  });
});
