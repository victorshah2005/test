import { describe, it, expect } from "vitest";
import { createOffload } from "../src/sim/offload.js";
import { handle, ensembleJob } from "../src/sim/jobs.js";
import { paramsFrom, PRESETS } from "../src/ui/sandbox.js";

const p = { ...paramsFrom(PRESETS[0].v), years: 20 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** A stand-in Worker that runs the real job handler asynchronously. */
function fakeWorkerLoader(log = []) {
  class W {
    postMessage(msg) {
      log.push(msg);
      setTimeout(() => this.onmessage({ data: handle(structuredClone(msg)) }), 1);
    }
    terminate() {}
  }
  return () => Promise.resolve(W);
}

describe("jobs", () => {
  it("rejects unknown job types", () => {
    expect(handle({ id: 1, type: "nope", params: {} }).error).toMatch(/unknown/);
  });
  it("job results survive structured cloning (what postMessage does)", () => {
    const r = handle({ id: 1, type: "ensemble", params: p });
    expect(structuredClone(r)).toEqual(r);
    expect(r.result.mid.length).toBe(r.result.lo.length);
  });
});

describe("offload", () => {
  it("returns the same answer through the worker as on the main thread", async () => {
    const off = createOffload({ delay: 0, load: fakeWorkerLoader() });
    const got = await new Promise((res) => off.run("ensemble", p, res));
    expect(got).toEqual(ensembleJob(p));
    expect(off.mode).toBe("worker");
  });

  it("drops superseded answers and debounces slider drags", async () => {
    const log = [];
    const off = createOffload({ delay: 5, load: fakeWorkerLoader(log) });
    const seen = [];
    for (let L = 1000; L <= 5000; L += 1000) off.run("requirements", { ...p, launches: L }, (r) => seen.push(r));
    await wait(400);
    expect(log.length).toBe(1); // only the last slider value was sent
    expect(log[0].params.launches).toBe(5000);
    expect(seen.length).toBe(1);
  });

  it("falls back to the main thread when workers are unavailable", async () => {
    const off = createOffload({ delay: 0, load: () => Promise.reject(new Error("blocked")) });
    const got = await new Promise((res) => off.run("ensemble", p, res));
    expect(got).toEqual(ensembleJob(p));
    expect(off.mode).toBe("main thread");
  });

  it("cancel stops a queued job from reporting", async () => {
    const off = createOffload({ delay: 0, load: fakeWorkerLoader() });
    let called = false;
    const cancel = off.run("ensemble", p, () => (called = true));
    cancel();
    await wait(100);
    expect(called).toBe(false);
  });
});
