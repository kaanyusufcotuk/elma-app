// A tiny hash router: "#/maps" → the screen registered for "/maps".
// Hash routes need no server and survive the WebView's file-like origin.

export type Screen = () => HTMLElement;

export class Router {
  private readonly routes = new Map<string, Screen>();

  constructor(
    private readonly root: HTMLElement,
    private readonly home: Screen,
  ) {}

  add(path: string, screen: Screen): void {
    this.routes.set(path, screen);
  }

  start(): void {
    window.addEventListener("hashchange", () => this.render());
    this.render();
  }

  private render(): void {
    const path = location.hash.replace(/^#/, "") || "/";
    const screen = this.routes.get(path) ?? this.home;
    this.root.replaceChildren(screen());
    window.scrollTo(0, 0);
  }
}

export function href(path: string): string {
  return `#${path}`;
}
