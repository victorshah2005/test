/** [name, latitude°, longitude°]. Index 0 is the placeholder for "no city". */
export const CITIES = [
  ["Your sky over…", 0, 0],
  ["New York", 40.71, -74.01],
  ["Los Angeles", 34.05, -118.24],
  ["São Paulo", -23.55, -46.63],
  ["London", 51.51, -0.13],
  ["Lagos", 6.52, 3.38],
  ["Nairobi", -1.29, 36.82],
  ["Dubai", 25.2, 55.27],
  ["Mumbai", 19.08, 72.88],
  ["Beijing", 39.9, 116.4],
  ["Tokyo", 35.68, 139.69],
  ["Sydney", -33.87, 151.21],
  ["Reykjavík", 64.15, -21.94],
];

/** Pick the city whose longitude is closest to the browser's time-zone offset. */
export function guessHomeCity(tzOffsetMinutes, fallback = 4) {
  const lon = -tzOffsetMinutes / 4;
  let best = fallback,
    bestD = 1e9;
  CITIES.forEach((c, i) => {
    if (!i) return;
    const d = Math.abs(((c[2] - lon + 540) % 360) - 180);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}
