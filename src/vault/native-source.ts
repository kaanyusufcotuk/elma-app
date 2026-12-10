// The vault clone in the app's storage, as a VaultSource.
import git from "isomorphic-git";
import { ensureParent, nativeFs, readBytes, writeBytes } from "../git/native-fs.ts";
import { fileUrl, storageRoot } from "../git/native.ts";
import { VAULT_DIR } from "../config.ts";
import type { VaultSource } from "./index.ts";

export async function nativeSource(): Promise<VaultSource> {
  const root = await storageRoot();
  const decoder = new TextDecoder();
  return {
    // The files git tracks, read from the index in one go (no directory walk).
    list: () => git.listFiles({ fs: nativeFs, dir: `/${VAULT_DIR}` }),
    readText: async (path) => decoder.decode(await readBytes(`${VAULT_DIR}/${path}`)),
    mediaUrl: (path) => fileUrl(root, `${VAULT_DIR}/${path}`),
    writeText: async (path, text) => {
      await ensureParent(`${VAULT_DIR}/${path}`);
      await writeBytes(`${VAULT_DIR}/${path}`, new TextEncoder().encode(text));
    },
    writeBytes: async (path, data) => {
      await ensureParent(`${VAULT_DIR}/${path}`);
      await writeBytes(`${VAULT_DIR}/${path}`, data);
    },
  };
}
