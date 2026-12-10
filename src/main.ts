// The Elma theme, read as-is from the vault copy: its colours, its fonts
// (embedded as data URIs) and, later, its note styles (.markdown-rendered…).
import "../reference/theme/theme.css";
import "./styles/app.css";

import { Router } from "./router";
import { followSystemTheme } from "./theme";
import { homeScreen } from "./screens/home";
import { placeholderScreen } from "./screens/placeholder";
import { SECTIONS } from "./sections";

followSystemTheme();

const root = document.getElementById("app");
if (!root) throw new Error("#app is missing from index.html");

const router = new Router(root, homeScreen);
for (const section of SECTIONS) {
  router.add(section.path, () => placeholderScreen(section));
}
router.start();
