/**
 * The 60-second guided tour: a list of timed steps, each setting camera, highlight
 * and time warp. A step is just data plus a callback, so adding one is a few lines.
 */
import { state } from "./state.js";
import { BREAKUPS } from "./globe.js";

export function createTour(globe, census) {
  const cap = document.getElementById("cap"),
    capText = document.getElementById("capT");
  const STEPS = [
    {
      text: "This is every tracked object around Earth tonight. Blue dots are working satellites, pink is junk: dead satellites, spent rocket stages and fragments.",
      seconds: 7,
      run: () => {
        state.selBin = -1;
        state.zoomTarget = 1;
        globe.setSpeedExp(2.3);
      },
    },
    {
      text: "Two in three working satellites are Starlink, flying in tight shells between 480 and 570 km. This is the busiest stretch of sky ever.",
      seconds: 7,
      run: () => {
        state.selBin = 4;
        state.selSpan = 3;
        state.zoomTarget = 1.15;
      },
    },
    {
      text: "At 850 km the haze is mostly wreckage: a 2007 missile test and a 2009 collision. Air is too thin here to pull it down for decades.",
      seconds: 7,
      run: () => {
        state.selBin = 11;
        state.selSpan = 2;
      },
    },
    {
      text: "Pull back. Navigation satellites circle at 20,000 km and a ring of geostationary satellites hangs at 35,786 km, but most of the risk lives close in.",
      seconds: 7,
      run: () => {
        state.selBin = -1;
        state.selSpan = 1;
        state.zoomTarget = 0.17;
      },
    },
    {
      text: "Now two satellites collide at 550 km. Every fragment leaves at a slightly different speed.",
      seconds: 6,
      run: () => {
        state.zoomTarget = 1;
        globe.breakup(BREAKUPS[0]);
        globe.hideToast();
      },
    },
    {
      text: "Fast-forward a few days. The pieces drift apart along the orbit until the debris forms a ring around the whole planet.",
      seconds: 8,
      run: () => globe.setSpeedExp(4.7),
    },
    {
      text: "Six months on, the slight bulge at Earth's equator has twisted each fragment's orbit a different amount. The ring has become a shell between 53°N and 53°S that every satellite at that height has to cross.",
      seconds: 9,
      run: () => globe.setSpeedExp(6.3),
    },
    {
      text: "Your turn. Tap any dot to see what it is, pick a city to see the sky above it, or scroll down to play 200 years forward.",
      seconds: 7,
      run: () => globe.setSpeedExp(2.3),
    },
  ];

  let index = -1,
    timer = 0;
  function step() {
    clearTimeout(timer);
    if (index >= STEPS.length) return stop();
    const s = STEPS[index];
    cap.hidden = false;
    capText.textContent = s.text;
    s.run();
    census.highlight(state.selBin, state.selSpan);
    timer = setTimeout(() => {
      index++;
      step();
    }, s.seconds * 1000);
  }
  function stop() {
    clearTimeout(timer);
    index = -1;
    cap.hidden = true;
  }
  document.getElementById("tour").onclick = () => {
    index = 0;
    globe.resetView();
    globe.scrollIntoView();
    step();
  };
  document.getElementById("capX").onclick = stop;
  return { stop, isIdle: () => cap.hidden };
}
