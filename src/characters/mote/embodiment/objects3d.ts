/**
 * 3D objects for Mote's dots (docs/DISPLAYS.md, "3D objects"): original point sets, authored as
 * code, in body units around the centre with y up and z toward the viewer. The body turns and
 * projects them; it doesn't know what they are.
 */

export interface Point3 {
  x: number;
  y: number;
  z: number;
  /** Points in the same line group are joined to their nearest neighbours (a fold, a contour). */
  line?: number;
}

/** Deterministic, so the same budget always gives the same brain (tests, approved looks). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pick `n` well-spread points from candidates (farthest-point sampling): even coverage, no clumps. */
function spread(cands: readonly Point3[], n: number): Point3[] {
  if (cands.length <= n) return [...cands];
  const out: Point3[] = [cands[0]!];
  const best = cands.map((c) => (c.x - out[0]!.x) ** 2 + (c.y - out[0]!.y) ** 2 + (c.z - out[0]!.z) ** 2);
  while (out.length < n) {
    let bi = 0;
    for (let i = 1; i < cands.length; i++) if (best[i]! > best[bi]!) bi = i;
    const p = cands[bi]!;
    out.push(p);
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i]!;
      const d = (c.x - p.x) ** 2 + (c.y - p.y) ** 2 + (c.z - p.z) ** 2;
      if (d < best[i]!) best[i] = d;
    }
  }
  return out;
}

/**
 * One hemisphere's surface for a direction (unit vector, x = outward, y = up, z = front–back):
 * longer than wide, flatter underneath, fuller at the back, with the temporal lobe bulging low
 * at the side. `side` is -1 (left) or 1 (right).
 */
function hemisphere(side: number, dx: number, dy: number, dz: number): Point3 {
  const out = dx * side; // > 0 facing outward, < 0 facing the other hemisphere
  const W = out > 0 ? 0.46 : 0.36;
  const H = dy > 0 ? 0.7 : 0.46;
  const L = dz < 0 ? 1.04 : 0.96;
  const temporal = 0.14 * Math.max(0, -dy) ** 0.6 * Math.max(0, out) * Math.max(0, 1 - Math.abs(dz + 0.05) * 1.5);
  return { x: side * 0.36 + dx * (W + temporal), y: dy * H, z: dz * L };
}

/** Folds: a ridge pattern on the surface. Dots sit on thin ridge lines, so the gaps read as sulci. */
function fold(p: Point3): number {
  return (
    Math.sin(p.x * 6.8 + p.y * 2.6 + 0.6 * Math.sin(p.z * 3.1)) +
    Math.sin(p.z * 6.2 - p.y * 3.9 + 1.3) +
    0.7 * Math.sin((Math.abs(p.x) + p.z) * 4.9 + p.y * 6.4 + 0.4)
  );
}

const cache = new Map<number, Point3[]>();

/**
 * A brain from `budget` dots: two hemispheres with a groove between them and folded ridges,
 * a cerebellum tucked under the back and a short brainstem. Roughly 2.1 units front to back.
 */
export function brainPoints(budget: number): Point3[] {
  const n = Math.max(24, Math.floor(budget));
  const hit = cache.get(n);
  if (hit) return hit;
  const rand = rng(0xb2a1);
  const cortexCands: Point3[] = [];
  const shellCands: Point3[] = [];
  const cerebellumCands: Point3[] = [];
  for (let i = 0; i < 24000; i++) {
    // Uniform direction, on one hemisphere or the other.
    const side = i % 2 ? 1 : -1;
    const u = rand() * 2 - 1;
    const a = rand() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const dx = s * Math.cos(a);
    const dy = u;
    const dz = s * Math.sin(a);
    // The inner wall faces the other hemisphere and is never seen: leave it out, so the
    // longitudinal fissure shows as a clean gap down the middle.
    if (dx * side < -0.45) continue;
    const p = hemisphere(side, dx, dy, dz);
    // Underneath, at the back, the cerebellum takes over.
    if (p.y < -0.2 && p.z < -0.5) continue;
    // Most dots sit on thin ridges (the folds have to survive being spread out); a few on the
    // plain surface keep the outline whole.
    if (i % 5 === 0) shellCands.push(p);
    if (Math.abs(fold(p)) > 0.17) continue;
    cortexCands.push(p);
  }
  for (let i = 0; i < 2500; i++) {
    const u = rand() * 2 - 1;
    const a = rand() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const p = { x: s * Math.cos(a) * 0.52, y: -0.38 + u * 0.24, z: -0.62 + s * Math.sin(a) * 0.32 };
    // Fine horizontal folia.
    if (Math.abs(Math.sin(p.y * 38)) > 0.55) continue;
    cerebellumCands.push(p);
  }
  const stemN = Math.max(3, Math.round(n * 0.04));
  const cerebN = Math.max(6, Math.round(n * 0.13));
  const stem: Point3[] = [];
  for (let i = 0; i < stemN; i++) {
    const t = i / Math.max(1, stemN - 1);
    const a = i * 2.4;
    stem.push({ x: 0.09 * Math.cos(a), y: -0.42 - 0.42 * t, z: -0.28 - 0.12 * t + 0.09 * Math.sin(a) });
  }
  const shellN = Math.round(n * 0.18);
  const tag = (pts: Point3[], line: number) => pts.map((q) => ({ ...q, line }));
  const out = [
    ...tag(spread(cortexCands, n - stemN - cerebN - shellN), 1), // the folds, drawn as lines
    ...spread(shellCands, shellN), // loose dots that hold the outline
    ...tag(spread(cerebellumCands, cerebN), 2),
    ...tag(stem, 3),
  ];
  cache.set(n, out);
  return out;
}

// ── objects converted from original low-poly models (scripts/obj-to-points.mjs) ──

/** A smooth edge: [a(3), b(3), n1(3), n2(3)], the faces' directions on either side. */
export type OutlineEdge = readonly number[];

interface ObjectFile {
  id: string;
  source: string;
  points: Point3[];
  outline?: OutlineEdge[];
}

const FILES = import.meta.glob<ObjectFile>('./objects/*.json', { eager: true, import: 'default' });

/** Converted 3D objects by id (from `objects/*.json`), checked on load. */
export const OBJECTS: ReadonlyMap<string, ObjectFile> = new Map(
  Object.values(FILES)
    .filter((f) => f && typeof f.id === 'string' && Array.isArray(f.points) && f.points.length >= 12)
    .map((f) => [
      f.id,
      {
        ...f,
        points: f.points.filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z) && Math.max(Math.abs(q.x), Math.abs(q.y), Math.abs(q.z)) <= 1.5),
        outline: (Array.isArray(f.outline) ? f.outline : []).filter((e) => Array.isArray(e) && e.length === 12 && e.every((v) => Number.isFinite(v) && Math.abs(v) <= 1.5)).slice(0, 2000),
      },
    ]),
);

/** A converted object's smooth edges (for its outline as it turns); none for the brain. */
export function objectOutline(id: string): readonly OutlineEdge[] {
  return OBJECTS.get(id)?.outline ?? [];
}

/** Any 3D object's points by id ('brain' is built in code), for `budget` dots, or null if unknown. */
export function objectPoints(id: string, budget: number): Point3[] | null {
  if (id === 'brain') return brainPoints(budget);
  const f = OBJECTS.get(id);
  if (!f) return null;
  if (f.points.length <= budget) return f.points;
  // More points than dots: keep an even share, lines and surface alike.
  return f.points.filter((_, i) => Math.floor((i * budget) / f.points.length) !== Math.floor(((i - 1) * budget) / f.points.length));
}
