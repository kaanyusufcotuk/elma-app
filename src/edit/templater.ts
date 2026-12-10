// Templater's folder → template pairs, read from the vault on the phone
// (.obsidian/plugins/templater-obsidian/data.json); the copy in reference/
// stands in when the vault does not carry it.
import fallback from "../../reference/plugins/templater-obsidian/data.json?raw";
import type { VaultIndex } from "../vault/index.ts";
import { folderTemplates, TEMPLATER_CONFIG, type FolderTemplate } from "./templates.ts";

export async function loadTemplater(index: VaultIndex): Promise<FolderTemplate[]> {
  const json = index.allFiles.includes(TEMPLATER_CONFIG) ? await index.source.readText(TEMPLATER_CONFIG) : fallback;
  return folderTemplates(json).filter((p) => index.allFiles.includes(p.template));
}
