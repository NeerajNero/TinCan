/**
 * What can be put on a photo, as plain data: stickers, text and pen strokes,
 * the maths that moves them, and undo. Every length (x, y, size, pen width) is
 * a fraction of the photo's width, so the same edits land in the same place on
 * a small preview and on the saved photo. Angles are radians, clockwise.
 */
export interface Point {
  x: number;
  y: number;
}

interface Placed extends Point {
  id: number;
  /** A sticker's side, or a text's font size. x and y are the middle. */
  size: number;
  turn: number;
}

export interface StickerItem extends Placed {
  kind: "sticker";
  /** An id from `content/stickers`. */
  sticker: string;
}

export interface TextItem extends Placed {
  kind: "text";
  text: string;
  color: string;
  /** The colour fills a rounded label behind the words instead of the letters. */
  label: boolean;
}

export interface Stroke {
  id: number;
  kind: "stroke";
  color: string;
  width: number;
  points: readonly Point[];
}

export type Item = StickerItem | TextItem;
export type Edit = Item | Stroke;
export type Edits = readonly Edit[];

/** Stickers and texts together. */
export const ITEMS_MAX = 20;
export const STROKES_MAX = 80;
export const TEXT_MAX = 80;
const SIZES = { sticker: [0.1, 1.2], text: [0.04, 0.3] } as const;
const UNDO_MAX = 60;

export const PEN_WIDTHS = [
  { name: "Thin", width: 0.01 },
  { name: "Medium", width: 0.022 },
  { name: "Thick", width: 0.05 },
] as const;

const DARK = "#2b2130";
const LIGHT = "#ffffff";
export const EDIT_COLORS = [
  { name: "White", value: LIGHT },
  { name: "Black", value: DARK },
  { name: "Pink", value: "#ff6f96" },
  { name: "Yellow", value: "#ffd166" },
  { name: "Green", value: "#5fd3a4" },
  { name: "Blue", value: "#6fb6ff" },
] as const;

/** What reads on top of (or around) a colour from the set. */
export const inkOn = (color: string): string => (color === DARK ? LIGHT : DARK);

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export const isItem = (e: Edit): e is Item => e.kind !== "stroke";

export function nextId(edits: Edits): number {
  return edits.reduce((max, e) => Math.max(max, e.id), 0) + 1;
}

/** Whether one more of this kind fits. */
export function hasRoom(edits: Edits, kind: Edit["kind"]): boolean {
  const strokes = edits.filter((e) => e.kind === "stroke").length;
  return kind === "stroke" ? strokes < STROKES_MAX : edits.length - strokes < ITEMS_MAX;
}

/** Add on top; unchanged when full. */
export function add(edits: Edits, edit: Edit): Edits {
  return hasRoom(edits, edit.kind) ? [...edits, edit] : edits;
}

export function replace(edits: Edits, edit: Edit): Edits {
  return edits.map((e) => (e.id === edit.id ? edit : e));
}

/** Replace and bring to the front, as a dragged item is. */
export function raise(edits: Edits, edit: Edit): Edits {
  return [...remove(edits, edit.id), edit];
}

export function remove(edits: Edits, id: number): Edits {
  return edits.filter((e) => e.id !== id);
}

/** Where a new item goes: near the middle, each a little off the last so they don't hide each other. */
export function freeSpot(edits: Edits, height: number): Point {
  const n = edits.filter(isItem).length % 5;
  return { x: 0.5 + (n - 2) * 0.06, y: height / 2 + (n - 2) * 0.08 };
}

/* ---------- moving, resizing, turning ---------- */

/** Keep the middle on the photo, so an item can always be grabbed again. */
function onPhoto<T extends Item>(item: T, height: number): T {
  return { ...item, x: clamp(item.x, 0, 1), y: clamp(item.y, 0, height) };
}

export function moveBy<T extends Item>(item: T, dx: number, dy: number, height: number): T {
  return onPhoto({ ...item, x: item.x + dx, y: item.y + dy }, height);
}

const SNAP_ANGLE = Math.PI / 45; // 4°

/** Nearly straight becomes straight. */
function straighten(turn: number): number {
  const quarter = Math.round(turn / (Math.PI / 2)) * (Math.PI / 2);
  return Math.abs(turn - quarter) < SNAP_ANGLE ? quarter : turn;
}

/**
 * Two points moved from a, b to a2, b2 and the item goes along: that is a
 * pinch, and with the item's own middle as both a and a2 it is the one-finger
 * handle. The size stays within the kind's limits.
 */
export function pinch<T extends Item>(item: T, [a, b]: readonly [Point, Point], [a2, b2]: readonly [Point, Point], height: number): T {
  const before = Math.hypot(b.x - a.x, b.y - a.y);
  const after = Math.hypot(b2.x - a2.x, b2.y - a2.y);
  if (before < 1e-6) return item;
  const [min, max] = SIZES[item.kind];
  const size = clamp((item.size * after) / before, min, max);
  const scale = size / item.size;
  const turn = straighten(item.turn + Math.atan2(b2.y - a2.y, b2.x - a2.x) - Math.atan2(b.y - a.y, b.x - a.x));
  const by = turn - item.turn;
  const [dx, dy] = [item.x - (a.x + b.x) / 2, item.y - (a.y + b.y) / 2];
  return onPhoto(
    {
      ...item,
      size,
      turn,
      x: (a2.x + b2.x) / 2 + scale * (dx * Math.cos(by) - dy * Math.sin(by)),
      y: (a2.y + b2.y) / 2 + scale * (dx * Math.sin(by) + dy * Math.cos(by)),
    },
    height,
  );
}

