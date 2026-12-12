/**
 * Shared, mutable UI state for the globe and the panels that steer it (tour, census,
 * sky view). One plain object keeps it easy to inspect in devtools: type
 * `__orbit.state` in the console.
 */
export const state = {
  simT: 0, // simulated seconds since page load
  speed: 200, // time warp
  yaw: -0.6,
  pitch: 0.38,
  zoom: 1, // eased toward zoomTarget each frame
  zoomTarget: 1,
  selBin: -1, // highlighted census shell, -1 = none
  selSpan: 1, // how many shells the highlight covers
  city: 0, // index into CITIES, 0 = off
  follow: false, // camera tracks the selected city
  plansOn: false, // show filed megaconstellations
  showSmall: false, // show 1.5M untracked fragments
  exactNext: true, // force exact trig on the next frame
  lastSim: 0, // simT when CPU positions were last computed
  skyVisible: false, // all-sky canvas on screen
  frame: 0,
};
