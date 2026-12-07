import { describe, expect, it } from "vitest";

import { crc16Ccitt, vietQrPayload } from "../vietqr";

/** Reads EMVCo fields (two-digit id, two-digit length, value) into a map. */
function fields(text: string): Map<string, string> {
  const out = new Map<string, string>();
  let at = 0;
  while (at < text.length) {
    const id = text.slice(at, at + 2);
    const length = Number(text.slice(at + 2, at + 4));
    out.set(id, text.slice(at + 4, at + 4 + length));
    at += 4 + length;
  }
  return out;
}

const TRANSFER = {
  bankBin: "970422",
  accountNumber: "0123456789",
  amountVnd: 72000,
  memo: "OS7KQ2M9XA",
};

describe("crc16Ccitt", () => {
  it("gives the standard check value of CRC-16/CCITT-FALSE", () => {
    expect(crc16Ccitt("123456789")).toBe("29B1");
  });

  it("pads to four capital hex digits", () => {
    expect(crc16Ccitt("")).toBe("FFFF");
  });
});

describe("vietQrPayload", () => {
  it("carries the bank, the account, the amount and the memo in NAPAS's fields", () => {
    const payload = vietQrPayload(TRANSFER);
    const root = fields(payload);
    expect(root.get("00")).toBe("01");
    // A code for one payment, with its amount.
    expect(root.get("01")).toBe("12");
    expect(root.get("53")).toBe("704");
    expect(root.get("54")).toBe("72000");
    expect(root.get("58")).toBe("VN");

    const account = fields(root.get("38") ?? "");
    expect(account.get("00")).toBe("A000000727");
    expect(account.get("02")).toBe("QRIBFTTA");
    const beneficiary = fields(account.get("01") ?? "");
    expect(beneficiary.get("00")).toBe("970422");
    expect(beneficiary.get("01")).toBe("0123456789");

    expect(fields(root.get("62") ?? "").get("08")).toBe("OS7KQ2M9XA");
  });

  it("ends with the checksum of everything before it", () => {
    const payload = vietQrPayload(TRANSFER);
    expect(payload.slice(-8, -4)).toBe("6304");
    expect(payload.slice(-4)).toBe(crc16Ccitt(payload.slice(0, -4)));
  });

  it("is the same text for the same transfer", () => {
    expect(vietQrPayload(TRANSFER)).toBe(
      "00020101021238540010A00000072701240006970422011001234567890208QRIBFTTA" +
        "5303704540572000" +
        "5802VN" +
        "62140810OS7KQ2M9XA" +
        "6304" +
        crc16Ccitt(
          "00020101021238540010A00000072701240006970422011001234567890208QRIBFTTA" +
            "5303704540572000" +
            "5802VN" +
            "62140810OS7KQ2M9XA" +
            "6304",
        ),
    );
  });

  it("leaves the amount to the payer when none is given, as for a donation", () => {
    const payload = vietQrPayload({
      bankBin: "970422",
      accountNumber: "0123456789",
      memo: "UNG HO ONESEND",
    });
    const root = fields(payload);
    // A code to pay with again and again, carrying no amount.
    expect(root.get("01")).toBe("11");
    expect(root.has("54")).toBe(false);
    expect(root.get("53")).toBe("704");
    expect(fields(root.get("62") ?? "").get("08")).toBe("UNG HO ONESEND");
    expect(payload.slice(-4)).toBe(crc16Ccitt(payload.slice(0, -4)));
  });

  it("refuses what a bank could not carry or would change", () => {
    expect(() => vietQrPayload({ ...TRANSFER, bankBin: "97042" })).toThrow();
    expect(() => vietQrPayload({ ...TRANSFER, accountNumber: "0123-456" })).toThrow();
    expect(() => vietQrPayload({ ...TRANSFER, amountVnd: 0 })).toThrow();
    expect(() => vietQrPayload({ ...TRANSFER, amountVnd: 1.5 })).toThrow();
    expect(() => vietQrPayload({ ...TRANSFER, memo: "Đơn OS7KQ2M9XA" })).toThrow();
    expect(() => vietQrPayload({ ...TRANSFER, memo: "x".repeat(26) })).toThrow();
  });
});
