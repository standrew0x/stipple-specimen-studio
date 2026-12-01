# Stipple Specimen Studio

Turn any 3D model into a slowly rotating "museum specimen" printed in 1-bit stipple: photocopy grain, paper, dust, a faint layout grid and glitching monospace catalogue labels. Everything is live and adjustable, and it exports a frame-exact H.264 MP4 loop in the browser.

**Live:** <https://standrew0x.github.io/stipple-specimen-studio/>

## Run locally

It's a static page with no build step. Serve the folder and open it:

```sh
python -m http.server 8791
```

Then go to <http://localhost:8791>. MP4 export needs Chrome or Edge (WebCodecs).

## Use

- **Object:** presets for a portable SSD, an SD card and a UPS cabinet. "Open .glb…" or drag a `.glb` onto the page to load your own. Models are normalised to unit height and centred.
- **Viewport:** drag to turn and tilt the object on top of the animation, use the wheel to scale, double-click to reset. Space plays or pauses; arrow keys step frames.
- **Motion:** loop length, turns, start angle, tilt, roll, float, camera pitch, lens.
- **Light:** key direction and strength, rim, fill, reflections.
- **Stipple:** dot size, black point, ink ceiling, tone gamma, ink bloom, edge ink, clumping, boil (how often the grain re-rolls).
- **Paper:** paper and ink colours, mottle, dust, grid, scan wobble.
- **Type:** font size, decode-in, glitch, and an editable label list placed on a 1080 grid.
- **Output:** square, 4:5, 9:16, 16:9 or 2160² at 24/25/30/60 fps. "Export MP4 loop" renders every frame in order, so the file is exact however long encoding takes. "Save PNG frame" saves a still. Settings save and load as JSON, and your last session is remembered locally.

Tip: white models dissolve into the paper, so lower **Albedo**. Very dark models go solid, so raise it.

## How it works

Scene → MSAA render target → ink pass at dot-cell resolution (box average, luminance, black point, gamma, ceiling) → separable blur at quarter resolution (bloom and edge source) → final pass (per-cell hash mixed with value noise as the threshold, paper mottle, grid, dust, label canvas, wobble). Each frame is a pure function of (settings, frame index), which is what makes the export frame-exact.

## Credits

- Look inspired by the analog "specimen" studies of designer Erman Malak.
- [three.js](https://threejs.org) 0.187.0 (MIT) and [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) (MIT) are vendored in `vendor/`.
- The SSD and SD card models were modelled procedurally in Blender for this project. Their labels are stylised recreations for illustration; SanDisk is a trademark of its owner and this project is not affiliated with it.

## License

MIT
