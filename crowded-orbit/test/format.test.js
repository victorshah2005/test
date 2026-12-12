import { describe, it, expect } from "vitest";
import { formatSpeed, formatElapsed, formatCount, lifetimeWords } from "../src/ui/format.js";
import { colormap } from "../src/ui/sandbox.js";
import { guessHomeCity, CITIES } from "../src/data/cities.js";
import { secondsPerManoeuvre } from "../src/ui/history.js";

describe("formatters", () => {
  it("formats time warp", () => {
    expect(formatSpeed(200)).toBe("200×");
    expect(formatSpeed(50118)).toBe("50k×");
    expect(formatSpeed(2e6)).toBe("2.0M×");
  });
  it("formats elapsed time", () => {
    expect(formatElapsed(30)).toBe("+30 s");
    expect(formatElapsed(600)).toBe("+10 min");
    expect(formatElapsed(86400 * 3)).toBe("+3.0 days");
    expect(formatElapsed(3.156e7 * 2)).toBe("+2.00 yr");
  });
  it("formats counts compactly", () => {
    expect(formatCount(9500)).toBe("9,500");
    expect(formatCount(48200)).toBe("48k");
    expect(formatCount(1.25e6)).toBe("1.3M");
  });
  it("describes orbital lifetime", () => {
    expect(lifetimeWords(400)).toMatch(/year/);
    expect(lifetimeWords(850)).toMatch(/centuries/);
    expect(lifetimeWords(36000)).toMatch(/forever/);
  });
});

describe("heat-map colormap", () => {
  it("runs from deep blue to pink and clamps", () => {
    expect(colormap(-1)).toEqual([6, 26, 47]);
    expect(colormap(0.5)).toEqual([143, 211, 255]);
    expect(colormap(2)[0]).toBeGreaterThan(250);
  });
});

describe("misc", () => {
  it("guesses London for UTC and Tokyo for UTC+9", () => {
    expect(CITIES[guessHomeCity(0)][0]).toBe("London");
    expect(CITIES[guessHomeCity(-540)][0]).toBe("Tokyo");
  });
  it("Starlink dodges about every 76 seconds", () => {
    expect(secondsPerManoeuvre()).toBeCloseTo(75.9, 0);
  });
});
