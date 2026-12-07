import {
  ActivatePassRequest,
  ApiErrorCode,
  PassKeyRequest,
  RevokeDeviceRequest,
  routePatterns,
  routes,
} from "@onesend/shared/contract";
import { Hono } from "hono";

import type { AppEnv } from "../env";
import { identifyClient } from "../middleware/client";
import { rateLimit } from "../middleware/rate-limit";
import { fail } from "../shared/error";
import { readJson } from "./util/request";
import { bearerToken } from "../shared/util/params";
import { PassService } from "../service/pass.service";
import { responseSuccess } from "../shared/response";

const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Routes for the keys of the paid plan. A key never travels in a path or a query. */
export const passRoutes = new Hono<AppEnv>();

passRoutes.post(routes.passActivate(), identifyClient, rateLimit("access"), async (c) => {
  const body = await readJson(c, ActivatePassRequest);
  return responseSuccess(c, await new PassService(c.env).activate(body), { isCreated: true });
});

passRoutes.post(routes.passLookup(), identifyClient, rateLimit("access"), async (c) => {
  const body = await readJson(c, PassKeyRequest);
  return responseSuccess(c, await new PassService(c.env).lookup(body.key));
});

passRoutes.get(routes.pass(), identifyClient, rateLimit("access"), async (c) => {
  return responseSuccess(c, await new PassService(c.env).view(bearerToken(c)));
});

passRoutes.post(routePatterns.passDeviceRevoke, identifyClient, rateLimit("access"), async (c) => {
  const deviceId = c.req.param("deviceId") ?? "";
  if (!DEVICE_ID.test(deviceId)) fail(ApiErrorCode.notFound);
  const body = await readJson(c, RevokeDeviceRequest);
  await new PassService(c.env).revoke(deviceId, body.key, bearerToken(c));
  return responseSuccess(c);
});
