import { waitUntil } from "cloudflare:workers";

import type { ChatNews } from "../../modules/chat";
import { createChat } from "../../modules/chat";
import { database } from "../../modules/database";
import type { NoticeRequest, PaymentKind, PaymentNotice } from "../../modules/payment";
import { createPayment, NoticeRefused } from "../../modules/payment";
import type { OrderRequest, OrderResponse, OrderStatus } from "../../shared/contract";
import {
  ApiErrorCode,
  formatPassKey,
  GIB,
  PASS_KEY_ALPHABET,
  plusPrice,
} from "../../shared/contract";
import { fail } from "../../shared/error";
import { errorMessage, log } from "../../shared/log";
import { ConfigRepository } from "../../shared/repository/config.repository";
import { newOrderReference, newPassKey, passKeyHash } from "../../shared/util/pass-keys";
import { PassRepository } from "../pass/pass.repository";
import type { OrderRow } from "./orders.repository";
import { OrderRepository } from "./orders.repository";
import { isLocalHost } from "./util/host";

const REFERENCE_ATTEMPTS = 5;

interface PlusChoice {
  days: number;
  storageBytes: number;
}

interface PlusRange {
  plusDays: { min: number; max: number };
  plusStorageGib: readonly number[];
}

function isOffered(choice: PlusChoice, range: PlusRange): boolean {
  const { min, max } = range.plusDays;
  if (!Number.isInteger(choice.days) || choice.days < min || choice.days > max) return false;
  return range.plusStorageGib.some((gib) => gib * GIB === choice.storageBytes);
}

function choiceLabel(planId: string, choice: PlusChoice): string {
  return `${planId}-${choice.days}d-${Math.round(choice.storageBytes / GIB)}gib`;
}

interface PayableOrderRow {
  amount_vnd: number;
  provider: string;
}

interface ArrivedPayment {
  amountVnd: number;
  provider: string;
}

function paymentProblem(
  order: PayableOrderRow,
  paid: ArrivedPayment,
): "amount" | "provider" | null {
  if (paid.provider !== order.provider) return "provider";
  if (paid.amountVnd !== order.amount_vnd) return "amount";
  return null;
}

export function vnd(amount: number): string {
  return `${amount.toLocaleString("vi-VN")}đ`;
}

export function space(bytes: number): string {
  const gib = bytes / GIB;
  if (gib < 1024) return `${gib} GB`;
  return `${(gib / 1024).toLocaleString("vi-VN")} TB`;
}

const REFERENCE = new RegExp(`OS[${PASS_KEY_ALPHABET}]{8}`, "g");

export function referencesIn(text: string): string[] {
  return [...new Set(text.toUpperCase().match(REFERENCE) ?? [])];
}

function squeezed(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/[đĐ]/g, "D")
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");
}

export function isDonation(text: string, memo: string): boolean {
  const mark = squeezed(memo);
  if (mark === "") return false;
  return squeezed(text).includes(mark);
}

export function donationChat(text: string, memo: string): string | null {
  const marked = new RegExp(`${squeezed(memo)}(SX[${PASS_KEY_ALPHABET}]{8})`);
  return marked.exec(squeezed(text))?.[1] ?? null;
}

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
    const amountVnd = plusPrice(settings.plusPrice, request.days, request.storageBytes);
    const now = Date.now();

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

  async status(orderId: string): Promise<OrderStatus> {
    const order = await this.orders.find(orderId);
    if (!order) fail(ApiErrorCode.notFound);
    return { state: order.state };
  }

  async receiveNotice(kind: PaymentKind, request: NoticeRequest): Promise<void> {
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

  async simulatePayment(orderId: string, hostname: string): Promise<void> {
    if (createPayment(this.env)?.kind !== "simulated" || !isLocalHost(hostname)) {
      fail(ApiErrorCode.notFound);
    }
    const order = await this.orders.find(orderId);
    if (!order) fail(ApiErrorCode.notFound);
    await this.settle(order.reference, { amountVnd: order.amount_vnd, provider: "simulated" });
  }
}
