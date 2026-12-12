/**
 * The vertex shader re-implements the orbit maths in GLSL. These tests make sure the
 * constants it uses match the JS ones, so the GPU and CPU paths can't silently disagree
 * (picking uses CPU positions, drawing uses GPU positions).
 */
import { describe, it, expect } from "vitest";
import { VERTEX_SHADER } from "../src/render/shaders.js";
import { MU_EARTH, EARTH_RADIUS_KM, J2, DEG } from "../src/core/constants.js";
import { hexToRgb } from "../src/render/webgl.js";

const glslConst = (name) => {
  const m = VERTEX_SHADER.match(new RegExp(`\\b${name}\\s*=\\s*([0-9.eE+-]+)`));
  if (!m) throw new Error(`constant ${name} not found in shader`);
  return parseFloat(m[1]);
};

describe("vertex shader constants", () => {
  it("uses the same μ, Earth radius and J2 as core/constants.js", () => {
    expect(glslConst("MU")).toBe(MU_EARTH);
    expect(glslConst("RE")).toBe(EARTH_RADIUS_KM);
    expect(glslConst("J2")).toBe(J2);
  });
  it("uses sin(10°) for the city horizon cut-off", () => {
    expect(glslConst("SIN10")).toBeCloseTo(Math.sin(10 * DEG), 6);
  });
  it("declares 9 colour slots: 8 groups + the untracked layer", () => {
    expect(VERTEX_SHADER).toMatch(/uCol\[9\]/);
  });
});

describe("hexToRgb", () => {
  it("converts #rrggbb to 0..1 floats", () => {
    expect(hexToRgb("#ff8000")).toEqual([1, 128 / 255, 0]);
  });
});
