// Claude results: Claude's open pull requests on the vault repository (cloud
// sessions push claude/… branches), their changed files, and merging (squash,
// then the branch is deleted: the author's choice) or closing them.
import { REPO } from "../config.ts";
import { gitHubApi, gitHubGraphql } from "../git/native-http.ts";

export interface PullRequest {
  number: number;
  node_id: string;
  title: string;
  body: string | null;
  html_url: string;
  created_at: string;
  updated_at: string;
  draft?: boolean;
  head: { ref: string; sha: string };
  user: { login: string } | null;
}

export interface ChangedFile {
  filename: string;
  status: "added" | "removed" | "modified" | "renamed" | "copied" | "changed" | "unchanged";
  additions: number;
  deletions: number;
  patch?: string;
  previous_filename?: string;
}

export interface PullDetail extends PullRequest {
  mergeable: boolean | null;
  mergeable_state: string;
}

/** Claude's pull requests: the open ones from claude/… branches. */
export function isClaudes(pr: PullRequest): boolean {
  return pr.head.ref.startsWith("claude/");
}

export async function listResults(): Promise<PullRequest[]> {
  const prs = await gitHubApi<PullRequest[]>(`/repos/${REPO}/pulls?state=open&per_page=100&sort=created&direction=desc`);
  return prs.filter(isClaudes);
}

export async function pullDetail(n: number): Promise<{ pr: PullDetail; files: ChangedFile[] }> {
  const [pr, files] = await Promise.all([
    gitHubApi<PullDetail>(`/repos/${REPO}/pulls/${n}`),
    gitHubApi<ChangedFile[]>(`/repos/${REPO}/pulls/${n}/files?per_page=100`),
  ]);
  return { pr, files };
}

/**
 * Squash-merges exactly the commit that was shown (GitHub refuses if the
 * branch moved since), then deletes the claude/… branch.
 */
export async function mergeResult(pr: PullRequest): Promise<{ branchDeleted: boolean }> {
  await gitHubApi(`/repos/${REPO}/pulls/${pr.number}/merge`, {
    method: "PUT",
    body: { merge_method: "squash", sha: pr.head.sha, commit_title: `${pr.title} (#${pr.number})` },
  });
  try {
    await gitHubApi(`/repos/${REPO}/git/refs/heads/${pr.head.ref.split("/").map(encodeURIComponent).join("/")}`, { method: "DELETE" });
    return { branchDeleted: true };
  } catch {
    return { branchDeleted: false };
  }
}

export async function closeResult(pr: PullRequest): Promise<void> {
  await gitHubGraphql(`mutation($id: ID!) { closePullRequest(input: { pullRequestId: $id }) { pullRequest { state } } }`, { id: pr.node_id });
}

/** A unified diff patch, as lines tagged for display. */
export function patchLines(patch: string): { kind: "add" | "del" | "hunk" | "ctx"; text: string }[] {
  return patch.split("\n").map((text) => ({
    kind: text.startsWith("@@") ? "hunk" : text.startsWith("+") ? "add" : text.startsWith("-") ? "del" : "ctx",
    text,
  }));
}
