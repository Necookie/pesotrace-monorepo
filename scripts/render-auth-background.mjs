/**
 * Renders the looping auth-page background from the still artwork.
 *
 *   FFMPEG_PATH=/path/to/ffmpeg node scripts/render-auth-background.mjs
 *
 * Reads   public/auth-background.jpg
 * Writes  public/auth-background.webm         (VP9, silent, seamless loop)
 *         public/auth-background-poster.webp  (frame 0 of the loop)
 *
 * The artwork is warped by a displacement field, and light pulses travel along
 * curves traced from the artwork itself. Everything is a function of the loop
 * phase with whole-number cycles, so the last frame flows into the first.
 *
 * No npm dependencies; ffmpeg (with libvpx-vp9 and libwebp) does the codecs.
 * Pass --preview <dir> to write the traced curves and a few stills instead.
 */
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const SOURCE = path.join(PUBLIC, "auth-background.jpg");

const SRC_W = 2400;
const SRC_H = 1792;
const OUT_W = 1920;
const OUT_H = 1434;
const FPS = 30;
const SECONDS = 12;
const FRAMES = FPS * SECONDS;
const TAU = Math.PI * 2;

// Slight zoom leaves a margin, so the warp never samples outside the artwork.
const ZOOM = 1.05;

const BLUE = [0, 82, 255];
const SOFT_BLUE = [60, 125, 255];

// Waypoints in source pixels; the tracer snaps them to the line and follows it.
// `offset` staggers the pulses; each makes one trip per loop.
const ROUTES = [
  {
    color: BLUE, radius: 5, strength: 1, offset: 0.05,
    points: [[1020, 1785], [1001, 1590], [1180, 1320], [1666, 1104], [1950, 910], [2180, 590], [2394, 516]],
  },
  {
    color: SOFT_BLUE, radius: 4, strength: 0.8, offset: 0.55,
    points: [[959, 1785], [934, 1635], [1280, 1500], [1530, 1270], [1657, 1012], [1780, 984], [2007, 1071], [2250, 1214]],
  },
  {
    color: SOFT_BLUE, radius: 4, strength: 0.8, offset: 0.3,
    points: [[4, 848], [212, 907], [512, 960], [812, 832], [1112, 431], [1402, 491], [1600, 320]],
  },
  {
    color: SOFT_BLUE, radius: 4, strength: 0.8, offset: 0.8,
    points: [[4, 1372], [226, 1183], [420, 1008], [660, 800], [740, 590], [952, 386], [1120, 290], [1300, 240]],
  },
];

// The dots in the artwork; each one emits a soft ring.
const NODES = [
  [226, 1183], [381, 689], [812, 832], [952, 386], [1402, 491],
  [1280, 1500], [1657, 1013], [2007, 1072], [2081, 538], [2265, 898],
];

function loadSource() {
  const { stdout, status, stderr, error } = spawnSync(
    FFMPEG,
    ["-v", "error", "-i", SOURCE, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    { maxBuffer: SRC_W * SRC_H * 3 + 1024 },
  );
  if (error) throw error;
  if (status !== 0) throw new Error(`ffmpeg could not read the artwork: ${stderr}`);
  if (stdout.length !== SRC_W * SRC_H * 3) throw new Error("Artwork size changed; update SRC_W/SRC_H.");

  // Store darkness rather than colour, and drop the JPEG's near-white noise:
  // it would otherwise crawl with the warp and waste bitrate.
  const ink = new Float32Array(stdout.length);
  for (let i = 0; i < stdout.length; i += 3) {
    const r = 255 - stdout[i];
    const g = 255 - stdout[i + 1];
    const b = 255 - stdout[i + 2];
    const keep = Math.min(1, Math.max(0, (Math.max(r, g, b) - 2) / 4));
    ink[i] = r * keep;
    ink[i + 1] = g * keep;
    ink[i + 2] = b * keep;
  }
  return ink;
}

class MinHeap {
  items = [];

  push(cost, value) {
    const { items } = this;
    let n = items.push([cost, value]) - 1;
    while (n > 0) {
      const parent = (n - 1) >> 1;
      if (items[parent][0] <= items[n][0]) break;
      [items[parent], items[n]] = [items[n], items[parent]];
      n = parent;
    }
  }

  pop() {
    const { items } = this;
    const top = items[0];
    const last = items.pop();
    if (items.length) {
      items[0] = last;
      for (let n = 0; ; ) {
        let child = 2 * n + 1;
        if (child >= items.length) break;
        if (child + 1 < items.length && items[child + 1][0] < items[child][0]) child++;
        if (items[n][0] <= items[child][0]) break;
        [items[n], items[child]] = [items[child], items[n]];
        n = child;
      }
    }
    return top;
  }
}

/** Cheapest path between two points, where drawn pixels are cheap to cross. */
function tracePath(ink, from, to) {
  const PAD = 90;
  const x0 = Math.max(0, Math.min(from[0], to[0]) - PAD);
  const y0 = Math.max(0, Math.min(from[1], to[1]) - PAD);
  const w = Math.min(SRC_W, Math.max(from[0], to[0]) + PAD) - x0;
  const h = Math.min(SRC_H, Math.max(from[1], to[1]) + PAD) - y0;
  const dist = new Float64Array(w * h).fill(Infinity);
  const prev = new Int32Array(w * h).fill(-1);
  const start = (from[1] - y0) * w + (from[0] - x0);
  const goal = (to[1] - y0) * w + (to[0] - x0);

  const heap = new MinHeap();
  dist[start] = 0;
  heap.push(0, start);
  while (heap.items.length) {
    const [d, i] = heap.pop();
    if (i === goal) break;
    if (d > dist[i]) continue;
    const x = i % w;
    const y = Math.floor(i / w);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const darkness = ink[((ny + y0) * SRC_W + nx + x0) * 3];
        const next = d + Math.hypot(dx, dy) * (darkness > 4 ? 1 + 8 / darkness : 40);
        const n = ny * w + nx;
        if (next < dist[n]) {
          dist[n] = next;
          prev[n] = i;
          heap.push(next, n);
        }
      }
    }
  }

  const result = [];
  for (let i = goal; i !== -1; i = prev[i]) result.push([(i % w) + x0, Math.floor(i / w) + y0]);
  return result.reverse();
}

