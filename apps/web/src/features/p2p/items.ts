import type { LanSnapshot } from "../../transfer";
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
  // The other device took it back before it began.
  gone: "cancelled",
} as const;

const PLAIN = { compressed: false, nearby: false, fileId: null, retryIn: null } as const;

/**
 * The files on their way to the other device and from it, as the list of
 * transfers shows them. Of its files, the ones this device has agreed to
 * receive (`taken`).
 */
export function transferItems(view: LanSnapshot, taken: ReadonlySet<string>): TransferItem[] {
  const items: TransferItem[] = [];
  for (const { id, name, size, deliveries } of view.outgoing) {
    // There is one other device. Until its link is open, nothing is on its way to it.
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
