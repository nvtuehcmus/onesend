import { Hono } from "hono";

import type { AppEnv } from "../../config/env";
import { OrderRequest, routePatterns, routes } from "../../shared/contract";
import { requireClearance } from "../../shared/middleware/clearance";
import { identifyClient } from "../../shared/middleware/client";
import { rateLimit } from "../../shared/middleware/rate-limit";
import { responseNoticeTaken, responseSuccess } from "../../shared/response";
import { readJson, readText } from "../../shared/util/request";
import { OrderService } from "./orders.service";

export const orderRoutes = new Hono<AppEnv>();

orderRoutes.post(
  routes.orders(),
  identifyClient,
  rateLimit("create"),
  requireClearance,
  async (c) => {
    const body = await readJson(c, OrderRequest);
    return responseSuccess(c, await new OrderService(c.env).create(body), { isCreated: true });
  },
);

orderRoutes.get(routePatterns.order, identifyClient, rateLimit("read"), async (c) => {
  const orderId = c.req.param("orderId") ?? "";
  return responseSuccess(c, await new OrderService(c.env).status(orderId));
});

orderRoutes.post(routePatterns.simulatedPayment, async (c) => {
  const orderId = c.req.param("orderId") ?? "";
  await new OrderService(c.env).simulatePayment(orderId, new URL(c.req.url).hostname);
  return responseSuccess(c);
});

orderRoutes.post(routes.sepayNotice(), async (c) => {
  const notice = { headers: c.req.raw.headers, body: await readText(c) };
  await new OrderService(c.env).receiveNotice("sepay", notice);
  return responseNoticeTaken(c);
});
