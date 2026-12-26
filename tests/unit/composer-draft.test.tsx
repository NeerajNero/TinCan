// @vitest-environment happy-dom
/** The composer keeps what you typed until it is really used, and lets go of the microphone when it goes away. */
import { domMax, LazyMotion, MotionGlobalConfig } from "framer-motion";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const recorder = vi.hoisted(() => ({ cancelled: 0 }));
vi.mock("@/hooks/useTyping", () => ({ useTypingWriter: () => ({ ping: () => undefined, clear: () => undefined }) }));
vi.mock("@/lib/media/recorder", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/media/recorder")>()),
  recordingSupported: () => true,
  VoiceRecorder: class {
    elapsedMs = 2000;
    start = () => Promise.resolve();
    cancel = () => void (recorder.cancelled += 1);
  },
}));

import { Composer } from "@/components/chat/Composer";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
MotionGlobalConfig.skipAnimations = true;
HTMLElement.prototype.setPointerCapture = () => undefined;

const onSchedule = vi.fn();
const noop = () => undefined;
const asyncNoop = () => Promise.resolve();
let root: Root;
let host: HTMLDivElement;

function render(scheduledCount: number) {
  act(() =>
    root.render(
      <LazyMotion features={domMax} strict>
        <Composer uid="me" friendName="Sam" replyTo={null} editing={null} onCancelReply={noop} onCancelEdit={noop} onSend={asyncNoop} onSaveEdit={asyncNoop} onSendImages={noop} onSendVoice={noop} onSendSticker={noop} onSendGif={noop} onSchedule={onSchedule} scheduledCount={scheduledCount} />
      </LazyMotion>,
    ),
  );
}
const field = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')!;

beforeEach(() => {
  recorder.cancelled = 0;
  onSchedule.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("keeps the draft while Send later is open or closed again, and clears it once scheduled", () => {
  render(0);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), "happy birthday");
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => document.querySelector<HTMLButtonElement>('[aria-label="Send later"]')!.click());
  expect(onSchedule).toHaveBeenCalledWith("happy birthday");
  render(0); // the sheet was closed without scheduling
  expect(field().value).toBe("happy birthday");
  render(1);
  expect(field().value).toBe("");
});

it("stops the microphone when the chat is left mid-recording", async () => {
  render(0);
  await act(async () => {
    document.querySelector('[aria-label="Hold to record a voice note"]')!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, clientX: 100 }));
  });
  expect(recorder.cancelled).toBe(0);
  act(() => root.render(null));
  expect(recorder.cancelled).toBe(1);
});
