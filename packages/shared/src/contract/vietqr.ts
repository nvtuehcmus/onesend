/**
 * VietQR: the QR code that banking and wallet apps in Vietnam read to fill in
 * a transfer (NAPAS 247), in the EMVCo merchant-presented format. Scanning it
 * fills in the bank, the account, the amount and the transfer's content; the
 * payer only confirms. Built here, in the buyer's own page, so no QR service
 * learns what is being paid for.
 */

/** NAPAS's identifier in the merchant account field. */
const NAPAS_GUID = "A000000727";

/** The service code of a transfer to an account number. */
const TO_ACCOUNT = "QRIBFTTA";

/** Vietnamese dong in ISO 4217. */
const VND = "704";

/** A code made for one payment: it carries an amount. */
const ONE_PAYMENT = "12";

/** A code to pay with again and again: it carries no amount, which the payer types in. */
const ANY_AMOUNT = "11";

export interface VietQrTransfer {
  /** The receiving bank's six-digit BIN (its NAPAS acquirer id), such as 970422 for MB. */
  bankBin: string;
  accountNumber: string;
  /** Left out, the code carries no amount and the payer types one in, as for a donation. */
  amountVnd?: number;
  /** The transfer's content: letters, digits and spaces, as banks keep only these. */
  memo: string;
}

/** One field: its two-digit id, its length in two digits, its value. */
function field(id: string, value: string): string {
  if (value.length > 99) throw new Error(`VietQR field ${id} is longer than 99 characters`);
  return `${id}${String(value.length).padStart(2, "0")}${value}`;
}

/** CRC-16/CCITT-FALSE (polynomial 0x1021, starting at 0xFFFF) of ASCII text, as four capital hex digits. */
export function crc16Ccitt(text: string): string {
  let crc = 0xffff;
  for (let index = 0; index < text.length; index++) {
    crc ^= text.charCodeAt(index) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) crc = ((crc << 1) ^ 0x1021) & 0xffff;
      else crc = (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** The text of a VietQR code for one transfer. Throws when a part cannot be carried as given. */
export function vietQrPayload(transfer: VietQrTransfer): string {
  if (!/^\d{6}$/.test(transfer.bankBin)) throw new Error("the bank BIN must be six digits");
  if (!/^[0-9A-Za-z]{1,19}$/.test(transfer.accountNumber)) {
    throw new Error("the account number must be 1 to 19 letters or digits");
  }
  let initiation = ANY_AMOUNT;
  let amount = "";
  if (transfer.amountVnd !== undefined) {
    if (!Number.isSafeInteger(transfer.amountVnd) || transfer.amountVnd <= 0) {
      throw new Error("the amount must be a positive whole number of dong");
    }
    initiation = ONE_PAYMENT;
    amount = field("54", String(transfer.amountVnd));
  }
  if (!/^[0-9A-Za-z ]{1,25}$/.test(transfer.memo)) {
    throw new Error("the memo must be 1 to 25 letters, digits or spaces");
  }
  const beneficiary = field("00", transfer.bankBin) + field("01", transfer.accountNumber);
  const account = field("00", NAPAS_GUID) + field("01", beneficiary) + field("02", TO_ACCOUNT);
  const body =
    field("00", "01") +
    field("01", initiation) +
    field("38", account) +
    field("53", VND) +
    amount +
    field("58", "VN") +
    field("62", field("08", transfer.memo)) +
    "6304";
  return body + crc16Ccitt(body);
}
