import { ApiErrorCode } from "@onesend/shared/contract";
import { Hono } from "hono";

import type { AppEnv } from "./env";
import { requestId } from "./middleware/request-id";
import { apiError, fail } from "./shared/error";
import { appErrorHandler } from "./shared/error/handler";
import { responseError } from "./shared/response";
import { abuseRoutes } from "./controller/abuse.controller";
import { clearanceRoutes } from "./controller/clearance.controller";
import { noteRoutes } from "./controller/note.controller";
import { orderRoutes } from "./controller/orders.controller";
import { p2pRoutes } from "./controller/p2p.controller";
import { passRoutes } from "./controller/pass.controller";
import { sessionRoutes } from "./controller/session.controller";
import { sponsorRoutes } from "./controller/sponsor.controller";
import { statsRoutes } from "./controller/stats.controller";
import { transferRoutes } from "./controller/transfer.controller";

export const app = new Hono<AppEnv>();

// Every request is named first, so its answer and its log line carry the name.
app.use("*", requestId);

// Nothing the API returns may be cached or read by another origin: a cached
// chunk would outlive the deletion of its session.
app.use("/api/*", async (c, next) => {
  await next();
  if (c.res.status === 101) return; // A WebSocket upgrade is passed through untouched.
  c.header("cache-control", "no-store");
  c.header("x-content-type-options", "nosniff");
  c.header("referrer-policy", "no-referrer");
  c.header("cross-origin-resource-policy", "same-origin");
  // Browsers ignore this header on plain-HTTP local runs; on the deployed
  // domain it keeps every later visit on HTTPS, where the code cannot be swapped.
  c.header("strict-transport-security", "max-age=63072000; includeSubDomains");
});

// A request that a page of another site makes a visitor's browser send is
// refused before any route reads it: such a page could otherwise spend the
// visitor's limits or make wrong guesses at a session in their name. Browsers
// mark these requests; clients that are not browsers send no mark.
app.use("/api/*", async (c, next) => {
  const unsafe = c.req.method !== "GET" && c.req.method !== "HEAD";
  if (unsafe && c.req.header("sec-fetch-site") === "cross-site") {
    fail(ApiErrorCode.badRequest);
  }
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
