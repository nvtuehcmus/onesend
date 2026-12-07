/**
 * The onesend service worker. It hands the browser bytes that a page of the
 * app has decrypted, in two ways:
 *
 * - `/dl/<id>` is a streamed attachment whose bytes a page supplies chunk by
 *   chunk. That lets a download of any size go straight to disk instead of
 *   through memory, in browsers that cannot write files directly.
 * - `/dl/play/<token>` is a page with a player in it, and `/dl/media/<token>`
 *   is what it plays: each part it asks for is asked from the page that shows
 *   the file. That lets a video start and jump at once, whatever its size.
 *
 * It caches nothing and never sees a key.
 */
import type {
  MediaAnswer,
  MediaCancel,
  MediaRequest,
  PageMessage,
  RegisterDownload,
  WorkerMessage,
} from "./protocol";
import { parseRange } from "./range";

declare const self: ServiceWorkerGlobalScope;

interface Pending {
  port: MessagePort;
  name: string;
  size: number;
}

const pending = new Map<string, Pending>();

self.addEventListener("install", () => {
  void self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("message", (event) => {
  const data = event.data as RegisterDownload | undefined;
  const port = event.ports[0];
  if (data?.type !== "download" || !port) return;
  pending.set(data.id, { port, name: data.name, size: data.size });
  port.postMessage({ type: "registered" } satisfies WorkerMessage);
});

function streamFrom(port: MessagePort): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      port.onmessage = (event) => {
        const message = event.data as PageMessage;
        if (message.type === "chunk") controller.enqueue(new Uint8Array(message.bytes));
        else if (message.type === "end") controller.close();
        else controller.error(new Error("the download was aborted"));
      };
    },
    // Called when the browser can take more: this is what keeps a fast
    // connection from outrunning a slow disk.
    pull() {
      port.postMessage({ type: "pull" } satisfies WorkerMessage);
    },
    cancel() {
      port.postMessage({ type: "cancel" } satisfies WorkerMessage);
    },
  });
}

/** A UTF-16 surrogate without its pair, which `encodeURIComponent` refuses to encode. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * The attachment header for a name another participant chose. It must never
 * throw: if it did, the request would fall through to the network and the page
 * would wait for a download that never starts.
 */
function attachment(name: string): string {
  return `attachment; filename*=UTF-8''${encodeURIComponent(name.replace(LONE_SURROGATE, "�"))}`;
}

/** The page a player sits in. Only the app may frame it, and it loads nothing but the file. */
function playerPage(token: string): Response {
  const media = `${__DOWNLOAD_PATH__}media/${token}`;
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><title>onesend</title></head>` +
      `<body><video src="${media}" preload="auto" playsinline></video></body></html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy":
          "default-src 'none'; media-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      },
    },
  );
}

/** How long the pages have to say which of them shows the file. */
const CLAIM_MS = 3000;

/**
 * Asks the app's pages for bytes of a file. Nothing is remembered between two
 * requests: the browser may stop this worker whenever it is idle, and a video
 * may be paused for long.
 */
async function askPages(request: MediaRequest, signal: AbortSignal): Promise<MediaAnswer> {
  const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return new Promise<MediaAnswer>((resolve) => {
    const nobody = setTimeout(() => resolve({ type: "failed" }), CLAIM_MS);
    for (const page of pages) {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = (event) => {
        const answer = event.data as MediaAnswer;
        clearTimeout(nobody);
        if (answer.type === "mine") return;
        port1.close();
        resolve(answer);
      };
      signal.addEventListener("abort", () =>
        port1.postMessage({ type: "cancel" } satisfies MediaCancel),
      );
      page.postMessage(request, [port2]);
    }
  });
}

async function mediaPart(token: string, request: Request): Promise<Response> {
  const range = parseRange(request.headers.get("range"));
  if (!range) return new Response(null, { status: 416 });
  const answer = await askPages({ type: "media", token, ...range }, request.signal);
  if (answer.type === "outside") {
    return new Response(null, {
      status: 416,
      headers: { "content-range": `bytes */${answer.size}` },
    });
  }
  if (answer.type !== "part") return new Response(null, { status: 404 });
  const { start, bytes, size, mime } = answer;
  return new Response(bytes, {
    status: 206,
    headers: {
      "content-type": mime,
      "content-length": String(bytes.byteLength),
      "content-range": `bytes ${start}-${start + bytes.byteLength - 1}/${size}`,
      "accept-ranges": "bytes",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

const PLAYER_PATH = /^(play|media)\/([0-9a-f-]{36})$/;

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(__DOWNLOAD_PATH__)) return;

  const id = url.pathname.slice(__DOWNLOAD_PATH__.length);
  const player = PLAYER_PATH.exec(id);
  if (player) {
    const [, part, token = ""] = player;
    if (part === "play") event.respondWith(playerPage(token));
    else event.respondWith(mediaPart(token, event.request));
    return;
  }
  const download = pending.get(id);
  if (!download) {
    event.respondWith(new Response("This download is no longer available.", { status: 404 }));
    return;
  }
  pending.delete(id);
  event.respondWith(
    new Response(streamFrom(download.port), {
      headers: {
        "content-type": "application/octet-stream",
        "content-length": String(download.size),
        "content-disposition": attachment(download.name),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    }),
  );
});
