/**
 * WebGL point renderer. Returns null when WebGL is unavailable or the shaders fail,
 * and the caller falls back to the CPU renderer.
 */
import { VERTEX_SHADER, FRAGMENT_SHADER } from "./shaders.js";
import { EARTH_RADIUS_KM as RE, TAU } from "../core/constants.js";
import { wrapAngle } from "../core/orbit.js";

const ATTRS = ["aA", "aI", "aO", "aU", "aG"];
const UNIFORMS = [
  "uT",
  "uCy",
  "uSy",
  "uCp",
  "uSp",
  "uS",
  "uW",
  "uH",
  "uDpr",
  "uSz",
  "uLo",
  "uHi",
  "uBand",
  "uCityOn",
  "uSun",
  "uCity",
  "uCol",
];
/** Group slot used for the untracked-fragment layer (one past the catalogue groups). */
export const SMALL_SLOT = 8;
/** float32 loses precision as t grows, so the buffer is rebased when t drifts this far (s). */
const REBASE_AFTER = 4e5;

export const hexToRgb = (h) => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

export function createGLRenderer(canvas) {
  let gl = null;
  try {
    gl = canvas.getContext("webgl", { antialias: false, alpha: true });
  } catch {
    /* no WebGL */
  }
  if (!gl) return null;
  const loc = {};
  let prog;
  try {
    prog = gl.createProgram();
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (err) {
    console.warn("WebGL off", err.message);
    return null;
  }
  gl.useProgram(prog);
  for (const n of ATTRS) loc[n] = gl.getAttribLocation(prog, n);
  for (const n of UNIFORMS) loc[n] = gl.getUniformLocation(prog, n);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const catBuf = gl.createBuffer();
  let smallBuf = null,
    smallCount = 0,
    uploaded = 0,
    tBase = 0,
    dirty = true;

  /**
   * Pack the catalogue into an interleaved vertex buffer: [a, i, Ω, u, group] per object.
   * Angles are advanced to tBase on the CPU (in float64) so the shader only has to add
   * a small n·Δt, which keeps float32 precise.
   */
  function upload(cat, end, t) {
    tBase = t;
    const f = new Float32Array(end * 5);
    for (let k = 0; k < end; k++) {
      const o = k * 5;
      f[o] = cat.a[k] || RE + 1000;
      f[o + 1] = Math.acos(Math.max(-1, Math.min(1, cat.cosInc[k])));
      f[o + 2] = wrapAngle(cat.raan0[k] + cat.raanRate[k] * t);
      f[o + 3] = wrapAngle(cat.u0[k] + cat.n[k] * t);
      f[o + 4] = cat.a[k] ? cat.group[k] : 7;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, catBuf);
    gl.bufferData(gl.ARRAY_BUFFER, f, gl.DYNAMIC_DRAW);
    uploaded = end;
    dirty = false;
  }

  /**
   * Build the 1.5 million untracked 1-10 cm fragments once: each copies the orbit of a
   * random tracked debris object (below 2,200 km) with some scatter.
   */
  function buildSmall(cat, end, debrisGroup, { rng, gauss }, count = 1500000) {
    if (smallBuf) return;
    const parents = [];
    for (let k = 0; k < end; k++) if (cat.group[k] === debrisGroup && cat.a[k] - RE < 2200) parents.push(k);
    const f = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const k = parents[(rng() * parents.length) | 0],
        o = i * 4;
      let a = cat.a[k] + gauss() * 45;
      if (a < RE + 200) a = RE + 200 + rng() * 60;
      f[o] = a;
      f[o + 1] = Math.acos(cat.cosInc[k]) + gauss() * 0.035;
      f[o + 2] = rng() * TAU;
      f[o + 3] = rng() * TAU;
    }
    smallBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, smallBuf);
    gl.bufferData(gl.ARRAY_BUFFER, f, gl.STATIC_DRAW);
    smallCount = count;
  }

  function bind(buf, stride, withGroup) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    ["aA", "aI", "aO", "aU"].forEach((n, i) => {
      gl.enableVertexAttribArray(loc[n]);
      gl.vertexAttribPointer(loc[n], 1, gl.FLOAT, false, stride * 4, i * 4);
    });
    if (withGroup) {
      gl.enableVertexAttribArray(loc.aG);
      gl.vertexAttribPointer(loc.aG, 1, gl.FLOAT, false, stride * 4, 16);
    } else {
      gl.disableVertexAttribArray(loc.aG);
      gl.vertexAttrib1f(loc.aG, SMALL_SLOT);
    }
  }

  /**
   * Draw one frame.
   * @param {object} f frame parameters: cat, end, t, cam, scale, W, H, dpr, size,
   *   colors (Float32Array(36) rgba per slot), band {on, lo, hi}, city (unit vector or null), sun, showSmall
   */
  function draw(f) {
    const w = Math.round(f.W * f.dpr),
      h = Math.round(f.H * f.dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (dirty || f.end !== uploaded || Math.abs(f.t - tBase) > REBASE_AFTER) upload(f.cat, f.end, f.t);
    gl.useProgram(prog);
    gl.uniform4fv(loc.uCol, f.colors);
    gl.uniform1f(loc.uCy, f.cam.cy);
    gl.uniform1f(loc.uSy, f.cam.sy);
    gl.uniform1f(loc.uCp, f.cam.cp);
    gl.uniform1f(loc.uSp, f.cam.sp);
    gl.uniform1f(loc.uS, f.scale);
    gl.uniform1f(loc.uW, f.W);
    gl.uniform1f(loc.uH, f.H);
    gl.uniform1f(loc.uDpr, f.dpr);
    gl.uniform1f(loc.uBand, f.band.on ? 1 : 0);
    gl.uniform1f(loc.uLo, f.band.lo);
    gl.uniform1f(loc.uHi, f.band.hi);
    gl.uniform1f(loc.uCityOn, f.city ? 1 : 0);
    gl.uniform3fv(loc.uCity, f.city || [0, 0, 1]);
    gl.uniform3fv(loc.uSun, f.sun);
    if (f.showSmall && smallBuf) {
      bind(smallBuf, 4, false);
      gl.uniform1f(loc.uT, f.t % 1e6); // random phases, so wrapping t is invisible
      gl.uniform1f(loc.uSz, 1);
      gl.drawArrays(gl.POINTS, 0, smallCount);
    }
    bind(catBuf, 5, true);
    gl.uniform1f(loc.uT, f.t - tBase);
    gl.uniform1f(loc.uSz, f.size);
    gl.drawArrays(gl.POINTS, 0, uploaded);
  }

  return {
    draw,
    buildSmall,
    markDirty: () => (dirty = true),
  };
}
