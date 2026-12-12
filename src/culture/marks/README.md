# Brand marks (local only)

Logos are other companies' trademarks, and this repository is public, so marks are **not committed**.
Put one file per brand here as `<brand-id>.local.json` (git-ignored). The `brand-id` matches `BRANDS` in `../brands.ts`.
Without a file, that brand shows its colours only.

One shape of each kind is shown below. A mark is a few simple shapes in a box from −1 to 1 (y down), painted in order. Later shapes cover earlier ones, and `"color": "none"` cuts a gap.
Mote forms the mark from its own dots while it presents an answer about the brand. See `../brand-marks.ts` for the shapes and their limits.

```json
{ "brand": "example", "shapes": [
  { "kind": "rect", "x": -1, "y": -1, "w": 0.93, "h": 0.93, "color": "#f25022" },
  { "kind": "circle", "cx": 0, "cy": 0, "r": 1, "inner": 0.6, "from": 200, "to": 320, "color": "#ea4335" },
  { "kind": "wave", "side": "above", "cx": 0, "cy": 0, "r": 1, "y0": 0, "amp": 0.2, "cycles": 1, "phase": 0, "color": "#c9002b" },
  { "kind": "stroke", "points": [[-1, 1], [0, -1], [1, 1]], "width": 0.25, "color": "#ffc72c" }
] }
```

Files are validated on load; one that doesn't validate is skipped. Whether to publish recordings that show a mark is the owner's call.
