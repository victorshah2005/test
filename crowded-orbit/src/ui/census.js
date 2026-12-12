/** Altitude census: one clickable bar per 50 km shell; clicking highlights it on the globe. */
import { state } from "./state.js";

export function createCensus(bins, globe) {
  const el = document.getElementById("census");
  const max = Math.max(...bins.map((b) => b.a + b.d));
  el.innerHTML = bins
    .map((b, k) => ({ b, k }))
    .reverse()
    .map(
      ({ b, k }) =>
        `<button class="crow" data-k="${k}" aria-label="${b.lo} to ${b.lo + 50} km: ${b.a} working, ${b.d} debris"><span class="lab">${b.lo % 250 === 0 ? b.lo + " km" : ""}</span><span class="bar"><span style="width:${(b.a / max) * 100}%;background:var(--sky)"></span><span style="width:${(b.d / max) * 100}%;background:var(--pink)"></span></span><span class="n">${(b.a + b.d).toLocaleString()}</span></button>`,
    )
    .join("");

  function highlight(bin, span = 1) {
    el.querySelectorAll(".crow").forEach((c) => {
      const k = +c.dataset.k;
      c.classList.toggle("sel", bin >= 0 && k >= bin && k < bin + span);
    });
  }
  el.addEventListener("click", (e) => {
    const r = e.target.closest(".crow");
    if (!r) return;
    const k = +r.dataset.k;
    state.selSpan = 1;
    state.selBin = state.selBin === k ? -1 : k;
    highlight(state.selBin);
    if (state.selBin >= 0) {
      state.zoomTarget = 1;
      globe?.scrollIntoView();
    }
  });
  return { highlight };
}
