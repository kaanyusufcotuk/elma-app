// A sheet from the bottom of the screen, for the entry commands. Back (Android's
// button) closes it: it holds one history entry while open, as the viewer does.
import { h } from "../dom.ts";

export interface Sheet {
  body: HTMLElement;
  close(): void;
}

export function openSheet(title: string): Sheet {
  const body = h("div", { class: "elma-sheet-body" });
  const closeButton = h("button", { type: "button", class: "elma-sheet-close", "aria-label": "Close" }, "×");
  const panel = h("div", { class: "elma-sheet", role: "dialog", "aria-modal": "true", "aria-label": title }, h("div", { class: "elma-sheet-head" }, h("h2", {}, title), closeButton), body);
  const overlay = h("div", { class: "elma-sheet-overlay" }, panel);
  let open = true;
  const onPop = (): void => close(false);
  const close = (popHistory = true): void => {
    if (!open) return;
    open = false;
    window.removeEventListener("popstate", onPop);
    overlay.remove();
    if (popHistory && history.state?.elmaSheet) history.back();
  };
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  closeButton.addEventListener("click", () => close());
  history.pushState({ elmaSheet: true }, "", location.href);
  window.addEventListener("popstate", onPop);
  document.body.append(overlay);
  return { body, close: () => close() };
}

/** Lets the person pick a file on the phone; resolves null if they cancel. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept });
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}
