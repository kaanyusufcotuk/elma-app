// Development only (npm run dev, screenshots): the sample notes in
// reference/vault, so screens can be tried in a browser without a phone.
import type { VaultSource } from "./index.ts";

const texts = import.meta.glob("../../reference/vault/**/*.md", { query: "?raw", import: "default" });
const media = import.meta.glob(["../../reference/vault/**/*.png", "../../reference/vault/**/*.mp3"], {
  query: "?url",
  import: "default",
  eager: true,
});
const PREFIX = "../../reference/vault/";

export function sampleSource(): VaultSource {
  const strip = (k: string): string => k.slice(PREFIX.length);
  return {
    list: async () => [...Object.keys(texts), ...Object.keys(media)].map(strip),
    readText: async (path) => (await texts[PREFIX + path]!()) as string,
    mediaUrl: (path) => (media[PREFIX + path] as string | undefined) ?? "",
  };
}
