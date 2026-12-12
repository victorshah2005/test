/**
 * Off-main-thread runner for the sandbox. Each job type keeps only its newest
 * request: when the sliders move, older answers are dropped on arrival.
 *
 * The worker is inlined into the single-file build (Vite `?worker&inline`), so the
 * artifact stays one HTML file. If workers are unavailable (old browser, strict
 * sandbox, or node tests) every call falls back to the chunked main-thread code.
 */
import { runEnsembleAsync } from "./ensemble.js";
import { requirementsAsync } from "./requirements.js";

const FALLBACK = {
  ensemble: (params, onDone) => runEnsembleAsync(params, { onDone }),
  requirements: (params, onDone) => requirementsAsync(params, { onDone }),
};

export function createOffload({ delay = 150, load = defaultLoad } = {}) {
  let worker = null,
    state = "idle", // idle | loading | ready | failed
    seq = 0;
  const latest = {}, // type -> newest id
    pending = new Map(), // id -> {type, params, onDone}
    queued = []; // requests made while the worker is still loading

  function fail() {
    state = "failed";
    worker?.terminate();
    worker = null;
    // Re-run whatever was outstanding on the main thread.
    for (const [id, job] of pending)
      if (latest[job.type] === id) job.cancel = FALLBACK[job.type](job.params, job.onDone);
    pending.clear();
    for (const j of queued.splice(0)) j.cancel = FALLBACK[j.type](j.params, j.onDone);
  }

  function start() {
    state = "loading";
    load()
      .then((W) => {
        worker = new W();
        worker.onmessage = ({ data }) => {
          const job = pending.get(data.id);
          pending.delete(data.id);
          if (!job || latest[data.type] !== data.id) return; // superseded
          if (data.error) return fail();
          job.onDone(data.result);
        };
        worker.onerror = (e) => {
          e.preventDefault?.();
          fail();
        };
        state = "ready";
        for (const j of queued.splice(0)) post(j);
      })
      .catch(fail);
  }

  function post(job) {
    pending.set(job.id, job);
    worker.postMessage({ id: job.id, type: job.type, params: job.params });
  }

  /** Queue a job; returns a cancel function. */
  function run(type, params, onDone) {
    const id = ++seq;
    latest[type] = id;
    const job = { id, type, params, onDone, cancel: () => {}, timer: 0 };
    if (state === "failed") {
      job.cancel = FALLBACK[type](params, onDone);
    } else {
      // A short debounce: dragging a slider sends one job, not twenty.
      job.timer = setTimeout(() => {
        if (latest[type] !== id) return;
        if (state === "idle") start();
        if (state === "ready") post(job);
        else if (state === "failed") job.cancel = FALLBACK[type](params, onDone);
        else queued.push(job);
      }, delay);
    }
    return () => {
      clearTimeout(job.timer);
      if (latest[type] === id) latest[type] = 0;
      job.cancel();
      pending.delete(id);
      const q = queued.indexOf(job);
      if (q >= 0) queued.splice(q, 1);
    };
  }

  return {
    run,
    get mode() {
      return state === "failed" ? "main thread" : "worker";
    },
  };
}

function defaultLoad() {
  if (typeof Worker === "undefined") return Promise.reject(new Error("no Worker"));
  return import("./worker.js?worker&inline").then((m) => m.default);
}
