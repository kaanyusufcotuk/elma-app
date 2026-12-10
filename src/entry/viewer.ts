// The image viewer, for touch: the picture fitted to the screen; pinch or
// double-tap to zoom, drag to move, swipe for the other pictures; × or Back
// to close. (Elma Entry's viewer, with gestures for the wheel and keys.)
import { h } from "../dom.ts";

export interface ViewerItem {
  sources: string[];
  title: string;
  caption?: string | null;
}

let open: { close: () => void } | null = null;

export function closeViewer(): void {
  open?.close();
}

export function showViewer(items: ViewerItem[], start = 0): void {
  closeViewer();
  const img = h("img", { referrerpolicy: "no-referrer", draggable: "false", alt: "" });
  const stage = h("div", { class: "elma-zoom-stage" }, img);
  const titleEl = h("span", { class: "elma-zoom-title" });
  const captionEl = h("span", { class: "elma-zoom-caption" });
  const countEl = h("span", { class: "elma-zoom-count" });
  const many = items.length > 1;
  const closeButton = h("button", { type: "button", class: "elma-zoom-close", "aria-label": "Close" }, "×");
  const overlay = h(
    "div",
    { class: "elma-zoom", role: "dialog", "aria-modal": "true", "aria-label": "Picture" },
    stage,
    h("div", { class: "elma-zoom-bar" }, titleEl, captionEl, countEl,
      h("span", { class: "elma-zoom-hint" }, `Pinch or double-tap to zoom${many ? " · swipe for the other pictures" : ""}`)),
    closeButton,
  );

  let index = 0;
  let current: ViewerItem;
  let tried = 0;
  let scale = 1;
  let x = 0;
  let y = 0;
  const apply = (): void => {
    img.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    overlay.classList.toggle("is-zoomed", scale > 1);
  };
  img.addEventListener("error", () => {
    if (current && ++tried < current.sources.length) img.src = current.sources[tried]!;
  });
  const show = (i: number): void => {
    index = (i + items.length) % items.length;
    current = items[index]!;
    tried = 0;
    scale = 1;
    x = 0;
    y = 0;
    apply();
    img.alt = current.title;
    img.src = current.sources[0] ?? "";
    titleEl.textContent = current.title;
    const caption = current.caption ? String(current.caption).replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2") : "";
    captionEl.textContent = caption ? ` · ${caption}` : "";
    countEl.textContent = many ? ` · ${index + 1} / ${items.length}` : "";
  };
  if (many) {
    for (const [cls, text, step] of [["is-prev", "‹", -1], ["is-next", "›", 1]] as const) {
      const b = h("button", { type: "button", class: `elma-zoom-arrow ${cls}`, "aria-label": step < 0 ? "Previous" : "Next" }, text);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        show(index + step);
      });
      overlay.append(b);
    }
  }

  const zoomTo = (next: number, cx: number, cy: number): void => {
    next = Math.min(8, Math.max(1, next));
    const r = stage.getBoundingClientRect();
    const px = cx - (r.left + r.width / 2);
    const py = cy - (r.top + r.height / 2);
    x = px - ((px - x) * next) / scale;
    y = py - ((py - y) * next) / scale;
    scale = next;
    if (scale === 1) x = y = 0;
    apply();
  };

  // Gestures: up to two pointers. One pointer pans (zoomed) or swipes (not zoomed);
  // two pinch. A quick second tap toggles zoom.
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch: { dist: number; scale: number } | null = null;
  let pan: { sx: number; sy: number; x0: number; y0: number; moved: boolean } | null = null;
  let lastTap = 0;
  const dist = (): number => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a!.x - b!.x, a!.y - b!.y);
  };
  stage.addEventListener("pointerdown", (e) => {
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      pinch = { dist: dist(), scale };
      pan = null;
    } else if (pointers.size === 1) {
      pan = { sx: e.clientX, sy: e.clientY, x0: x, y0: y, moved: false };
    }
  });
  stage.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      zoomTo((pinch.scale * dist()) / pinch.dist, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
    } else if (pan) {
      const dx = e.clientX - pan.sx;
      const dy = e.clientY - pan.sy;
      if (Math.hypot(dx, dy) > 8) pan.moved = true;
      if (scale > 1) {
        x = pan.x0 + dx;
        y = pan.y0 + dy;
        apply();
      } else {
        img.style.transform = `translate(${dx}px, 0)`;
      }
    }
  });
  const end = (e: PointerEvent): void => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!pan || pointers.size) return;
    const dx = e.clientX - pan.sx;
    if (scale === 1) {
      if (many && Math.abs(dx) > 60) show(index + (dx < 0 ? 1 : -1));
      else apply();
    }
    if (!pan.moved) {
      if (e.target === img) {
        const now = Date.now();
        if (now - lastTap < 300) {
          zoomTo(scale > 1 ? 1 : 2.5, e.clientX, e.clientY);
          lastTap = 0;
        } else {
          lastTap = now;
        }
      } else if (scale === 1) {
        close(); // a tap beside the picture
      }
    }
    pan = null;
  };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);

  // Back (Android's button) closes the viewer: it holds one history entry while open.
  const onPop = (): void => close(false);
  const close = (popHistory = true): void => {
    if (!open) return;
    open = null;
    window.removeEventListener("popstate", onPop);
    document.removeEventListener("keydown", onKey, true);
    overlay.remove();
    if (popHistory && history.state?.elmaViewer) history.back();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") close();
    else if (many && (e.key === "ArrowLeft" || e.key === "ArrowRight")) show(index + (e.key === "ArrowLeft" ? -1 : 1));
  };
  closeButton.addEventListener("click", () => close());
  history.pushState({ elmaViewer: true }, "", location.href);
  window.addEventListener("popstate", onPop);
  document.addEventListener("keydown", onKey, true);
  document.body.append(overlay);
  open = { close: () => close() };
  show(start);
}
