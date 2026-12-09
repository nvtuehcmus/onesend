import { env, exports } from "cloudflare:workers";

import type {
  CreateSessionResponse,
  DeclareFileRequest,
  GrantResponse,
  JoinResponse,
  SessionEvent,
  SessionView,
  StreamMessage,
} from "../src/shared/contract";
import {
  EVENTS_SUBPROTOCOL,
  GRANT_HEADER,
  PASS_HEADER,
  routes,
  slotToWire,
} from "../src/shared/contract";
import type { Argon2id, Bytes } from "../src/shared/protocol";
import {
  CHUNK_OVERHEAD_BYTES,
  chunkCount,
  createLinkSlot,
  createOpenSlot,
  createPasswordSlot,
  deriveLinkAccess,
  derivePasswordAccess,
  generateSessionKeyBytes,
  randomBytes,
  sha256,
  toBase64Url,
  toHex,
  concat,
} from "../src/shared/protocol";

const ORIGIN = "https://onesend.test";

export interface CallOptions {
  ticket?: string;
  json?: unknown;
  body?: Uint8Array;
  stream?: ReadableStream<Uint8Array>;
  headers?: Record<string, string>;
}

export function call(method: string, path: string, options: CallOptions = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  if (options.ticket) headers.set("authorization", `Bearer ${options.ticket}`);
  let body: BodyInit | undefined;
  if (options.json !== undefined) {
    body = JSON.stringify(options.json);
    headers.set("content-type", "application/json");
  } else if (options.body) {
    body = options.body;
    headers.set("content-length", String(options.body.length));
  } else if (options.stream) {
    body = options.stream;
  }
  return exports.default.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body }));
}

export async function dataOf<T = unknown>(response: Response): Promise<T> {
  const body = await response.json<{ success: boolean; data?: T; error?: unknown }>();
  if (!body.success) {
    throw new Error(`expected a success, got ${response.status} ${JSON.stringify(body.error)}`);
  }
  return body.data as T;
}

export async function errorCode(response: Response): Promise<string> {
  const body = await response.json<{ success: boolean; error?: { code: string } }>();
  if (body.success || !body.error) throw new Error(`expected a refusal, got ${response.status}`);
  return body.error.code;
}

export interface Stream {
  send: (message: StreamMessage | string) => void;
  next: <T extends SessionEvent>(
    test: (event: SessionEvent) => event is T,
    ms?: number,
  ) => Promise<T>;
  quiet: (test: (event: SessionEvent) => boolean, ms?: number) => Promise<boolean>;
  closedBy: (ms?: number) => Promise<number | null>;
  close: () => void;
}

