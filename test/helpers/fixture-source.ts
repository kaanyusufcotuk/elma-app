// The reference vault as a VaultSource, for tests.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { VaultSource } from "../../src/vault/index.ts";

export const FIXTURE_ROOT = new URL("../../reference/vault/", import.meta.url).pathname;

export function fixtureSource(root = FIXTURE_ROOT, extra: Record<string, string> = {}): VaultSource {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? walk(p) : [relative(root, p)];
    });
  return {
    list: async () => [...walk(root), ...Object.keys(extra)],
    readText: async (path) => extra[path] ?? readFileSync(join(root, path), "utf8"),
    mediaUrl: (path) => `media:${path}`,
  };
}
