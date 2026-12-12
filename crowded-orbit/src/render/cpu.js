/**
 * CPU fallback renderer: writes square dots straight into an ImageData pixel buffer.
 *
 * Calling ctx.fillRect 100,000 times a frame is slow because each call goes through
 * the canvas state machine. Writing 32-bit RGBA words into a Uint32Array view of
 * ImageData and blitting once is several times faster.
 */

/** An offscreen canvas plus a Uint32 view of its pixels. */
export function createPointLayer(width, height) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const x = c.getContext("2d");
  const id = x.createImageData(width, height);
  return { c, x, id, u: new Uint32Array(id.data.buffer), w: width, h: height };
}

const cache = new Map();
/**
 * Pack "#rrggbb" + alpha into one little-endian ABGR word, the byte order of
 * ImageData on every mainstream (little-endian) platform. Memoised.
 */
export function packRGBA(hex, alpha) {
  const key = hex + alpha;
  let v = cache.get(key);
  if (v === undefined) {
    const n = parseInt(hex.slice(1), 16);
    v = ((Math.round(alpha * 255) << 24) | ((n & 255) << 16) | (((n >> 8) & 255) << 8) | (n >> 16)) >>> 0;
    cache.set(key, v);
  }
  return v;
}

/**
 * Plot every point of a buffer as a size×size square (CSS px, scaled by dpr).
 * Later writes overwrite earlier ones; there is no blending, which is fine for dots.
 * @param {{u:Uint32Array, w:number, h:number}} layer
 * @param {{a:Float32Array, n:number}} pts interleaved x,y screen coordinates
 */
export function plotSquares(layer, pts, size, color, dpr) {
  const a = pts.a,
    u = layer.u,
    w = layer.w,
    h = layer.h,
    s = Math.max(1, Math.round(size * dpr + 0.4)),
    o = s / 2;
  for (let i = 0; i < pts.n; i++) {
    const x0 = (a[i * 2] * dpr - o) | 0,
      y0 = (a[i * 2 + 1] * dpr - o) | 0;
    if (x0 < 0 || y0 < 0 || x0 + s > w || y0 + s > h) continue;
    let p = y0 * w + x0;
    for (let j = 0; j < s; j++, p += w) for (let q = 0; q < s; q++) u[p + q] = color;
  }
}

/** Growable list of 2D points backed by one Float32Array. */
export const createPointList = (capacity) => ({ a: new Float32Array(capacity * 2), n: 0 });
export function pushPoint(list, x, y) {
  list.a[list.n * 2] = x;
  list.a[list.n * 2 + 1] = y;
  list.n++;
}
