"use client";

import { Eraser, PaintBucket, Pencil, Scaling, Sticker, Trash2, Type, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { EditedPhoto } from "@/components/snap/EditedPhoto";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Portal, Z } from "@/components/ui/Portal";
import { Pressable } from "@/components/ui/Pressable";
import { STICKER_BY_ID, STICKERS } from "@/content/stickers";
import { useCloseRequest } from "@/hooks/useCloseRequest";
import { cn } from "@/lib/cn";
import { autoFocusRef, focusNoScroll } from "@/lib/focus";
import { loadArt } from "@/lib/media/editArt";
import {
  add,
  adjust,
  change,
  EDIT_COLORS,
  extend,
  freeSpot,
  handleSpot,
  hasRoom,
  isItem,
  ITEMS_MAX,
  layoutText,
  moveBy,
  nextId,
  PEN_WIDTHS,
  pinch,
  raise,
  remove,
  replace,
  settle,
  startHistory,
  TEXT_MAX,
  undo,
  type Edits,
  type Item,
  type Point,
  type TextItem,
} from "@/lib/media/edits";
import type { Look } from "@/lib/media/filters";
import type { Art } from "@/lib/media/paintEdits";

type Tool = "sticker" | "text" | "pen";

const TOOLS = [
  { id: "sticker", name: "Stickers", Icon: Sticker },
  { id: "text", name: "Text", Icon: Type },
  { id: "pen", name: "Pen", Icon: Pencil },
] as const;

const HINTS: Record<Tool, string> = {
  sticker: "Tap one to add it. Drag to move, pinch or pull the corner button to resize and turn.",
  text: "Type to add words. Tap words on the photo to change them.",
  pen: "Draw on the photo with one finger.",
};

/** A finger that wanders less than this (in photo widths) is tapping. */
const TAP_SLOP = 0.012;

interface Gesture {
  kind: "item" | "handle" | "pen";
  /** The fingers in it, in the order they came down, and where each is now. */
  fingers: Map<number, Point>;
  /** Where they were, and how the item was, when their number last changed. */
  start: Point[];
  from: Item | null;
  item: Item | null;
  moved: boolean;
  /** Where the first finger came down: on the selected item, on another one, or beside them all. */
  on: "selected" | "other" | "none";
}

interface SnapEditorProps {
  frame: HTMLCanvasElement;
  look: Look;
  initial: Edits;
  /** Shown at the top: the snap's countdown, which the editor covers. */
  status?: React.ReactNode;
  /** The edits and what `paintEdits` needs to draw them (null only when there are none to draw). */
  onDone: (edits: Edits, art: Art | null) => void;
  onCancel: () => void;
}

/**
 * Stickers, text and pen on a photo, full screen. It only hands back edits
 * (`lib/media/edits`): the photo and its look stay untouched, so the look can
 * still change afterwards. Load it with `next/dynamic`.
 */
