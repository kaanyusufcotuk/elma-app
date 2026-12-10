// A small element helper, so screens read as their markup does.

type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value === undefined) continue;
    el.setAttribute(name, value === true ? "" : value);
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return el;
}

/** An element holding HTML the app rendered itself (Markdown output, escaped). */
export function rendered<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, html: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  el.innerHTML = html;
  return el;
}

/** "← Contents" or "← Back": back walks the WebView history when there is one. */
export function backLink(label = "Contents", path = "/"): HTMLAnchorElement {
  const a = h("a", { class: "elma-back", href: `#${path}` }, `← ${label}`);
  return a;
}

export function notice(title: string, ...body: Child[]): HTMLElement {
  return h("div", { class: "elma-notice" }, h("p", { class: "elma-notice-title" }, title), ...body);
}