/** Resize and turn in place by steps (the handle's arrow keys). */
export function adjust<T extends Item>(item: T, scale: number, turn: number): T {
  const [min, max] = SIZES[item.kind];
  return { ...item, size: clamp(item.size * scale, min, max), turn: item.turn + turn };
}

/** Closest the handle comes to the item's middle, and to the photo's edge. */
const HANDLE_REACH = 0.15;
const HANDLE_MARGIN = 0.07;

/** The handle's place: the first corner of the item's box that is on the photo, else the bottom right one pulled in. */
export function handleSpot(item: Item, box: { w: number; h: number }, height: number): Point {
  const half = Math.hypot(box.w, box.h) / 2;
  const k = Math.max(1, HANDLE_REACH / half);
  const corners = ([[1, 1], [-1, 1], [1, -1], [-1, -1]] as const).map(([sx, sy]) => {
    const [cx, cy] = [(sx * box.w * k) / 2, (sy * box.h * k) / 2];
    return { x: item.x + cx * Math.cos(item.turn) - cy * Math.sin(item.turn), y: item.y + cx * Math.sin(item.turn) + cy * Math.cos(item.turn) };
  });
  const inside = (p: Point): Point => ({ x: clamp(p.x, HANDLE_MARGIN, 1 - HANDLE_MARGIN), y: clamp(p.y, HANDLE_MARGIN, height - HANDLE_MARGIN) });
  return corners.find((p) => inside(p).x === p.x && inside(p).y === p.y) ?? inside(corners[0]!);
}

/* ---------- text ---------- */

/** Longest line, in font sizes: resizing a text never re-wraps it. */
const LINE_MAX = 9;
const LINE_HEIGHT = 1.2;
const PAD = 0.35;

export interface TextLayout {
  lines: readonly string[];
  /** Line height and the whole label, as fractions of the photo's width. */
  line: number;
  w: number;
  h: number;
}

/** Wrap at spaces (inside a word only when it is longer than a line). `measure` gives a string's width in font sizes. */
export function layoutText(text: string, size: number, measure: (s: string) => number): TextLayout {
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/)) {
    const joined = line ? `${line} ${word}` : word;
    if (measure(joined) <= LINE_MAX) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const ch of word) {
      if (line && measure(line + ch) > LINE_MAX) {
        lines.push(line);
        line = "";
      }
      line += ch;
    }
  }
  lines.push(line);
  const widest = Math.max(...lines.map(measure));
  return { lines, line: LINE_HEIGHT * size, w: (widest + 2 * PAD) * size, h: (lines.length * LINE_HEIGHT + PAD) * size };
}

/* ---------- pen ---------- */

/** Points closer than this add nothing but jitter. */
const STEP_MIN = 0.004;

/** The stroke with the new points on its end, skipping the ones that hardly moved. */
export function extend(stroke: Stroke, points: readonly Point[]): Stroke {
  const out = [...stroke.points];
  for (const p of points) {
    const last = out.at(-1);
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= STEP_MIN) out.push(p);
  }
  return out.length === stroke.points.length ? stroke : { ...stroke, points: out };
}

/** The line through a stroke's points as curves: each point pulls, the midpoints between them are passed. */
export function strokeCurves(points: readonly Point[]): { control: Point; to: Point }[] {
  return points.slice(1).map((p, i) => {
    const next = points[i + 2];
    return { control: p, to: next ? { x: (p.x + next.x) / 2, y: (p.y + next.y) / 2 } : p };
  });
}

/* ---------- undo ---------- */

export interface History {
  past: readonly Edits[];
  now: Edits;
  /** A drag, a stroke or typing is under way: further live changes join the same step. */
  open: boolean;
}

export const startHistory = (now: Edits): History => ({ past: [], now, open: false });

/** One change, or with `live` one frame of a longer one that undoes as a whole. */
export function change(h: History, now: Edits, live = false): History {
  if (now === h.now) return h;
  if (live && h.open) return { ...h, now };
  return { past: [...h.past, h.now].slice(-UNDO_MAX), now, open: live };
}

/** End a live change: texts left empty go, and a step that changed nothing is not one. */
export function settle(h: History): History {
  if (!h.open) return h;
  const kept = h.now.filter((e) => e.kind !== "text" || e.text.trim() !== "");
  const now = kept.length === h.now.length ? h.now : kept;
  const before = h.past.at(-1);
  if (before && before.length === now.length && before.every((e, i) => e === now[i])) return { past: h.past.slice(0, -1), now: before, open: false };
  return { ...h, now, open: false };
}

export function undo(h: History): History {
  const { past, now } = settle(h);
  const before = past.at(-1);
  return before ? { past: past.slice(0, -1), now: before, open: false } : { past, now, open: false };
}
