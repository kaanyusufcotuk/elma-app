// The Elma theme, read as-is from the vault copy: its colours, its fonts
// (embedded as data URIs) and its note styles (.markdown-rendered…).
import "./polyfill.ts";
import "../reference/theme/theme.css";
import "./styles/app.css";
import "./styles/note.css";
import "./styles/entry.css";
import "./styles/map.css";

import { Router } from "./router.ts";
import { followSystemTheme } from "./theme.ts";
import { homeScreen } from "./screens/home.ts";
import { placeholderScreen } from "./screens/placeholder.ts";
import { browseScreen } from "./screens/browse.ts";
import { noteScreen } from "./screens/note.ts";
import { missingScreen } from "./screens/missing.ts";
import { syncScreen } from "./screens/sync.ts";
import { questionsScreen } from "./screens/questions.ts";
import { claudeScreen } from "./screens/claude.ts";
import { prScreen } from "./screens/pr.ts";
import { propsScreen } from "./screens/props.ts";
import { newNoteScreen } from "./screens/new-note.ts";
import { mapScreen, mapsScreen } from "./screens/maps.ts";
import { SECTIONS } from "./sections.ts";
import { onVaultChange } from "./state.ts";

followSystemTheme();

const root = document.getElementById("app");
if (!root) throw new Error("#app is missing from index.html");

const router = new Router(root, homeScreen);
for (const section of SECTIONS) {
  if (section.milestone) router.add(section.path, () => placeholderScreen(section));
}
router.add("/browse", browseScreen);
router.add("/search", browseScreen);
router.add("/note", noteScreen);
router.add("/missing", missingScreen);
router.add("/sync", syncScreen);
router.add("/questions", questionsScreen);
router.add("/claude", claudeScreen);
router.add("/pr", prScreen);
router.add("/props", propsScreen);
router.add("/new", newNoteScreen);
router.add("/maps", mapsScreen);
router.add("/map", mapScreen);
// The editor (CodeMirror) loads only when a note is edited.
router.add("/edit", async (params) => (await import("./screens/editor.ts")).editorScreen(params));
onVaultChange(() => {
  // A sync changed the vault: redraw what is on screen, except Sync itself.
  if (!location.hash.startsWith("#/sync")) router.refresh();
});
router.start();