export function SnapEditor({ frame, look, initial, status, onDone, onCancel }: SnapEditorProps) {
  const [art, setArt] = useState<Art | null>(null);
  const [failed, setFailed] = useState(false);
  const [history, setHistory] = useState(() => startHistory(initial));
  const [tool, setTool] = useState<Tool>("sticker");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [textStyle, setTextStyle] = useState<{ color: string; label: boolean }>({ color: EDIT_COLORS[0].value, label: false });
  const [pen, setPen] = useState<{ color: string; width: number }>({ color: EDIT_COLORS[2].value, width: PEN_WIDTHS[1].width });
  const [notice, setNotice] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  /** The words field has the focus, so the keyboard is probably up. */
  const [typing, setTyping] = useState(false);
  /** Where the finger holds the corner button, while it does. */
  const [grip, setGrip] = useState<Point | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const tapped = useRef(false);
  const words = useRef<HTMLDivElement>(null);

  const height = frame.height / frame.width;
  const edits = history.now;
  const items = edits.filter(isItem);
  const selected = items.find((e) => e.id === selectedId) ?? null;
  const text = selected?.kind === "text" ? selected : null;

  useEffect(() => {
    let current = true;
    loadArt()
      .then((a) => current && setArt(a))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, []);

  /* ---------- changes ---------- */

  /** One step for Undo. */
  function commit(next: (edits: Edits) => Edits) {
    setNotice(null);
    setHistory((h) => {
      const done = settle(h);
      return change(done, next(done.now));
    });
  }
  /** Part of a drag, a stroke or typing: one step in all, ended by `finish`. */
  const live = (next: (edits: Edits) => Edits) => setHistory((h) => change(h, next(h.now), true));
  const finish = () => setHistory(settle);

  function room(kind: "sticker" | "text" | "stroke"): boolean {
    if (hasRoom(edits, kind)) return true;
    setNotice(kind === "stroke" ? "That's as many lines as one photo can hold." : `That's ${ITEMS_MAX}, as many as one photo can hold.`);
    return false;
  }

  function pickTool(next: Tool) {
    finish();
    setNotice(null);
    setTool(next);
    if (selected?.kind !== next) setSelectedId(null);
  }

  function select(item: Item) {
    setSelectedId(item.id);
    setTool(item.kind);
    setNotice(null);
  }

  function addSticker(sticker: string) {
    if (!room("sticker")) return;
    const id = nextId(edits);
    commit((all) => add(all, { id, kind: "sticker", sticker, size: 0.3, turn: 0, ...freeSpot(all, height) }));
    setSelectedId(id);
  }

  function type(value: string) {
    const typed = value.slice(0, TEXT_MAX);
    if (text) return live((all) => replace(all, { ...text, text: typed }));
    if (!typed || !room("text")) return;
    const id = nextId(edits);
    live((all) => add(all, { id, kind: "text", text: typed, size: 0.1, turn: 0, ...textStyle, ...freeSpot(all, height) }));
    setSelectedId(id);
  }

  function restyle(style: Partial<Pick<TextItem, "color" | "label">>) {
    setTextStyle((s) => ({ ...s, ...style }));
    if (text) commit((all) => all.map((e) => (e.id === text.id ? { ...text, ...style } : e)));
  }

  function removeSelected() {
    if (!selected) return;
    commit((all) => remove(all, selected.id));
    setSelectedId(null);
  }

  function takeBack() {
    setNotice(null);
    setHistory(undo);
  }

  function clearAll() {
    commit(() => []);
    setSelectedId(null);
    setNotice("Cleared. Undo brings it all back.");
  }

  function leave() {
    if (settle(history).now === initial) onCancel();
    else setLeaving(true);
  }
  // Back once asks, back again stays.
  useCloseRequest(true, () => (leaving ? setLeaving(false) : leave()));

  function done() {
    const next = settle(history).now;
    if (next === initial) onCancel();
    else onDone(next, art);
  }

  /* ---------- fingers on the photo ---------- */

  function pointAt(stage: HTMLElement, e: { clientX: number; clientY: number }): Point {
    const box = stage.getBoundingClientRect();
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.width };
  }

  /** The number of fingers changed: carry on from here. */
  function rebase(g: Gesture) {
    g.start = [...g.fingers.values()];
    g.from = g.item;
  }

  function down(e: React.PointerEvent<HTMLDivElement>) {
    if (!art || e.button !== 0) return;
    const at = pointAt(e.currentTarget, e);
    e.currentTarget.setPointerCapture(e.pointerId);
    tapped.current = false;
    const g = gesture.current;
    if (g) {
      if (g.kind !== "item" || g.fingers.size > 1) return;
      g.fingers.set(e.pointerId, at);
      rebase(g);
      return;
    }
    const fresh: Omit<Gesture, "kind"> = { fingers: new Map([[e.pointerId, at]]), start: [at], from: null, item: null, moved: false, on: "none" };
    if (tool === "pen") {
      if (!room("stroke")) return;
      const id = nextId(edits);
      gesture.current = { ...fresh, kind: "pen" };
      setNotice(null);
      live((all) => add(all, { id, kind: "stroke", ...pen, points: [at] }));
      return;
    }
    const target = e.target as HTMLElement;
    if (selected && target.closest("[data-handle]")) {
      gesture.current = { ...fresh, kind: "handle", from: selected, item: selected };
      setGrip(at);
      return;
    }
    const id = Number(target.closest<HTMLElement>("[data-item]")?.dataset.item);
    const hit = items.find((i) => i.id === id);
    // Off every item, two fingers still pinch the selected one.
    const item = hit ?? selected;
    gesture.current = { ...fresh, kind: "item", from: item, item, on: !hit ? "none" : hit.id === selectedId ? "selected" : "other" };
    if (hit) select(hit);
  }

  function move(e: React.PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g?.fingers.has(e.pointerId)) return;
    const stage = e.currentTarget;
    const at = pointAt(stage, e);
    g.fingers.set(e.pointerId, at);
    if (g.kind === "pen") {
      const between = e.nativeEvent.getCoalescedEvents?.() ?? [];
      const points = between.length ? between.map((c) => pointAt(stage, c)) : [at];
      live((all) => {
        const stroke = all.at(-1);
        return stroke?.kind === "stroke" ? replace(all, extend(stroke, points)) : all;
      });
      return;
    }
    const { from, start } = g;
    const [a, b] = start;
    const [a2, b2] = g.fingers.values();
    if (!from || !a || !a2) return;
    if (g.kind === "handle") {
      g.item = pinch(from, [from, a], [from, a2], height);
      setGrip(a2);
    } else if (b && b2) g.item = pinch(from, [a, b], [a2, b2], height);
    else {
      const [dx, dy] = [a2.x - a.x, a2.y - a.y];
      if (!g.moved && Math.hypot(dx, dy) < TAP_SLOP) return;
      if (g.on === "none") return;
      g.item = moveBy(from, dx, dy, height);
    }
    g.moved = true;
    const { item } = g;
    live((all) => raise(all, item));
  }

  function up(e: React.PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g?.fingers.delete(e.pointerId)) return;
    if (g.fingers.size) return rebase(g);
    gesture.current = null;
    setGrip(null);
    finish();
    if (g.kind !== "item" || g.moved || e.type === "pointercancel") return;
    if (g.on === "selected") tapped.current = true;
    else if (g.on === "none") setSelectedId(null);
  }

  /** After the tap's own focus change, or it would take the keyboard away again. */
  function click(e: React.MouseEvent) {
    const byKey = e.detail === 0 && (e.target as HTMLElement).closest("[data-item]");
    if (text && (tapped.current || byKey)) focusNoScroll(words.current?.querySelector("input"));
    tapped.current = false;
  }

  /* ---------- keys ---------- */

  function keyDown(e: React.KeyboardEvent) {
    // Escape is also a close request, which would answer it a second time.
    if (e.key === "Escape") e.preventDefault();
    if (e.target instanceof HTMLInputElement) {
      if (e.key === "Enter" || e.key === "Escape") e.target.blur();
      return;
    }
    if (e.key === "Escape") return selected ? setSelectedId(null) : leaving ? setLeaving(false) : leave();
    if (e.key === "z" && (e.ctrlKey || e.metaKey)) return takeBack();
    if (!selected) return;
    if (e.key === "Delete" || e.key === "Backspace") return removeSelected();
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!arrow) return;
    e.preventDefault();
    const [x, y] = arrow as [number, number];
    const onHandle = (e.target as HTMLElement).closest("[data-handle]");
    live((all) => replace(all, onHandle ? adjust(selected, 1 - y * 0.06, x * 0.09) : moveBy(selected, x * 0.02, y * 0.02, height)));
  }

  /* ---------- drawing it ---------- */

  const at = (p: Point) => ({ left: `${p.x * 100}%`, top: `${(p.y / height) * 100}%` });
  const boxOf = (item: Item) => (item.kind === "sticker" ? { w: item.size, h: item.size } : art ? layoutText(item.text, item.size, art.measure) : { w: 0, h: 0 });
  const nameOf = (item: Item) => (item.kind === "sticker" ? `${STICKER_BY_ID[item.sticker]?.label ?? "Sticker"} on the photo` : `Text: ${item.text}`);
  const style = text ?? textStyle;
  /** With the keyboard up on a small phone, only the photo, the words and their colours stay. */
  const tight = typing && !leaving && !notice && "[@media(max-height:480px)]:hidden";

  return (
    <Portal>
      <div
        ref={autoFocusRef}
        role="dialog"
        aria-modal="true"
        aria-label="Decorate the photo"
        tabIndex={-1}
        onKeyDown={keyDown}
        onKeyUp={(e) => e.key.startsWith("Arrow") && finish()}
        className="fixed inset-0 mx-auto flex w-full max-w-[480px] flex-col gap-2 overflow-hidden bg-bg pt-[max(env(safe-area-inset-top),8px)] pb-[max(env(safe-area-inset-bottom),8px)] outline-none"
        style={{ zIndex: Z.viewer }}
      >
        <div className="flex items-center gap-1 px-3">
          <IconButton label="Cancel" onClick={leave}>
            <X size={22} aria-hidden />
          </IconButton>
          <div className="min-w-0 flex-1 px-1 text-center text-xs font-bold text-muted tabular-nums">{status}</div>
          <IconButton label="Undo" disabled={!history.past.length} onClick={takeBack}>
            <Undo2 size={22} aria-hidden />
          </IconButton>
          <IconButton label="Clear all" disabled={!edits.length} onClick={clearAll}>
            <Eraser size={22} aria-hidden />
          </IconButton>
          <Button onClick={done} className="ml-1 px-5 py-2">
            Done
          </Button>
        </div>

        <div className="mx-3 grid min-h-0 flex-1 place-items-center [container-type:size]">
          <EditedPhoto
            frame={frame}
            look={look}
            edits={edits}
            art={art}
            label="Photo being decorated"
            tabIndex={-1}
            data-stage
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            onClick={click}
            className="touch-none outline-none"
            style={{ aspectRatio: `${frame.width} / ${frame.height}`, width: `min(100cqw, calc(100cqh / ${height}))` }}
          >
            {items.map((item) => {
              const box = boxOf(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  data-item={item.id}
                  aria-label={nameOf(item)}
                  aria-pressed={item === selected}
                  disabled={tool === "pen"}
                  onFocus={() => select(item)}
                  className={cn(
                    "tap absolute cursor-move touch-none rounded-lg disabled:pointer-events-none",
                    item === selected ? "shadow-[0_0_0_3px_rgba(20,26,46,0.55)] outline-2 outline-white outline-dashed" : "outline-none",
                  )}
                  style={{ ...at(item), width: `${box.w * 100}%`, height: `${(box.h / height) * 100}%`, transform: `translate(-50%, -50%) rotate(${item.turn}rad)` }}
                />
              );
            })}
            {selected && (
              <button
                type="button"
                data-handle
                aria-label="Resize and turn (arrow keys work too)"
                className="tap absolute grid -translate-1/2 cursor-grab touch-none place-items-center"
                style={at(grip ? { x: Math.min(1, Math.max(0, grip.x)), y: Math.min(height, Math.max(0, grip.y)) } : handleSpot(selected, boxOf(selected), height))}
              >
                <span className="grid size-8 place-items-center rounded-full bg-white text-[#2b2130] shadow-[0_1px_6px_rgba(0,0,0,0.45)]">
                  <Scaling size={17} aria-hidden />
                </span>
              </button>
            )}
          </EditedPhoto>
        </div>

        <div className={cn("flex min-h-11 items-center justify-center gap-2 px-4 text-center", tight)}>
          {leaving ? (
            <>
              <p role="alert" className="text-sm font-bold">
                Drop these changes?
              </p>
              <Button variant="soft" onClick={() => setLeaving(false)} className="whitespace-nowrap px-4 py-2 text-sm">
                Keep editing
              </Button>
              <Button onClick={onCancel} className="px-4 py-2 text-sm">
                Drop
              </Button>
            </>
          ) : (
            <p role="status" className="text-xs text-muted">
              {failed ? "The stickers and letters didn't load. Close this and try again?" : (notice ?? HINTS[tool])}
            </p>
          )}
        </div>

        <div className="flex min-h-[6.25rem] flex-col justify-center gap-2 px-4">
          {tool === "sticker" && (
            <div role="group" aria-label="Stickers" className="scroll-x flex gap-2">
              {STICKERS.map(({ id, label, Svg }) => (
                <Pressable key={id} aria-label={`Add ${label}`} disabled={!art} onClick={() => addSticker(id)} className="grid size-[72px] shrink-0 place-items-center rounded-2xl bg-surface-2 disabled:opacity-50">
                  <span aria-hidden>
                    <Svg width={56} height={56} />
                  </span>
                </Pressable>
              ))}
            </div>
          )}
          {tool === "text" && (
            <>
              <div ref={words}>
                <Input value={text?.text ?? ""} disabled={!art} onChange={(e) => type(e.target.value)} onFocus={() => setTyping(true)} onBlur={() => (setTyping(false), finish())} placeholder="Type something" aria-label="Words on the photo" maxLength={TEXT_MAX} enterKeyHint="done" autoComplete="off" className="py-2" />
              </div>
              {/* Keeps the focus where it is: a colour can change without the keyboard going away. */}
              <div className="scroll-x flex items-center justify-between" onMouseDown={(e) => e.preventDefault()}>
                <Swatches name="Text colour" value={style.color} onChange={(color) => restyle({ color })} />
                <Pressable
                  aria-label="Coloured background"
                  aria-pressed={style.label}
                  onClick={() => restyle({ label: !style.label })}
                  className={cn("tap grid shrink-0 place-items-center rounded-full", style.label ? "bg-accent text-accent-ink" : "bg-surface-2 text-muted")}
                >
                  <PaintBucket size={20} aria-hidden />
                </Pressable>
              </div>
            </>
          )}
          {tool === "pen" && (
            <>
              <Swatches name="Pen colour" value={pen.color} onChange={(color) => setPen((p) => ({ ...p, color }))} />
              <div role="group" aria-label="Pen size" className="flex gap-2">
                {PEN_WIDTHS.map(({ name, width }) => (
                  <Pressable
                    key={name}
                    aria-pressed={pen.width === width}
                    onClick={() => setPen((p) => ({ ...p, width }))}
                    className={cn("tap flex flex-1 items-center justify-center gap-2 rounded-full text-sm font-bold", pen.width === width ? "bg-accent text-accent-ink" : "bg-surface-2 text-muted")}
                  >
                    <span aria-hidden className="rounded-full bg-current" style={{ width: 3 + width * 260, height: 3 + width * 260 }} />
                    {name}
                  </Pressable>
                ))}
              </div>
            </>
          )}
        </div>

        <div className={cn("flex items-center gap-2 px-4", tight)}>
          <div role="group" aria-label="Tools" className="flex flex-1 gap-1 rounded-full bg-surface-2 p-1">
            {TOOLS.map(({ id, name, Icon }) => (
              <Pressable key={id} aria-pressed={tool === id} onClick={() => pickTool(id)} className={cn("tap flex flex-1 items-center justify-center gap-1.5 rounded-full text-sm font-bold", tool === id ? "bg-accent text-accent-ink" : "text-muted")}>
                <Icon size={16} aria-hidden />
                {name}
              </Pressable>
            ))}
          </div>
          <IconButton label={text ? "Delete the text" : "Delete the sticker"} disabled={!selected} onClick={removeSelected}>
            <Trash2 size={22} aria-hidden />
          </IconButton>
        </div>
      </div>
    </Portal>
  );
}

function IconButton({ label, ...props }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return <Pressable aria-label={label} title={label} className="tap grid shrink-0 place-items-center rounded-full bg-surface-2 text-text disabled:opacity-40" {...props} />;
}

function Swatches({ name, value, onChange }: { name: string; value: string; onChange: (color: string) => void }) {
  return (
    <div role="group" aria-label={name} className="flex">
      {EDIT_COLORS.map((c) => (
        <Pressable key={c.value} aria-label={c.name} aria-pressed={c.value === value} onClick={() => onChange(c.value)} className="tap grid shrink-0 place-items-center">
          <span className={cn("size-7 rounded-full border-2 border-surface shadow-[0_0_0_1px_var(--muted)]", c.value === value && "shadow-[0_0_0_3px_var(--accent)]")} style={{ backgroundColor: c.value }} />
        </Pressable>
      ))}
    </div>
  );
}
