import { Hono } from "hono";

import type { AppEnv } from "../config/env";
import { abuseRoutes } from "../features/abuse/abuse.controller";
import { clearanceRoutes } from "../features/clearance/clearance.controller";
import { noteRoutes } from "../features/note/note.controller";
import { orderRoutes } from "../features/orders/orders.controller";
import { p2pRoutes } from "../features/p2p/p2p.controller";
import { passRoutes } from "../features/pass/pass.controller";
import { sessionRoutes } from "../features/session/session.controller";
import { sponsorRoutes } from "../features/sponsor/sponsor.controller";
import { statsRoutes } from "../features/stats/stats.controller";
import { transferRoutes } from "../features/transfer/transfer.controller";
import { ApiErrorCode } from "../shared/contract";
import { apiError, fail } from "../shared/error";
import { appErrorHandler } from "../shared/error/handler";
import { requestId } from "../shared/middleware/request-id";
import { responseError } from "../shared/response";

export const app = new Hono<AppEnv>();

app.use("*", requestId);

app.use("/api/*", async (c, next) => {
  await next();
  if (c.res.status === 101) return;
  c.header("cache-control", "no-store");
  if (!c.res.headers.has("content-security-policy")) {
    c.header("content-security-policy", "default-src 'none'; frame-ancestors 'none'");
  }
  c.header("x-content-type-options", "nosniff");
  c.header("referrer-policy", "no-referrer");
  c.header("cross-origin-resource-policy", "same-origin");
  c.header("strict-transport-security", "max-age=63072000; includeSubDomains");
});

const OWN_REQUESTS: ReadonlySet<string> = new Set(["same-origin", "none"]);

app.use("/api/*", async (c, next) => {
  const unsafe = c.req.method !== "GET" && c.req.method !== "HEAD";
  const from = c.req.header("sec-fetch-site") ?? "none";
  if (unsafe && !OWN_REQUESTS.has(from)) fail(ApiErrorCode.badRequest);
  await next();
});

app.onError(appErrorHandler);

app.notFound((c) => responseError(c, apiError(ApiErrorCode.notFound)));

app.route("/", clearanceRoutes);
app.route("/", sessionRoutes);
app.route("/", transferRoutes);
app.route("/", noteRoutes);
app.route("/", abuseRoutes);
app.route("/", passRoutes);
app.route("/", orderRoutes);
app.route("/", sponsorRoutes);
app.route("/", statsRoutes);
app.route("/", p2pRoutes);
