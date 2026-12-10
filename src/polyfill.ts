// isomorphic-git uses Node's Buffer; the WebView has none. Imported first.
import { Buffer } from "buffer";

(globalThis as { Buffer?: typeof Buffer }).Buffer ??= Buffer;
