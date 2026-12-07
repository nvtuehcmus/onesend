/**
 * Every path of the API, built in one place so the server's router and the
 * client's requests cannot drift apart.
 */
export const routes = {
  config: () => "/api/config",
  clearance: () => "/api/clearance",
  reports: () => "/api/reports",

  sessions: () => "/api/sessions",
  /**
   * `GET` the session as this device sees it. For its owner also `PATCH`, what
   * may be changed while it runs (`UpdateSessionRequest`), and `DELETE`.
   */
  session: (code: string) => `/api/sessions/${code}`,
  access: (code: string) => `/api/sessions/${code}/access`,
  join: (code: string) => `/api/sessions/${code}/join`,
  lock: (code: string) => `/api/sessions/${code}/lock`,
  unlock: (code: string) => `/api/sessions/${code}/unlock`,
  /** The session's key slot, for its owner: `GET` it, or `PUT` another in its place. */
  slot: (code: string) => `/api/sessions/${code}/slot`,
  events: (code: string) => `/api/sessions/${code}/events`,

  files: (code: string) => `/api/sessions/${code}/files`,
  /** `POST` several files to delete at once (`DeleteFilesRequest`). */
  deleteFiles: (code: string) => `/api/sessions/${code}/files/delete`,
  file: (code: string, fileId: string) => `/api/sessions/${code}/files/${fileId}`,
  grant: (code: string, fileId: string) => `/api/sessions/${code}/files/${fileId}/grant`,
  upload: (code: string, fileId: string) => `/api/sessions/${code}/files/${fileId}/upload`,
  download: (code: string, fileId: string) => `/api/sessions/${code}/files/${fileId}/download`,
  /**
   * Whether a connection in the local-network view (by its peer id) belongs to
   * the device that uploaded the file: only such a device's copy is the file.
   */
  source: (code: string, fileId: string, peerId: string) =>
    `/api/sessions/${code}/files/${fileId}/sources/${peerId}`,
  chunk: (code: string, fileId: string, index: number | string) =>
    `/api/sessions/${code}/files/${fileId}/chunks/${index}`,
  /** A file's sealed thumbnail: `PUT` it with the file's upload grant, or `GET` it. */
  thumb: (code: string, fileId: string) => `/api/sessions/${code}/files/${fileId}/thumb`,

  /** The shared note: `GET` the stored entries, `POST` one sealed edit. */
  note: (code: string) => `/api/sessions/${code}/note`,
  /** `POST` a sealed snapshot that replaces the entries up to the one in `NOTE_COVERS_HEADER`. */
  noteSnapshot: (code: string) => `/api/sessions/${code}/note/snapshot`,

  orders: () => "/api/orders",
  /** `GET` where an order stands (`OrderStatus`). The order's id is what reads it. */
  order: (orderId: string) => `/api/orders/${orderId}`,
  /** Development only: confirms an order as if it had been paid. */
  simulatedPayment: (orderId: string) => `/api/orders/${orderId}/simulated-payment`,
  /** SePay's notice of money that arrived in the account orders are paid to. Not for browsers. */
  sepayNotice: () => "/api/payments/sepay",

  pass: () => "/api/pass",
  passActivate: () => "/api/pass/activate",
  passLookup: () => "/api/pass/lookup",
  passDeviceRevoke: (deviceId: string) => `/api/pass/devices/${deviceId}/revoke`,

  /** The logo of the sponsor shown now. Served by this origin, so showing it tells the sponsor nothing. */
  sponsorLogo: (sponsorId: string) => `/api/sponsors/${sponsorId}/logo`,

  /**
   * The visit counter's stream (a WebSocket, `LiveStats` messages). Every page
   * holds one: open pages are "online", and a page load counts toward the
   * day's totals (`STATS_VIEW_PARAM`, `STATS_NEW_PARAM`).
   */
  statsLive: () => "/api/stats/live",

  /**
   * P2P mode's stream (a WebSocket). It tells a device which others are in P2P
   * mode on its network (`LanEvent`), and passes on the messages by which two
   * of them set up a direct connection (`SignalEvent`, `StreamMessage`).
   */
  p2pLive: () => "/api/p2p/live",
} as const;

/**
 * The same paths as router patterns (`:code`, `:fileId`, `:index`), derived
 * from the builders above.
 */
export const routePatterns = {
  session: routes.session(":code"),
  access: routes.access(":code"),
  join: routes.join(":code"),
  lock: routes.lock(":code"),
  unlock: routes.unlock(":code"),
  slot: routes.slot(":code"),
  events: routes.events(":code"),
  files: routes.files(":code"),
  deleteFiles: routes.deleteFiles(":code"),
  file: routes.file(":code", ":fileId"),
  grant: routes.grant(":code", ":fileId"),
  upload: routes.upload(":code", ":fileId"),
  download: routes.download(":code", ":fileId"),
  source: routes.source(":code", ":fileId", ":peerId"),
  chunk: routes.chunk(":code", ":fileId", ":index"),
  thumb: routes.thumb(":code", ":fileId"),
  note: routes.note(":code"),
  noteSnapshot: routes.noteSnapshot(":code"),
  order: routes.order(":orderId"),
  simulatedPayment: routes.simulatedPayment(":orderId"),
  passDeviceRevoke: routes.passDeviceRevoke(":deviceId"),
  sponsorLogo: routes.sponsorLogo(":sponsorId"),
  statsLive: routes.statsLive(),
  p2pLive: routes.p2pLive(),
} as const;

/** Header carrying an upload grant on `PUT …/chunks/:index` and `PUT …/thumb`. */
export const GRANT_HEADER = "x-onesend-grant";

/** Header carrying a plan key's device token when a session is created with the key. */
export const PASS_HEADER = "x-onesend-pass";

/** Header of a note snapshot: the last entry it includes, as a decimal number. */
export const NOTE_COVERS_HEADER = "x-onesend-note-covers";