function snapToLine(ink, [px, py]) {
  let best = [px, py];
  let bestScore = -Infinity;
  for (let y = Math.max(0, py - 16); y <= Math.min(SRC_H - 1, py + 16); y++) {
    for (let x = Math.max(0, px - 16); x <= Math.min(SRC_W - 1, px + 16); x++) {
      const score = Math.min(40, ink[(y * SRC_W + x) * 3]) - Math.hypot(x - px, y - py) * 0.8;
      if (score > bestScore) {
        bestScore = score;
        best = [x, y];
      }
    }
  }
  return best;
}

/** Traces a route, smooths out the pixel steps, and spaces it evenly. */
function traceRoute(ink, route) {
  const stops = route.points.map((point) => snapToLine(ink, point));
  const raw = [];
  for (let i = 1; i < stops.length; i++) {
    raw.push(...tracePath(ink, stops[i - 1], stops[i]).slice(i > 1 ? 1 : 0));
  }

  const smooth = raw.map((_, i) => {
    const reach = Math.min(6, i, raw.length - 1 - i);
    let x = 0;
    let y = 0;
    for (let k = -reach; k <= reach; k++) {
      x += raw[i + k][0];
      y += raw[i + k][1];
    }
    return [x / (2 * reach + 1), y / (2 * reach + 1)];
  });

  const STEP = 2;
  const even = [smooth[0]];
  let sinceLast = 0;
  for (let i = 1; i < smooth.length; i++) {
    const [ax, ay] = smooth[i - 1];
    const [bx, by] = smooth[i];
    const length = Math.hypot(bx - ax, by - ay);
    let at = STEP - sinceLast;
    for (; at <= length; at += STEP) {
      even.push([ax + ((bx - ax) * at) / length, ay + ((by - ay) * at) / length]);
    }
    sinceLast = length - (at - STEP);
  }
  return even;
}

/** Displacement in source pixels: an output position samples position + offset. */
function makeWarp(phase) {
  const t = phase * TAU;
  // Each term is a travelling sine. It expands into (function of x) times
  // (function of y), so a whole frame needs only a few sines per row and column.
  const terms = [
    { axis: 1, amp: 13, kx: TAU / 1500, ky: TAU / 2600, shift: t },
    { axis: 1, amp: 5, kx: TAU / 640, ky: -TAU / 1300, shift: -t + 1.3 },
    { axis: 0, amp: 10, kx: TAU / 2300, ky: TAU / 1250, shift: t + 2.1 },
    { axis: 0, amp: 4, kx: -TAU / 1200, ky: TAU / 560, shift: -t + 0.4 },
  ];
  const offsetAt = (x, y) => {
    const offset = [0, 0];
    for (const { axis, amp, kx, ky, shift } of terms) offset[axis] += amp * Math.sin(kx * x + ky * y + shift);
    return offset;
  };
  return { terms, offsetAt };
}

