// The dock: one track at a time, fixed at the bottom of the screen, staying
// while notes change (as Elma Entry's dock does at the bottom right of Obsidian).
import { h } from "../dom.ts";
import type { Track } from "./model.ts";

let dock: HTMLElement | null = null;
let playing: string | null = null;

export const playingKey = (): string | null => playing;

function markPlaying(): void {
  for (const row of document.querySelectorAll<HTMLElement>(".elma-track[data-key]")) {
    row.classList.toggle("is-playing", !!playing && row.dataset.key === playing);
  }
}

export function closeDock(): void {
  dock?.remove();
  dock = null;
  playing = null;
  document.body.classList.remove("has-elma-dock");
  markPlaying();
}

export function play(track: Track): void {
  if (!track.key) return;
  closeDock();
  const title = h("span", { class: "elma-dock-title" }, `♪ ${track.title}`);
  const head = h("div", { class: "elma-dock-head" }, title);
  const button = (text: string, label: string, run: (b: HTMLButtonElement) => void): HTMLButtonElement => {
    const b = h("button", { type: "button", class: "elma-dock-button", "aria-label": label }, text);
    b.addEventListener("click", (e) => {
      e.preventDefault();
      run(b);
    });
    head.append(b);
    return b;
  };
  const body = h("div", { class: "elma-dock-body" });
  const el = h("div", { class: "elma-dock", role: "region", "aria-label": "Now playing" }, head, body);
  if (track.href) {
    const open = h("a", { class: "elma-dock-button", href: track.href, target: "_blank", rel: "noopener", "aria-label": "Open in the browser" }, "↗");
    head.append(open);
  }
  button("–", "Fold", (b) => {
    el.classList.toggle("is-folded");
    b.textContent = el.classList.contains("is-folded") ? "+" : "–";
  });
  button("×", "Stop and close", () => closeDock());
  if (track.embed) {
    const src = track.embed.src.includes("youtube.com/embed/")
      ? `${track.embed.src}${track.embed.src.includes("?") ? "&" : "?"}autoplay=1`
      : track.embed.src;
    body.append(
      h("iframe", {
        src,
        height: String(track.embed.height),
        frameborder: "0",
        allowfullscreen: true,
        allow: "autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture",
        referrerpolicy: "strict-origin-when-cross-origin",
        title: track.title,
      }),
    );
  } else if (track.audio) {
    body.append(h("audio", { src: track.audio, controls: true, autoplay: true }));
  }
  document.body.append(el);
  document.body.classList.add("has-elma-dock");
  dock = el;
  playing = track.key;
  markPlaying();
}
