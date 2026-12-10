// The Sync screen's operations on the phone: the token, the first clone,
// syncing, and removing the clone. The git work itself is in sync.ts (shared
// with the tests) and in the native plugin.
import "../polyfill.ts";
import { BRANCH, REPO, REPO_URL, VAULT_DIR } from "../config.ts";
import { ElmaNative, type NativeProgress } from "./native.ts";
import { nativeFs } from "./native-fs.ts";
import { gitHubApi, nativeHttp } from "./native-http.ts";
import { handOffConflict, identity, setIdentity, sync, type GitContext, type HandedOff, type Identity, type SyncResult } from "./sync.ts";

export function gitContext(): GitContext {
  return {
    fs: nativeFs,
    http: nativeHttp,
    dir: `/${VAULT_DIR}`,
    afterFetch: async () => {
      await ElmaNative.explodePacks({ gitdir: `${VAULT_DIR}/.git` });
    },
  };
}

export interface Account {
  login: string;
  identity: Identity;
  canPush: boolean;
}

interface GitHubUser {
  login: string;
  id: number;
  name: string | null;
}

/**
 * Who the token belongs to, and whether it can write to the vault's repository.
 * Commits from the phone are signed with the GitHub account's name and its
 * private no-reply email (the author's choice, docs/PLAN.md).
 */
export async function account(): Promise<Account> {
  const user = await gitHubApi<GitHubUser>("/user");
  let canPush = false;
  try {
    const repo = await gitHubApi<{ permissions?: { push?: boolean } }>(`/repos/${REPO}`);
    canPush = repo.permissions?.push === true;
  } catch {
    throw new Error(`The token cannot see ${REPO}. Give it access to that repository (Repository access → Only select repositories).`);
  }
  return {
    login: user.login,
    identity: { name: user.name?.trim() || user.login, email: `${user.id}+${user.login}@users.noreply.github.com` },
    canPush,
  };
}

export async function hasToken(): Promise<boolean> {
  return (await ElmaNative.hasToken()).value;
}

/** Stores the token in the Keystore, then checks it with GitHub; a refused token is removed again. */
export async function saveToken(token: string): Promise<Account> {
  await ElmaNative.setToken({ token });
  try {
    return await account();
  } catch (e) {
    await ElmaNative.clearToken();
    throw e;
  }
}

export async function removeToken(): Promise<void> {
  await ElmaNative.clearToken();
}

export function onProgress(fn: (p: NativeProgress) => void): Promise<{ remove: () => Promise<void> }> {
  return ElmaNative.addListener("progress", fn);
}

/** The first, shallow clone (native, streamed to storage), then the commit identity. */
/** Runs a long step with the screen kept on (Android may pause an app whose screen went off). */
async function awake<T>(run: () => Promise<T>): Promise<T> {
  await ElmaNative.keepAwake({ on: true }).catch(() => undefined);
  try {
    return await run();
  } finally {
    await ElmaNative.keepAwake({ on: false }).catch(() => undefined);
  }
}

export async function cloneVault(): Promise<{ files: number }> {
  const who = await account();
  return awake(async () => {
    const res = await ElmaNative.clone({ url: REPO_URL, branch: BRANCH, dir: VAULT_DIR });
    await setIdentity(gitContext(), who.identity);
    return { files: res.files };
  });
}

export async function syncNow(): Promise<SyncResult> {
  const ctx = gitContext();
  if (!(await identity(ctx))) await setIdentity(ctx, (await account()).identity);
  return awake(() => sync(ctx));
}

export async function removeVault(): Promise<void> {
  await ElmaNative.rm({ path: VAULT_DIR });
}

/** After a conflict: the phone's commits go to a side branch for Claude; the phone returns to GitHub's main. */
export function sendConflictToBranch(): Promise<HandedOff> {
  return handOffConflict(gitContext());
}
