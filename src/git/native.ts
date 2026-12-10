// The app's native plugin (android/…/ElmaNativePlugin.java): file operations
// in private storage, HTTP whose responses land in files, the streamed
// shallow clone, and the GitHub token kept in the Android Keystore.
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface NativeProgress {
  operation: "clone" | "request" | "unpack";
  phase: string;
  done: number;
  /** 0 when unknown */
  total: number;
  /** For phase "server": a line of GitHub's own progress ("Counting objects: 45% (100/220)"). */
  message?: string;
}

export interface NativeResponse {
  url: string;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  /** The response body, relative to the storage root; the caller reads and unlinks it. */
  file: string;
}

export interface ElmaNativePlugin {
  info(): Promise<{ root: string }>;
  stat(o: { path: string }): Promise<{ type: "file" | "dir"; size: number; mtimeMs: number }>;
  readdir(o: { path: string }): Promise<{ names: string[] }>;
  mkdir(o: { path: string }): Promise<void>;
  rmdir(o: { path: string }): Promise<void>;
  unlink(o: { path: string }): Promise<void>;
  rm(o: { path: string }): Promise<void>;
  rename(o: { from: string; to: string }): Promise<void>;
  writeFile(o: { path: string; data: string; append?: boolean }): Promise<void>;
  request(o: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
  }): Promise<NativeResponse>;
  clone(o: { url: string; branch: string; dir: string }): Promise<{ head: string; files: number }>;
  explodePacks(o: { gitdir: string }): Promise<{ packs: number }>;
  keepAwake(o: { on: boolean }): Promise<void>;
  share(o: { text: string; title?: string }): Promise<{ target: "claude" | "chooser" }>;
  setToken(o: { token: string }): Promise<void>;
  hasToken(): Promise<{ value: boolean }>;
  clearToken(): Promise<void>;
  addListener(event: "progress", fn: (p: NativeProgress) => void): Promise<PluginListenerHandle>;
}

export const ElmaNative = registerPlugin<ElmaNativePlugin>("ElmaNative");

export const isNative = (): boolean => Capacitor.isNativePlatform();

let rootPromise: Promise<string> | undefined;

/** The absolute path of the app's storage root (its files directory). */
export function storageRoot(): Promise<string> {
  rootPromise ??= ElmaNative.info().then((i) => i.root);
  return rootPromise;
}

/**
 * The URL under which the WebView's local server streams a file from the app's
 * storage (Capacitor's file route): reading through it needs no base64.
 */
export function fileUrl(root: string, relPath: string): string {
  const abs = `${root}/${relPath.replace(/^\/+/, "")}`;
  const encoded = abs.split("/").map(encodeURIComponent).join("/");
  return `${window.location.origin}/_capacitor_file_${encoded}`;
}

/** Bytes → base64, in slices so large files never build one huge argument list. */
export function toBase64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof native === "function") return native.call(bytes);
  let out = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    out += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(out);
}