const toSourceX = (x) => SRC_W / 2 + (((x + 0.5) / OUT_W - 0.5) * SRC_W) / ZOOM;
const toSourceY = (y) => SRC_H / 2 + (((y + 0.5) / OUT_H - 0.5) * SRC_H) / ZOOM;

/** Where an artwork pixel lands in the output, by inverting the warp. */
function project(warp, [px, py]) {
  const sx = px + 0.5;
  const sy = py + 0.5;
  let x = sx;
  let y = sy;
  for (let i = 0; i < 6; i++) {
    const [dx, dy] = warp.offsetAt(x, y);
    x = sx - dx;
    y = sy - dy;
  }
  return [
    (((x - SRC_W / 2) * ZOOM) / SRC_W + 0.5) * OUT_W - 0.5,
    (((y - SRC_H / 2) * ZOOM) / SRC_H + 0.5) * OUT_H - 0.5,
  ];
}

function blend(frame, x, y, color, alpha) {
  if (x < 0 || y < 0 || x >= OUT_W || y >= OUT_H || alpha <= 0) return;
  const i = (y * OUT_W + x) * 3;
  const a = Math.min(1, alpha);
  for (let c = 0; c < 3; c++) frame[i + c] += (color[c] - frame[i + c]) * a;
}

function drawGlow(frame, [cx, cy], radius, color, strength) {
  const reach = Math.ceil(radius * 3);
  for (let y = Math.floor(cy) - reach; y <= cy + reach; y++) {
    for (let x = Math.floor(cx) - reach; x <= cx + reach; x++) {
      const d2 = (x - cx) ** 2 + (y - cy) ** 2;
      blend(frame, x, y, color, strength * Math.exp(-d2 / (radius * radius)));
    }
  }
}

function drawRing(frame, [cx, cy], radius, color, strength) {
  const reach = Math.ceil(radius + 4);
  for (let y = Math.floor(cy) - reach; y <= cy + reach; y++) {
    for (let x = Math.floor(cx) - reach; x <= cx + reach; x++) {
      const edge = Math.hypot(x - cx, y - cy) - radius;
      blend(frame, x, y, color, strength * Math.exp(-(edge * edge) / 2));
    }
  }
}

function drawPulse(frame, warp, { path: line, color, radius, strength, offset }, phase) {
  const TAIL = 150; // samples, 2 source px apart
  // Run past the end by a full tail, so nothing is visible when it wraps.
  const distance = line.length + TAIL;
  const head = ((phase + offset) % 1) * distance;
  const fade = Math.min(1, head / 80, (distance - head) / TAIL);

  // Collect the tail's coverage first (max, not sum) so overlaps don't blotch.
  const coverage = new Map();
  for (let k = 0; k < TAIL; k++) {
    const index = head - k;
    if (index < 0 || index >= line.length - 1) continue;
    const i = Math.floor(index);
    const f = index - i;
    const [cx, cy] = project(warp, [
      line[i][0] + (line[i + 1][0] - line[i][0]) * f,
      line[i][1] + (line[i + 1][1] - line[i][1]) * f,
    ]);
    const alpha = strength * fade * (1 - k / TAIL) ** 1.6;
    for (let y = Math.floor(cy) - 3; y <= cy + 4; y++) {
      for (let x = Math.floor(cx) - 3; x <= cx + 4; x++) {
        if (x < 0 || y < 0 || x >= OUT_W || y >= OUT_H) continue;
        const a = alpha * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / 1.6);
        const key = y * OUT_W + x;
        if (a > (coverage.get(key) ?? 0)) coverage.set(key, a);
      }
    }
  }
  for (const [key, a] of coverage) blend(frame, key % OUT_W, Math.floor(key / OUT_W), color, a);

  if (head < line.length - 1) {
    const i = Math.floor(head);
    const f = head - i;
    const point = project(warp, [
      line[i][0] + (line[i + 1][0] - line[i][0]) * f,
      line[i][1] + (line[i + 1][1] - line[i][1]) * f,
    ]);
    // Fade out on arrival too, so the head doesn't blink off mid-panel.
    const glow = strength * fade * Math.min(1, (line.length - 1 - head) / 80);
    drawGlow(frame, point, radius * 2.4, color, 0.16 * glow);
    drawGlow(frame, point, radius * 0.75, color, glow);
  }
}

