// What the app knows: whether a vault is on the phone, and its index.
import { ElmaNative, isNative } from "./git/native.ts";
import { VAULT_DIR } from "./config.ts";
import { VaultIndex } from "./vault/index.ts";

export type VaultStatus = "none" | "ready";

let indexPromise: Promise<VaultIndex | null> | undefined;
const listeners = new Set<() => void>();

/** True when the sample vault stands in for the clone (a browser in development). */
export const usingSample = (): boolean => !isNative() && import.meta.env.DEV;

export async function vaultExists(): Promise<boolean> {
  if (usingSample()) return true;
  if (!isNative()) return false;
  try {
    await ElmaNative.stat({ path: `${VAULT_DIR}/.git/HEAD` });
    return true;
  } catch {
    return false;
  }
}

async function build(): Promise<VaultIndex | null> {
  // Spelled out (not usingSample()) so production builds drop the sample vault entirely.
  if (import.meta.env.DEV && !isNative()) {
    const { sampleSource } = await import("./vault/sample-source.ts");
    return VaultIndex.build(sampleSource());
  }
  if (!(await vaultExists())) return null;
  const { nativeSource } = await import("./vault/native-source.ts");
  return VaultIndex.build(await nativeSource());
}

/** The vault's index, built once and again after a sync changes the vault. */
export function vault(): Promise<VaultIndex | null> {
  indexPromise ??= build().catch((e) => {
    indexPromise = undefined;
    throw e;
  });
  return indexPromise;
}

export function reloadVault(): void {
  indexPromise = undefined;
  for (const fn of listeners) fn();
}

export function onVaultChange(fn: () => void): void {
  listeners.add(fn);
}

// ------------------------------------------------------------- last sync
// A per-phone convenience: what the last sync said, shown on the Sync screen.

export interface LastSync {
  at: string;
  ok: boolean;
  message: string;
  conflicts?: string[];
}

const LAST_SYNC_KEY = "elma.lastSync";

export function lastSync(): LastSync | null {
  try {
    const raw = localStorage.getItem(LAST_SYNC_KEY);
    return raw ? (JSON.parse(raw) as LastSync) : null;
  } catch {
    return null;
  }
}

export function setLastSync(s: LastSync): void {
  try {
    localStorage.setItem(LAST_SYNC_KEY, JSON.stringify(s));
  } catch {
    // Storage unavailable: the screen simply shows no history.
  }
}
