/**
 * Focus without letting the browser scroll anything into view. The document
 * is locked (see globals.css and useDocumentScrollLock); a plain focus() or the
 * autoFocus attribute would still scroll the layout viewport on Android and
 * drag the tab bar up with it.
 */
export function focusNoScroll(el: HTMLElement | null | undefined): void {
  el?.focus({ preventScroll: true });
}

/** Stable callback ref: focuses once on mount, without scrolling. Use instead of `autoFocus`. */
export const autoFocusRef = (el: HTMLElement | null): void => focusNoScroll(el);

/**
 * Stable callback ref for a form that opens at the top of a list: brings it into
 * view on mount. Tapping Edit on a row far down would otherwise open the form
 * off-screen, since fields here never scroll themselves into view.
 */
export const revealRef = (el: HTMLElement | null): void => el?.scrollIntoView({ block: "nearest" });
