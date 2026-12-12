# Crowded orbit

An explorable of low Earth orbit: a canvas globe with ~47,000 tracked objects (up to ~106,000 with every filed constellation plan), break-up buttons, an altitude census, a Starlink dodge counter, the CRASH Clock, an all-sky "Look up" view for your city, and a 200-year Kessler shell-model sandbox.

Open `index.html` in any browser. It is one self-contained file; the only external request is Google Fonts.

## Source

`index.html` is built from the parts in `src/`:

- `head.html`, `body.html`: markup and styles
- `model.js`: the Kessler shell model (only the block between `MODEL START` and `MODEL END` is inlined)
- `app.js`: globe renderer, tour, sandbox and UI
- `land.txt`: raw continent dot data already embedded in `app.js`, kept for reference

Run `sh src/build.sh` (needs Node for the syntax check) to regenerate `index.html`.

Main data sources: CelesTrak active catalogue, ESA space environment figures, Jonathan McDowell's launch and object counts, SpaceX manoeuvre reports, the CRASH Clock paper.
