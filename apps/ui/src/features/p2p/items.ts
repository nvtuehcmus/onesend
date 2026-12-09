import type { LanSnapshot } from "../../modules/transfer";
import type { TransferItem } from "../session/transfers";

const SENDING = {
  offered: "queued",
  sending: "running",
  done: "done",
  cancelled: "cancelled",
  failed: "failed",
} as const;

const RECEIVING = {
  offered: "queued",
  receiving: "running",
  done: "done",
  cancelled: "cancelled",
  failed: "failed",
  gone: "cancelled",
} as const;

const PLAIN = { compressed: false, nearby: false, fileId: null, retryIn: null } as const;

export function transferItems(view: LanSnapshot, taken: ReadonlySet<string>): TransferItem[] {
  const items: TransferItem[] = [];
  for (const { id, name, size, deliveries } of view.outgoing) {
    const delivery = Object.values(deliveries)[0];
    items.push({
      ...PLAIN,
      key: id,
      direction: "upload",
      name,
      size,
      state: SENDING[delivery?.state ?? "offered"],
      doneBytes: delivery?.sentBytes ?? 0,
      rate: delivery?.rate ?? null,
      error: delivery?.error ?? null,
    });
  }
  for (const { id, name, size, state, receivedBytes, rate, error } of view.incoming) {
    if (!taken.has(id)) continue;
    items.push({
      ...PLAIN,
      key: id,
      direction: "download",
      name,
      size,
      state: RECEIVING[state],
      doneBytes: receivedBytes,
      rate,
      error,
    });
  }
  return items;
}
