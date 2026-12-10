// isomorphic-git's HTTP client on the native plugin. GitHub's git endpoints
// send no CORS headers, so the WebView cannot call them itself; Capacitor's
// own HTTP patch reads binary POST replies as text and would corrupt packs.
// The plugin streams each reply to a file, read back through the local route.
import type { GitHttpRequest, GitHttpResponse, HttpClient } from "isomorphic-git";
import { ElmaNative, fileUrl, storageRoot, toBase64 } from "./native.ts";

async function collect(body: GitHttpRequest["body"]): Promise<Uint8Array | undefined> {
  if (!body) return undefined;
  const parts: Uint8Array[] = [];
  for await (const chunk of body) parts.push(chunk);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

async function* streamOf(res: Response, cleanup: () => Promise<void>): AsyncGenerator<Uint8Array> {
  try {
    if (!res.body) {
      yield new Uint8Array(await res.arrayBuffer());
      return;
    }
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      yield value;
    }
  } finally {
    await cleanup();
  }
}

/** One request through the plugin; returns the reply and its body as a stream. */
export async function nativeRequest(
  url: string,
  method = "GET",
  headers: Record<string, string> = {},
  body?: Uint8Array,
): Promise<{ status: number; statusText: string; url: string; headers: Record<string, string>; body: AsyncGenerator<Uint8Array> }> {
  const res = await ElmaNative.request({
    url,
    method,
    headers,
    body: body && body.length ? toBase64(body) : undefined,
  });
  const root = await storageRoot();
  const file = await fetch(fileUrl(root, res.file), { cache: "no-store" });
  const cleanup = async (): Promise<void> => {
    await ElmaNative.unlink({ path: res.file }).catch(() => undefined);
  };
  return { status: res.status, statusText: res.statusText, url: res.url, headers: res.headers, body: streamOf(file, cleanup) };
}

export const nativeHttp: HttpClient = {
  async request(req: GitHttpRequest): Promise<GitHttpResponse> {
    const res = await nativeRequest(req.url, req.method ?? "GET", req.headers ?? {}, await collect(req.body));
    return {
      url: res.url,
      method: req.method,
      statusCode: res.status,
      statusMessage: res.statusText,
      headers: res.headers,
      body: res.body,
    };
  },
};

export class GitHubError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Calls the GitHub REST API (the token is added natively) and parses its JSON reply. */
export async function gitHubApi<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  let body: Uint8Array | undefined;
  if (init.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = new TextEncoder().encode(JSON.stringify(init.body));
  }
  const res = await nativeRequest(`https://api.github.com${path}`, init.method ?? "GET", headers, body);
  const chunks: Uint8Array[] = [];
  for await (const c of res.body) chunks.push(c);
  const text = new TextDecoder().decode(await new Blob(chunks as BlobPart[]).arrayBuffer());
  if (res.status === 401) throw new GitHubError(401, "GitHub refused the token (401). It may be mistyped, expired or revoked.");
  if (res.status >= 400) {
    let message = "";
    try {
      message = (JSON.parse(text) as { message?: string }).message ?? "";
    } catch {
      // not JSON
    }
    throw new GitHubError(res.status, `GitHub: ${message || `HTTP ${res.status}`}`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

/** GitHub's GraphQL API, for what the REST API needs PATCH for (HttpURLConnection has no PATCH). */
export async function gitHubGraphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await gitHubApi<{ data?: T; errors?: { message: string }[] }>("/graphql", { method: "POST", body: { query, variables } });
  if (res.errors?.length) throw new Error(`GitHub: ${res.errors.map((e) => e.message).join("; ")}`);
  return res.data as T;
}
