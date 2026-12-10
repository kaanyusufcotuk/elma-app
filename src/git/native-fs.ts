// isomorphic-git's file system, on the native plugin. Reads stream through the
// WebView's local file route; writes go to native code in base64 slices.
import { ElmaNative, fileUrl, storageRoot, toBase64 } from "./native.ts";
import { statLike, type StatLike } from "./stat.ts";

/** Bytes per writeFile call: big files (map images) go in several calls. */
const WRITE_SLICE = 4 * 1024 * 1024;

type Code = "ENOENT" | "EEXIST" | "ENOTDIR" | "ENOTEMPTY" | "EISDIR" | "EIO" | string;

function fsError(code: Code, message: string): Error {
  return Object.assign(new Error(`${code}: ${message}`), { code });
}

async function call<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    const err = e as { code?: string; message?: string };
    throw fsError(err.code ?? "EIO", err.message ?? String(e));
  }
}

const rel = (path: string): string => path.replace(/^\/+/, "");

export async function readBytes(path: string): Promise<Uint8Array> {
  const root = await storageRoot();
  let res: Response;
  try {
    res = await fetch(fileUrl(root, rel(path)), { cache: "no-store" });
  } catch {
    throw fsError("ENOENT", path);
  }
  if (!res.ok) throw fsError("ENOENT", path);
  return new Uint8Array(await res.arrayBuffer());
}

/** Creates the folders above `path`, as `mkdir -p` does. */
export async function ensureParent(path: string): Promise<void> {
  const parts = rel(path).split("/").slice(0, -1);
  for (let i = 1; i <= parts.length; i++) {
    try {
      await ElmaNative.mkdir({ path: parts.slice(0, i).join("/") });
    } catch (e) {
      if ((e as { code?: string }).code !== "EEXIST") throw fsError((e as { code?: string }).code ?? "EIO", (e as Error).message);
    }
  }
}

export async function writeBytes(path: string, data: Uint8Array): Promise<void> {
  if (data.length === 0) {
    await call(ElmaNative.writeFile({ path: rel(path), data: "" }));
    return;
  }
  for (let i = 0; i < data.length; i += WRITE_SLICE) {
    const slice = data.subarray(i, i + WRITE_SLICE);
    await call(ElmaNative.writeFile({ path: rel(path), data: toBase64(slice), append: i > 0 }));
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const nativeFs = {
  promises: {
    async readFile(path: string, opts?: { encoding?: string } | string): Promise<Uint8Array | string> {
      const bytes = await readBytes(path);
      const encoding = typeof opts === "string" ? opts : opts?.encoding;
      return encoding === "utf8" ? decoder.decode(bytes) : bytes;
    },
    async writeFile(path: string, data: Uint8Array | string): Promise<void> {
      await writeBytes(path, typeof data === "string" ? encoder.encode(data) : data);
    },
    async unlink(path: string): Promise<void> {
      await call(ElmaNative.unlink({ path: rel(path) }));
    },
    async readdir(path: string): Promise<string[]> {
      return (await call(ElmaNative.readdir({ path: rel(path) }))).names;
    },
    async mkdir(path: string): Promise<void> {
      await call(ElmaNative.mkdir({ path: rel(path) }));
    },
    async rmdir(path: string): Promise<void> {
      await call(ElmaNative.rmdir({ path: rel(path) }));
    },
    async stat(path: string): Promise<StatLike> {
      const s = await call(ElmaNative.stat({ path: rel(path) }));
      return statLike(s.type, s.size, s.mtimeMs);
    },
    async lstat(path: string): Promise<StatLike> {
      return nativeFs.promises.stat(path);
    },
    async readlink(path: string): Promise<string> {
      throw fsError("EINVAL", `no symbolic links in the vault: ${path}`);
    },
    async symlink(_target: string, path: string): Promise<void> {
      throw fsError("EPERM", `no symbolic links in the vault: ${path}`);
    },
    async chmod(): Promise<void> {},
  },
};
