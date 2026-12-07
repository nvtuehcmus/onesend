import type { ChatNews } from "../shared/provider/chat";
import { createChat } from "../shared/provider/chat";
import type { PaymentKind, PaymentNotice } from "../shared/provider/payment";
import { createPayment, NoticeRefused } from "../shared/provider/payment";
import type { OrderRequest, OrderResponse, OrderStatus } from "@onesend/shared/contract";
import { ApiErrorCode, formatPassKey, plusPrice } from "@onesend/shared/contract";
import { waitUntil } from "cloudflare:workers";

import { fail } from "../shared/error";
import { errorMessage, log } from "../shared/log";
import { ConfigRepository } from "../repository/config.repository";
import { newOrderReference, newPassKey, passKeyHash } from "./util/pass-keys";

import { PassRepository } from "../repository/pass.repository";
import type { OrderRow } from "../repository/orders.repository";
import { OrderRepository } from "../repository/orders.repository";
import { database } from "../shared/database";
import { isLocalHost } from "./util/host";
import type { ArrivedPayment } from "./orders.policy";
import {
  choiceLabel,
  donationChat,
  isDonation,
  isOffered,
  paymentProblem,
  referencesIn,
  space,
  vnd,
} from "./orders.policy";

/** References drawn before giving up. With 32^8 references a collision is rare; several in a row never happen by chance. */
const REFERENCE_ATTEMPTS = 5;

/**
 * Selling the paid plan. An order buys a new key for the days and the space
 * its buyer chose, at the price the server computes for that choice. The order
 * is settled when a payment of exactly that amount arrives; the key then works
 * for its days, with its space. A real provider reports the payment in a
 * notice (`receiveNotice`); the simulated one settles on request, and only on
 * a local address. What is paid for in the chat is told to the conversation
 * there.
 */
export class OrderService {
  private readonly orders: OrderRepository;
  private readonly passes: PassRepository;
  private readonly config: ConfigRepository;

  constructor(private readonly env: Env) {
    this.orders = new OrderRepository(database(env));
    this.passes = new PassRepository(database(env));
    this.config = new ConfigRepository(database(env));
  }

  async create(request: OrderRequest): Promise<OrderResponse> {
    const payment = createPayment(this.env);
    if (!payment) fail(ApiErrorCode.unavailable);
    const settings = await this.config.settings();
    const plan = await this.config.plan(settings.paidPlan);
    if (!plan?.pass) fail(ApiErrorCode.unavailable);
    if (!isOffered(request, settings)) fail(ApiErrorCode.badRequest);
    // The amount is the server's own: whatever price a page showed, this is what the order costs.
    const amountVnd = plusPrice(settings.plusPrice, request.days, request.storageBytes);
    const now = Date.now();

    // The key exists from now on, unpaid, with the space that was chosen: it
    // can be shown to the buyer, and it starts working when the order is paid.
    const fresh = newPassKey();
    const passId = crypto.randomUUID();
    await this.passes.insertUnpaid({
      id: passId,
      keyHash: await passKeyHash(fresh),
      planId: plan.id,
      maxDevices: plan.pass.devices,
      storageBytes: request.storageBytes,
      createdAt: now,
    });
    const key = formatPassKey(fresh);

    for (let attempt = 0; attempt < REFERENCE_ATTEMPTS; attempt++) {
      const order = {
        id: crypto.randomUUID(),
        reference: newOrderReference(),
        offerId: choiceLabel(plan.id, request),
        passId,
        kind: "new" as const,
        days: request.days,
        storageBytes: request.storageBytes,
        amountVnd,
        provider: payment.kind,
        chatRef: request.chatRef ?? null,
        createdAt: now,
      };
      if (!(await this.orders.insert(order))) continue;
      log.info("order.created", {
        order: order.id,
        reference: order.reference,
        choice: order.offerId,
        amount: amountVnd,
        provider: payment.kind,
      });
      return {
        orderId: order.id,
        reference: order.reference,
        amountVnd,
        days: order.days,
        storageBytes: order.storageBytes,
        key,
        payment: payment.instructions(order),
      };
    }
    fail(ApiErrorCode.unavailable);
  }

  /**
   * Settles the order a payment names by its reference, once the payment is
   * known to have arrived. The money must be exactly the order's amount,
   * through the provider the order was placed with; anything else settles
   * nothing. Settling an order again adds nothing.
   */
  async settle(reference: string, paid: ArrivedPayment): Promise<void> {
    const order = await this.orders.findByReference(reference);
    if (!order) {
      log.warn("order.payment_unknown", { reference, provider: paid.provider });
      fail(ApiErrorCode.notFound);
    }
    const problem = paymentProblem(order, paid);
    if (problem) {
      log.warn("order.payment_mismatch", {
        order: order.id,
        reference,
        problem,
        expected: order.amount_vnd,
        paid: paid.amountVnd,
        provider: paid.provider,
      });
      fail(ApiErrorCode.badRequest);
    }
    await this.pay(order);
    log.info("order.paid", { order: order.id, reference, provider: paid.provider });
  }

