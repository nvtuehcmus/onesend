import { OrderRequest, routePatterns, routes } from "@onesend/shared/contract";
import { Hono } from "hono";

import type { AppEnv } from "../env";
import { requireClearance } from "../middleware/clearance";
import { identifyClient } from "../middleware/client";
import { rateLimit } from "../middleware/rate-limit";
import { readJson } from "./util/request";
import { OrderService } from "../service/orders.service";
import { responseNoticeTaken, responseSuccess } from "../shared/response";

/** Routes for buying the paid plan. */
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

// The buyer's page asks this while it waits for a transfer to arrive.
orderRoutes.get(routePatterns.order, identifyClient, rateLimit("read"), async (c) => {
  const orderId = c.req.param("orderId") ?? "";
  return responseSuccess(c, await new OrderService(c.env).status(orderId));
});

orderRoutes.post(routePatterns.simulatedPayment, async (c) => {
  const orderId = c.req.param("orderId") ?? "";
  await new OrderService(c.env).simulatePayment(orderId, new URL(c.req.url).hostname);
  return responseSuccess(c);
});

// SePay's notice of a transfer.
orderRoutes.post(routes.sepayNotice(), async (c) => {
  await new OrderService(c.env).receiveNotice("sepay", c.req.raw);
  return responseNoticeTaken(c);
});
