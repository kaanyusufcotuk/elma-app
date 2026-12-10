// Development only (npm run dev, screenshots): the sample notes in
// reference/vault, so screens can be tried in a browser without a phone.
import type { VaultSource } from "./index.ts";

const texts = import.meta.glob(["../../reference/vault/**/*.md", "../../reference/vault/**/*.csv", "../../reference/vault/**/*.json"], { query: "?raw", import: "default" });
const media = import.meta.glob(["../../reference/vault/**/*.png", "../../reference/vault/**/*.mp3"], {
  query: "?url",
  import: "default",
  eager: true,
});
const PREFIX = "../../reference/vault/";

/** Edits made in the browser, kept in memory until the page reloads. */
const edits = new Map<string, string>();
const added = new Map<string, string>(); // new binary files → object URLs

export function sampleSource(): VaultSource {
  const strip = (k: string): string => k.slice(PREFIX.length);
  return {
    list: async () => [...new Set([...[...Object.keys(texts), ...Object.keys(media)].map(strip), ...edits.keys(), ...added.keys()])],
    readText: async (path) => edits.get(path) ?? ((await texts[PREFIX + path]!()) as string),
    writeText: async (path, text) => void edits.set(path, text),
    writeBytes: async (path, data) => void added.set(path, URL.createObjectURL(new Blob([data as BlobPart]))),
    mediaUrl: (path) => added.get(path) ?? (media[PREFIX + path] as string | undefined) ?? "",
  };
}
