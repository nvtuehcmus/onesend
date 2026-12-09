import { Hono } from "hono";

import type { AppEnv } from "../../config/env";
import {
  ActivatePassRequest,
  ApiErrorCode,
  PassKeyRequest,
  RevokeDeviceRequest,
  routePatterns,
  routes,
} from "../../shared/contract";
import { fail } from "../../shared/error";
import { identifyClient } from "../../shared/middleware/client";
import { rateLimit } from "../../shared/middleware/rate-limit";
import { responseSuccess } from "../../shared/response";
import { bearerToken } from "../../shared/util/params";
import { readJson } from "../../shared/util/request";
import { PassService } from "./pass.service";

const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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
