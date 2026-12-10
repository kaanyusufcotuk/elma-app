// Obsidian's theme switch: the Elma theme styles `.theme-light` (Day) and
// `.theme-dark` (Night) on <body>. The app follows the phone's setting.
export function followSystemTheme(): void {
  const dark = window.matchMedia("(prefers-color-scheme: dark)");
  const apply = (): void => {
    document.body.classList.toggle("theme-dark", dark.matches);
    document.body.classList.toggle("theme-light", !dark.matches);
  };
  apply();
  dark.addEventListener("change", apply);
}