export async function openStream(code: string, ticket: string): Promise<Stream> {
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}${routes.events(code)}`, {
      headers: {
        upgrade: "websocket",
        "sec-websocket-protocol": `${EVENTS_SUBPROTOCOL}, ${ticket}`,
      },
    }),
  );
  return streamOf(response);
}

export function streamOf(response: Response): Stream {
  if (response.status !== 101) throw new Error(`the stream did not open: ${response.status}`);
  const socket = response.webSocket!;
  socket.accept();
  const queue: SessionEvent[] = [];
  let wake: (() => void) | null = null;
  socket.addEventListener("message", (message) => {
    if (typeof message.data !== "string" || message.data === "pong") return;
    queue.push(JSON.parse(message.data) as SessionEvent);
    wake?.();
  });
  let closeCode: number | null = null;
  socket.addEventListener("close", (event) => {
    closeCode = event.code;
    wake?.();
  });

  const waitFor = async (test: (event: SessionEvent) => boolean, ms: number) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const index = queue.findIndex(test);
      if (index >= 0) return queue.splice(0, index + 1).at(-1)!;
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await new Promise<void>((resolve) => {
        wake = resolve;
        setTimeout(resolve, left);
      });
      wake = null;
    }
  };

  return {
    send: (message) => {
      let text = message;
      if (typeof text !== "string") text = JSON.stringify(text);
      socket.send(text);
    },
    next: async <T extends SessionEvent>(test: (event: SessionEvent) => event is T, ms = 2000) => {
      const found = await waitFor(test, ms);
      if (!found) throw new Error("no matching event arrived");
      return found as T;
    },
    quiet: async (test, ms = 300) => (await waitFor(test, ms)) === null,
    closedBy: async (ms = 1000) => {
      const deadline = Date.now() + ms;
      while (closeCode === null && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return closeCode;
    },
    close: () => socket.close(1000, "done"),
  };
}

export const fakeArgon2id: Argon2id = async (input) => {
  const half = await sha256(concat(input.password, input.salt));
  return concat(half, await sha256(half));
};

let nextAddress = 1;

export interface TestSession {
  code: string;
  owner: string;
  created: CreateSessionResponse;
  accessToken: string | null;
  sessionKeyBytes: Bytes;
}

export async function createSession(
  options: {
    password?: string;
    open?: boolean;
    burnAfterDownloads?: number | null;
    membersEdit?: boolean;
    ip?: string;
    passToken?: string;
  } = {},
): Promise<TestSession> {
  const sessionKeyBytes = generateSessionKeyBytes();
  let accessToken: Bytes | null;
  let slot;
  if (options.password !== undefined) {
    slot = await createPasswordSlot(options.password, sessionKeyBytes, fakeArgon2id);
    accessToken = (await derivePasswordAccess(options.password, slot.kdf, fakeArgon2id))
      .accessToken;
  } else if (options.open) {
    slot = await createOpenSlot(sessionKeyBytes);
    accessToken = null;
  } else {
    const link = await createLinkSlot(sessionKeyBytes);
    slot = link.slot;
    accessToken = (await deriveLinkAccess(link.linkSecret)).accessToken;
  }
  let passHeader: Record<string, string> = {};
  if (options.passToken) passHeader = { [PASS_HEADER]: options.passToken };
  const response = await call("POST", routes.sessions(), {
    headers: {
      "cf-connecting-ip": options.ip ?? `198.51.100.${nextAddress++ % 250}`,
      ...passHeader,
    },
    json: {
      slot: slotToWire(slot),
      burnAfterDownloads: options.burnAfterDownloads ?? null,
      membersEdit: options.membersEdit ?? true,
    },
  });
  if (response.status !== 201) {
    throw new Error(`session was not created: ${response.status} ${await response.text()}`);
  }
  const created = await dataOf<CreateSessionResponse>(response);
  let encodedToken: string | null = null;
  if (accessToken !== null) encodedToken = toBase64Url(accessToken);
  return {
    code: created.code,
    owner: created.ticket,
    created,
    accessToken: encodedToken,
    sessionKeyBytes,
  };
}

export async function join(session: TestSession): Promise<string> {
  let body = {};
  if (session.accessToken !== null) body = { accessToken: session.accessToken };
  const response = await call("POST", routes.join(session.code), {
    json: body,
  });
  if (response.status !== 200) throw new Error(`join failed: ${response.status}`);
  return (await dataOf<JoinResponse>(response)).ticket;
}

export async function view(code: string, ticket: string): Promise<SessionView> {
  const response = await call("GET", routes.session(code), { ticket });
  if (response.status !== 200) throw new Error(`view failed: ${response.status}`);
  return dataOf<SessionView>(response);
}

export const CHUNK_SIZE = 64 * 1024;

export interface TestFile {
  fileId: string;
  declaration: DeclareFileRequest;
  grant: string;
  chunks: Uint8Array[];
}

export async function declareFile(code: string, ticket: string, size: number): Promise<TestFile> {
  const fileId = toHex(randomBytes(16));
  const chunks = chunkCount(size, CHUNK_SIZE);
  const declaration: DeclareFileRequest = {
    fileId,
    chunkSize: CHUNK_SIZE,
    chunks,
    size,
    meta: toBase64Url(randomBytes(285)),
  };
  const response = await call("POST", routes.files(code), { ticket, json: declaration });
  if (response.status !== 201) {
    throw new Error(`declare failed: ${response.status} ${await response.text()}`);
  }
  const { grant } = await dataOf<GrantResponse>(response);
  const sealed: Uint8Array[] = [];
  for (let index = 0; index < chunks; index++) {
    let plain = CHUNK_SIZE;
    if (index === chunks - 1) plain = size - (chunks - 1) * CHUNK_SIZE;
    sealed.push(pseudoRandom(plain + CHUNK_OVERHEAD_BYTES));
  }
  return { fileId, declaration, grant, chunks: sealed };
}

export function putChunk(
  code: string,
  file: Pick<TestFile, "fileId" | "grant">,
  index: number,
  body: Uint8Array,
  headers: Record<string, string> = {},
): Promise<Response> {
  return call("PUT", routes.chunk(code, file.fileId, index), {
    body,
    headers: { [GRANT_HEADER]: file.grant, ...headers },
  });
}

export async function uploadAll(code: string, file: TestFile): Promise<void> {
  for (const [index, chunk] of file.chunks.entries()) {
    const response = await putChunk(code, file, index, chunk);
    if (response.status !== 200) {
      throw new Error(`chunk ${index} was not stored: ${response.status} ${await response.text()}`);
    }
  }
}

export async function storedKeys(prefix: string): Promise<string[]> {
  const listing = await env.BLOBS.list({ prefix });
  return listing.objects.map((object) => object.key);
}

export async function sessionUid(code: string): Promise<string> {
  const row = await env.DB.prepare(
    "SELECT uid FROM sessions WHERE code = ? ORDER BY created_at DESC",
  )
    .bind(code)
    .first<{ uid: string }>();
  if (!row) throw new Error(`no directory row for ${code}`);
  return row.uid;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await env.DB.prepare("UPDATE settings SET value = ? WHERE key = ?")
    .bind(JSON.stringify(value), key)
    .run();
}

export async function setPlan(column: string, value: number): Promise<void> {
  await env.DB.prepare(`UPDATE plans SET ${column} = ? WHERE id = 'free'`).bind(value).run();
}

function pseudoRandom(length: number): Uint8Array {
  const out = new Uint8Array(length);
  const seed = randomBytes(Math.min(length, 4096));
  for (let offset = 0; offset < length; offset += seed.length) {
    out.set(seed.subarray(0, Math.min(seed.length, length - offset)), offset);
  }
  return out;
}