  /** Starts the key of an order whose money is there, and says so in the chat if it was bought there. */
  private async pay(order: OrderRow): Promise<void> {
    await this.orders.settle({ id: order.id, passId: order.pass_id, days: order.days }, Date.now());
    if (!order.chat_ref) return;
    this.tellChat({
      id: `paid-${order.id}`,
      ref: order.chat_ref,
      event: "payment.succeeded",
      data: {
        order: order.reference,
        amount: vnd(order.amount_vnd),
        days: order.days,
        space: space(order.storage_bytes),
      },
    });
  }

  /** Tells the chat, after this request is answered: whether it can be reached changes nothing about the payment. */
  private tellChat(news: ChatNews): void {
    const chat = createChat(this.env);
    if (!chat) return;
    const facts = { id: news.id, news: news.event };
    waitUntil(
      chat.tell(news).then(
        () => log.info("chat.told", facts),
        (error: unknown) => log.warn("chat.not_told", { ...facts, error: errorMessage(error) }),
      ),
    );
  }

  /** Where an order stands: what the buyer's page asks while it waits for the payment. */
  async status(orderId: string): Promise<OrderStatus> {
    const order = await this.orders.find(orderId);
    if (!order) fail(ApiErrorCode.notFound);
    return { state: order.state };
  }

  /**
   * Reads a payment provider's notice of money that arrived, and settles the
   * order whose reference the payment's text holds, when the money is exactly
   * that order's amount. A payment that settles nothing (no order named, a
   * different amount, an order already paid) is logged for the owner, who
   * pays it back by hand, and acknowledged all the same: the provider sending
   * it again would change nothing. A payment that names no order but carries
   * the instance's donation content is a donation, and logged as one. A
   * request that is not a genuine notice is refused.
   */
  async receiveNotice(kind: PaymentKind, request: Request): Promise<void> {
    const payment = createPayment(this.env);
    if (payment?.kind !== kind || !payment.readNotice) fail(ApiErrorCode.notFound);
    let notice: PaymentNotice | null;
    try {
      notice = await payment.readNotice(request, Date.now());
    } catch (error) {
      if (error instanceof NoticeRefused) {
        log.warn("payment.notice_refused", { provider: kind, reason: error.reason });
        fail(ApiErrorCode.badRequest);
      }
      throw error;
    }
    if (!notice) return;

    const paid: ArrivedPayment = { amountVnd: notice.amountVnd, provider: kind };
    const references = referencesIn(notice.text);
    for (const reference of references) {
      const order = await this.orders.findByReference(reference);
      if (!order) continue;
      const facts = {
        order: order.id,
        reference,
        provider: kind,
        transaction: notice.transactionId,
        expected: order.amount_vnd,
        paid: notice.amountVnd,
      };
      if (order.state === "paid") {
        log.warn("order.paid_again", facts);
        return;
      }
      const problem = paymentProblem(order, paid);
      if (problem) {
        log.warn("order.payment_mismatch", { ...facts, problem });
        if (order.chat_ref) {
          this.tellChat({
            id: `mismatch-${notice.transactionId}`,
            ref: order.chat_ref,
            event: "payment.mismatch",
            data: { order: reference, amount: vnd(order.amount_vnd), paid: vnd(notice.amountVnd) },
          });
        }
        return;
      }
      await this.pay(order);
      log.info("order.paid", facts);
      return;
    }
    const { donationMemo } = await this.config.settings();
    if (isDonation(notice.text, donationMemo)) {
      log.info("payment.donation", {
        provider: kind,
        transaction: notice.transactionId,
        paid: notice.amountVnd,
      });
      const ref = donationChat(notice.text, donationMemo);
      if (ref) {
        this.tellChat({
          id: `gift-${notice.transactionId}`,
          ref,
          event: "donation.received",
          data: { amount: vnd(notice.amountVnd) },
        });
      }
      return;
    }
    log.warn("payment.unmatched", {
      provider: kind,
      transaction: notice.transactionId,
      paid: notice.amountVnd,
      references: references.length,
    });
  }

  /**
   * Development only: settles an order as if its payment had arrived, for
   * exactly its amount. On any instance that is not configured with the
   * simulated payment, or on an address that could be public, this route does
   * not exist.
   */
  async simulatePayment(orderId: string, hostname: string): Promise<void> {
    if (createPayment(this.env)?.kind !== "simulated" || !isLocalHost(hostname)) {
      fail(ApiErrorCode.notFound);
    }
    const order = await this.orders.find(orderId);
    if (!order) fail(ApiErrorCode.notFound);
    await this.settle(order.reference, { amountVnd: order.amount_vnd, provider: "simulated" });
  }
}