function renderFrame(ink, routes, phase) {
  const warp = makeWarp(phase);
  const frame = new Uint8ClampedArray(OUT_W * OUT_H * 3);
  const columns = warp.terms.map(({ kx, shift }) => {
    const sin = new Float64Array(OUT_W);
    const cos = new Float64Array(OUT_W);
    for (let x = 0; x < OUT_W; x++) {
      sin[x] = Math.sin(kx * toSourceX(x) + shift);
      cos[x] = Math.cos(kx * toSourceX(x) + shift);
    }
    return { sin, cos };
  });

  for (let y = 0, o = 0; y < OUT_H; y++) {
    const sy = toSourceY(y);
    const rows = warp.terms.map(({ ky, amp }) => [amp * Math.cos(ky * sy), amp * Math.sin(ky * sy)]);
    for (let x = 0; x < OUT_W; x++, o += 3) {
      let dx = 0;
      let dy = 0;
      for (let n = 0; n < rows.length; n++) {
        const value = columns[n].sin[x] * rows[n][0] + columns[n].cos[x] * rows[n][1];
        if (warp.terms[n].axis === 0) dx += value;
        else dy += value;
      }
      const fx = Math.min(SRC_W - 1.001, Math.max(0, toSourceX(x) + dx - 0.5));
      const fy = Math.min(SRC_H - 1.001, Math.max(0, sy + dy - 0.5));
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const u = fx - ix;
      const v = fy - iy;
      const p = (iy * SRC_W + ix) * 3;
      const q = p + SRC_W * 3;
      for (let c = 0; c < 3; c++) {
        const top = ink[p + c] * (1 - u) + ink[p + 3 + c] * u;
        const bottom = ink[q + c] * (1 - u) + ink[q + 3 + c] * u;
        frame[o + c] = 255 - (top * (1 - v) + bottom * v);
      }
    }
  }

  NODES.forEach((node, i) => {
    const beat = (phase * 3 + i * 0.37) % 1;
    const strength = 0.4 * Math.sin(Math.PI * beat) ** 2 * (1 - beat * 0.4);
    drawRing(frame, project(warp, node), 7 + beat * 17, SOFT_BLUE, strength);
  });
  for (const route of routes) drawPulse(frame, warp, route, phase);
  return frame;
}

const RAW_INPUT = ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${OUT_W}x${OUT_H}`];

function writeStill(frame, file) {
  const codec = file.endsWith(".webp") ? ["-c:v", "libwebp", "-quality", "88"] : [];
  const { status, stderr } = spawnSync(
    FFMPEG,
    ["-v", "error", "-y", ...RAW_INPUT, "-i", "-", "-frames:v", "1", ...codec, file],
    { input: frame },
  );
  if (status !== 0) throw new Error(`ffmpeg could not write ${file}: ${stderr}`);
}

function writePreview(ink, routes, dir) {
  mkdirSync(dir, { recursive: true });
  for (const phase of [0, 0.25, 0.5, 0.75]) {
    writeStill(renderFrame(ink, routes, phase), path.join(dir, `frame-${phase * 100}.png`));
  }
  const traced = renderFrame(ink, [], 0);
  const warp = makeWarp(0);
  for (const route of routes) {
    for (const point of route.path) drawGlow(traced, project(warp, point), 1.5, [230, 0, 60], 0.5);
  }
  writeStill(traced, path.join(dir, "traced.png"));
}

async function writeVideo(ink, routes) {
  const encoder = spawn(
    FFMPEG,
    [
      "-v", "error", "-y", ...RAW_INPUT, "-r", String(FPS), "-i", "-",
      "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
      "-c:v", "libvpx-vp9", "-crf", "30", "-b:v", "0", "-row-mt", "1", "-cpu-used", "2", "-g", String(FRAMES),
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      "-an", path.join(PUBLIC, "auth-background.webm"),
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  const closed = once(encoder, "close");
  for (let i = 0; i < FRAMES; i++) {
    const frame = renderFrame(ink, routes, i / FRAMES);
    if (i === 0) writeStill(frame, path.join(PUBLIC, "auth-background-poster.webp"));
    // Older Node streams reject a Uint8ClampedArray; this view doesn't copy it.
    const chunk = Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength);
    if (!encoder.stdin.write(chunk)) await once(encoder.stdin, "drain");
    if (i % FPS === 0) console.log(`${i}/${FRAMES}`);
  }
  encoder.stdin.end();
  const [code] = await closed;
  if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
}

const ink = loadSource();
const routes = ROUTES.map((route) => ({ ...route, path: traceRoute(ink, route) }));
const previewFlag = process.argv.indexOf("--preview");
if (previewFlag === -1) {
  await writeVideo(ink, routes);
} else {
  const dir = process.argv[previewFlag + 1];
  if (!dir) throw new Error("--preview needs a directory.");
  writePreview(ink, routes, dir);
}
