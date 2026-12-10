// A tiny hash router: "#/note?p=Canon%2FPeople%2FClara.md" → the screen
// registered for "/note", given the query. Hash routes need no server, and each
// one is a WebView history entry, so Android's back button walks them.

export type Screen = (params: URLSearchParams) => HTMLElement | Promise<HTMLElement>;

export class Router {
  private readonly routes = new Map<string, Screen>();
  private readonly root: HTMLElement;
  private readonly home: Screen;
  private renderId = 0;

  constructor(root: HTMLElement, home: Screen) {
    this.root = root;
    this.home = home;
  }

  add(path: string, screen: Screen): void {
    this.routes.set(path, screen);
  }

  start(): void {
    window.addEventListener("hashchange", () => void this.render());
    void this.render();
  }

  /** Draws the current route again (after a sync changed the vault). */
  refresh(): void {
    void this.render(false);
  }

  private async render(scrollTop = true): Promise<void> {
    const id = ++this.renderId;
    const hash = location.hash.replace(/^#/, "") || "/";
    const q = hash.indexOf("?");
    const path = q < 0 ? hash : hash.slice(0, q);
    const params = new URLSearchParams(q < 0 ? "" : hash.slice(q + 1));
    const screen = this.routes.get(path) ?? this.home;
    let el: HTMLElement;
    try {
      el = await screen(params);
    } catch (e) {
      el = errorScreen(e);
    }
    if (id !== this.renderId) return; // a newer route won the race
    this.root.replaceChildren(el);
    const target = el.dataset.scrollTo ? document.getElementById(el.dataset.scrollTo) : null;
    if (target) target.scrollIntoView();
    else if (scrollTop) window.scrollTo(0, 0);
  }
}

function errorScreen(e: unknown): HTMLElement {
  const main = document.createElement("main");
  main.className = "elma-screen";
  const p = document.createElement("p");
  p.className = "elma-notice";
  p.textContent = `Something went wrong: ${e instanceof Error ? e.message : String(e)}`;
  main.append(p);
  return main;
}

export function href(path: string): string {
  return `#${path}`;
}
