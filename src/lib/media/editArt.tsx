import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { STICKERS } from "@/content/stickers";
import { textFont, type Art } from "@/lib/media/paintEdits";
import { swallow } from "@/lib/swallow";

/** The width a sticker is told it has; it is a vector, so it stays sharp at any size it is drawn. */
const STICKER_PX = 512;

/** The app's own sticker drawings as images a canvas can draw (data: URLs, which img-src already allows). */
async function stickerImages(): Promise<Map<string, HTMLImageElement>> {
  const host = document.createElement("div");
  const root = createRoot(host);
  flushSync(() =>
    root.render(
      STICKERS.map(({ id, Svg }) => <Svg key={id} width={STICKER_PX} height={STICKER_PX} />),
    ),
  );
  const sources = Array.from(host.children, (svg) => new XMLSerializer().serializeToString(svg));
  root.unmount();
  const images = await Promise.all(
    sources.map(async (svg) => {
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      await img.decode();
      return img;
    }),
  );
  return new Map(STICKERS.map(({ id }, i) => [id, images[i]!]));
}

async function load(): Promise<Art> {
  await Promise.resolve(); // out of the effect that asked: flushSync can't run inside one
  const family = getComputedStyle(document.documentElement).getPropertyValue("--font-fredoka").trim();
  const font = family ? `${family}, sans-serif` : "sans-serif";
  // Only the web font itself: the fallback next/font adds behind it is the device's Arial, which
  // Android and Linux don't have, and one missing face rejects the whole load. Without the font
  // the words are drawn in the next one; that is no reason to lose the stickers.
  const [stickers] = await Promise.all([stickerImages(), document.fonts.load(textFont(100, family.split(",")[0] || "sans-serif")).catch(swallow)]);
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) throw new Error("no_canvas");
  ctx.font = textFont(100, font);
  return { stickers, font, measure: (s) => ctx.measureText(s).width / 100 };
}

let art: Promise<Art> | null = null;

/** Everything `paintEdits` needs, loaded once; a failure is tried again on the next call. */
export function loadArt(): Promise<Art> {
  art ??= load().catch((err: unknown) => {
    art = null;
    throw err;
  });
  return art;
}
