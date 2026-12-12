/** Static charts: growth in working satellites, launches per year, and the timeline. */
import { WORKING_SATELLITES, LAUNCHES, TIMELINE, STARLINK_MANOEUVRES } from "../data/history.js";

function bars(id, rows, className, highlightLast) {
  const max = Math.max(...rows.map((r) => r[1]));
  document.getElementById(id).innerHTML = rows
    .map(
      ([label, n], i) =>
        `<div class="gr"><span class="y">${label}</span><span class="b${className}${highlightLast && i === rows.length - 1 ? " now" : ""}" style="width:${(n / max) * 100}%">${n.toLocaleString()}</span></div>`,
    )
    .join("");
}

export function renderHistory() {
  bars("grow", WORKING_SATELLITES, "", true);
  bars("launch", LAUNCHES, " l", false);
  document.getElementById("tl").innerHTML = TIMELINE.map(
    ([y, t, hot]) => `<li class="${hot ? "hot" : ""}"><b>${y}</b>${t}</li>`,
  ).join("");
}

/** Seconds between Starlink collision-avoidance manoeuvres on average (~76 s). */
export const secondsPerManoeuvre = () => (STARLINK_MANOEUVRES.days * 86400) / STARLINK_MANOEUVRES.count;

/** Live counter of dodges since the page opened. */
export function startDodgeCounter() {
  const per = secondsPerManoeuvre();
  const t0 = performance.now();
  const count = document.getElementById("dodges"),
    bar = document.getElementById("dodgeBar"),
    next = document.getElementById("dodgeNext");
  setInterval(() => {
    const s = (performance.now() - t0) / 1000;
    count.textContent = Math.floor(s / per).toLocaleString();
    bar.style.width = ((s % per) / per) * 100 + "%";
    next.textContent = "next one in about " + Math.ceil(per - (s % per)) + " s";
  }, 250);
}
