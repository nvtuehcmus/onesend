export const routes = {
  config: () => "/api/config",
  clearance: () => "/api/clearance",
  reports: () => "/api/reports",

  sessions: () => "/api/sessions",
  session: (code: string) => `/api/sessions/${code}`,
  access: (code: string) => `/api/sessions/${code}/access`,
  join: (code: string) => `/api/sessions/${code}/join`,
  lock: (code: string) => `/api/sessions/${code}/lock`,
  unlock: (code: string) => `/api/sessions/${code}/unlock`,
  slot: (code: string) => `/api/sessions/${code}/slot`,
  events: (code: string) => `/api/sessions/${code}/events`,

  files: (code: string) => `/api/sessions/${code}/files`,
  deleteFiles: (code: string) => `/api/sessions/${code}/files/delete`,
  file: (code: string, fileId: string) => `/api/sessions/${code}/files/${fileId}`,
  grant: (code: string, fileId: string) => `/api/sessions/${code}/files/${fileId}/grant`,
  upload: (code: string, fileId: string) => `/api/sessions/${code}/files/${fileId}/upload`,
  download: (code: string, fileId: string) => `/api/sessions/${code}/files/${fileId}/download`,
  source: (code: string, fileId: string, peerId: string) =>
    `/api/sessions/${code}/files/${fileId}/sources/${peerId}`,
  chunk: (code: string, fileId: string, index: number | string) =>
    `/api/sessions/${code}/files/${fileId}/chunks/${index}`,
  thumb: (code: string, fileId: string) => `/api/sessions/${code}/files/${fileId}/thumb`,

  note: (code: string) => `/api/sessions/${code}/note`,
  noteSnapshot: (code: string) => `/api/sessions/${code}/note/snapshot`,

  orders: () => "/api/orders",
  order: (orderId: string) => `/api/orders/${orderId}`,
  simulatedPayment: (orderId: string) => `/api/orders/${orderId}/simulated-payment`,
  sepayNotice: () => "/api/payments/sepay",

  pass: () => "/api/pass",
  passActivate: () => "/api/pass/activate",
  passLookup: () => "/api/pass/lookup",
  passDeviceRevoke: (deviceId: string) => `/api/pass/devices/${deviceId}/revoke`,

  sponsorLogo: (sponsorId: string) => `/api/sponsors/${sponsorId}/logo`,

  statsLive: () => "/api/stats/live",

  p2pLive: () => "/api/p2p/live",
} as const;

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

export const GRANT_HEADER = "x-onesend-grant";

export const PASS_HEADER = "x-onesend-pass";

export const NOTE_COVERS_HEADER = "x-onesend-note-covers";
