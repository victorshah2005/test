import { describe, it, expect } from "vitest";
import { EARTH_RADIUS_KM as RE, DEG } from "../src/core/constants.js";
import {
  makeCamera,
  project,
  isBehindEarth,
  inEarthShadow,
  sunDirection,
  siteFrame,
  lookAngles,
  sunElevationDeg,
  earthAngleAt,
} from "../src/core/geometry.js";

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe("camera projection", () => {
  it("is a rotation: preserves lengths", () => {
    const cam = makeCamera(0.7, -0.3);
    const p = [1234, -5678, 910];
    expect(Math.hypot(...project(cam, p))).toBeCloseTo(Math.hypot(...p), 6);
  });

  it("with zero yaw and pitch looks along +y with z up", () => {
    const cam = makeCamera(0, 0);
    expect(project(cam, [0, 0, 1])).toEqual([0, 1, 0]);
    expect(project(cam, [0, -1, 0])[2]).toBeCloseTo(1); // −y points at the viewer
  });
});

describe("occlusion and shadow", () => {
  it("hides points behind the disc but not beside it", () => {
    expect(isBehindEarth([0, 0, -7000])).toBe(true);
    expect(isBehindEarth([7000, 0, -10])).toBe(false);
    expect(isBehindEarth([0, 0, 7000])).toBe(false);
  });

  it("shadows the night side inside the Earth's cylinder", () => {
    const sun = [1, 0, 0];
    expect(inEarthShadow([-7000, 0, 0], sun)).toBe(true);
    expect(inEarthShadow([7000, 0, 0], sun)).toBe(false);
    expect(inEarthShadow([-7000, RE + 100, 0], sun)).toBe(false); // night side but outside the cylinder
  });

  it("puts the December sun south of the equator", () => {
    const s = sunDirection();
    expect(Math.hypot(...s)).toBeCloseTo(1, 12);
    expect(s[2]).toBeLessThan(0);
  });
});

describe("observer frame and look angles", () => {
  it("is orthonormal", () => {
    const f = siteFrame(51.5, -0.13, 1.1);
    for (const v of [f.u, f.e, f.n]) expect(Math.hypot(...v)).toBeCloseTo(1, 12);
    expect(dot(f.u, f.e)).toBeCloseTo(0, 12);
    expect(dot(f.u, f.n)).toBeCloseTo(0, 12);
    expect(dot(f.e, f.n)).toBeCloseTo(0, 12);
  });

  it("north points toward the pole", () => {
    expect(siteFrame(10, 20, 0).n[2]).toBeGreaterThan(0);
  });

  it("sees an object straight overhead at 90° elevation", () => {
    const f = siteFrame(40, -74, 0.4);
    const p = f.u.map((x) => x * (RE + 550));
    expect(lookAngles(p, f).el / DEG).toBeCloseTo(90, 6);
    expect(lookAngles(p, f).range).toBeCloseTo(550, 6);
  });

  it("returns null below the horizon", () => {
    const f = siteFrame(0, 0, 0);
    expect(lookAngles([-(RE + 550), 0, 0], f)).toBeNull();
  });

  it("puts the Sun at the zenith for the subsolar point", () => {
    const sun = [1, 0, 0];
    expect(sunElevationDeg(siteFrame(0, 0, 0), sun)).toBeCloseTo(90, 9);
    expect(sunElevationDeg(siteFrame(0, 180, 0), sun)).toBeCloseTo(-90, 9);
  });

  it("puts Greenwich near local noon at 12:00 UTC", () => {
    const theta = earthAngleAt(new Date(Date.UTC(2026, 11, 12, 12, 0, 0)));
    expect(Math.abs(theta / DEG)).toBeLessThan(2);
  });
});
