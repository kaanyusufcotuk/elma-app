// Sending a hand-off: sync first (so Claude works on what the phone has), then
// Android's share sheet, straight to the Claude app when it is installed.
import { h } from "../dom.ts";
import { ElmaNative, isNative } from "../git/native.ts";
import { reloadVault, setLastSync, vaultExists } from "../state.ts";
import type { HandOff } from "./handoff.ts";

async function syncFirst(): Promise<void> {
  if (!isNative() || !(await vaultExists())) return;
  const svc = await import("../git/service.ts");
  if (!(await svc.hasToken())) throw new Error("Set up Sync first: Claude reads the vault from GitHub.");
  const { describeResult } = await import("../git/sync.ts");
  try {
    const result = await svc.syncNow();
    setLastSync({ at: new Date().toISOString(), ok: true, message: describeResult(result) });
    if (result.pulled || result.committed) reloadVault();
  } catch (e) {
    const err = e as { step?: string; message: string; conflicts?: string[] };
    setLastSync({ at: new Date().toISOString(), ok: false, message: err.step ? `Stopped ${err.step}: ${err.message}` : err.message, conflicts: err.conflicts });
    throw new Error(`Sync stopped, so nothing was sent to Claude: ${err.message}`);
  }
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** A hand-off button with its status line: syncing, sent, or why not, and the request to copy. */
export function handOffButton(handOff: HandOff, extraLabel = ""): HTMLElement {
  const button = h("button", { type: "button", class: "elma-button elma-handoff-button" }, handOff.label + extraLabel);
  const status = h("div", { class: "elma-handoff-status", role: "status", "aria-live": "polite" });
  const copyButton = h("button", { type: "button", class: "elma-link-button" }, "Copy the request");
  copyButton.addEventListener("click", async () => {
    copyButton.textContent = (await copy(handOff.request)) ? "Copied" : "Copy failed: select the text";
  });
  const requestView = h("details", { class: "elma-handoff-request" }, h("summary", {}, "The request"), h("p", {}, h("code", {}, handOff.request)), copyButton);

  button.addEventListener("click", async () => {
    button.disabled = true;
    status.replaceChildren(h("p", { class: "elma-progress-text" }, "Syncing first…"));
    try {
      await syncFirst();
      if (isNative()) {
        const { target } = await ElmaNative.share({ text: handOff.request, title: "Send to Claude" });
        status.replaceChildren(
          h("p", { class: "elma-progress-text" }, target === "claude" ? "Synced and sent to the Claude app." : "Synced. Choose Claude in the share sheet."),
        );
      } else {
        const copied = await copy(handOff.request);
        status.replaceChildren(h("p", { class: "elma-progress-text" }, copied ? "Copied (the share sheet opens on the phone)." : "On the phone this opens the share sheet."));
      }
      requestView.open = true;
    } catch (e) {
      status.replaceChildren(h("p", { class: "elma-error" }, (e as Error).message));
    } finally {
      button.disabled = false;
    }
  });
  return h("div", { class: "elma-handoff" }, h("div", { class: "elma-handoff-head" }, button, h("span", { class: "elma-handoff-summary" }, handOff.summary)), status, requestView);
}
