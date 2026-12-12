/**
 * Regenerate the README images from a production build.
 *
 *   npm run build
 *   npm i --no-save playwright && npx playwright install chromium   # once
 *   npm run screenshots
 *
 * Writes docs/*.jpg and, if ffmpeg is on PATH, docs/breakup.gif.
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const page_url = "file://" + resolve(root, "dist/index.html");
const out = resolve(root, "docs");
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
await page.goto(page_url);
await page.waitForTimeout(2500);
const stage = page.locator("#stage");
const shot = (loc, name) => loc.screenshot({ path: `${out}/${name}.jpg`, type: "jpeg", quality: 80 });
const hideToast = () => page.evaluate(() => document.querySelector("#toast").classList.remove("on"));

await shot(stage, "globe");

// a break-up, fast-forwarded until the fragment ring has become a shell
await page.click('[data-b="0"]');
await page.waitForTimeout(400);
await page.evaluate(() => (window.__orbit.state.simT += 86400 * 120));
await hideToast();
await page.waitForTimeout(800);
await shot(stage, "breakup-shell");

// city view
await page.selectOption("#city", { label: "Tokyo" });
await page.waitForTimeout(2500);
await hideToast();
await shot(stage, "city");
await page.selectOption("#city", "0");

await page.locator("#nightsky").scrollIntoViewIfNeeded();
await page.click('[data-j="dusk"]');
await page.waitForTimeout(4000);
await shot(page.locator("#nightsky"), "sky");

await page.locator("#future").scrollIntoViewIfNeeded();
await page.waitForTimeout(1500);
await shot(page.locator("#future"), "sandbox");

// animated GIF: a collision cloud smearing into a ring
if (process.env.SKIP_GIF !== "1") {
  const gifPage = await browser.newPage({ viewport: { width: 720, height: 600 } });
  await gifPage.goto(page_url);
  await gifPage.waitForTimeout(2000);
  await gifPage.evaluate(() => {
    document.querySelector("#toast").style.display = "none";
  });
  await gifPage.click('[data-b="0"]');
  const frames = resolve(out, ".frames");
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames);
  for (let i = 0; i < 60; i++) {
    // ramp time warp from 200× to ~2M× so the cloud wraps the planet
    await gifPage.evaluate(
      (v) => {
        const s = document.getElementById("spd");
        s.value = v;
        s.dispatchEvent(new Event("input"));
      },
      2.3 + (i / 60) * 4,
    );
    await gifPage.locator("#stage").screenshot({ path: `${frames}/f${String(i).padStart(3, "0")}.png` });
  }
  await gifPage.close();
  if (existsSync("/usr/bin/ffmpeg") || process.env.FFMPEG) {
    const ff = process.env.FFMPEG || "ffmpeg";
    execFileSync(ff, [
      "-y",
      "-loglevel",
      "error",
      "-framerate",
      "10",
      "-i",
      `${frames}/f%03d.png`,
      "-vf",
      "fps=10,scale=480:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=bayer:bayer_scale=4",
      `${out}/breakup.gif`,
    ]);
  }
  rmSync(frames, { recursive: true, force: true });
}
await browser.close();
console.log("wrote", out);
