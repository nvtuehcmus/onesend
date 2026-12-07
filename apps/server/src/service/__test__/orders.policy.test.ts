import { GIB } from "@onesend/shared/contract";
import { describe, expect, it } from "vitest";

import { donationChat, isDonation, referencesIn, space, vnd } from "../orders.policy";

describe("referencesIn", () => {
  it("finds the reference among the words a bank adds, in any case", () => {
    expect(referencesIn("MBVCB.3278907687.os7kq2m9xa.CT tu 0011223344")).toEqual(["OS7KQ2M9XA"]);
    expect(referencesIn("IBFT OS7KQ2M9XA")).toEqual(["OS7KQ2M9XA"]);
    expect(referencesIn("ZOS7KQ2M9XAQ")).toEqual(["OS7KQ2M9XA"]);
  });

  it("keeps the order the references come in, each once", () => {
    expect(referencesIn("OS7KQ2M9XA OS00000000 os7kq2m9xa")).toEqual(["OS7KQ2M9XA", "OS00000000"]);
  });

  it("ignores letters the key alphabet leaves out, and text without a reference", () => {
    // I, L, O and U are not in the alphabet.
    expect(referencesIn("OSILOU1234")).toEqual([]);
    expect(referencesIn("chuyen tien")).toEqual([]);
    expect(referencesIn("")).toEqual([]);
  });
});

describe("isDonation", () => {
  const MEMO = "UNG HO ONESEND";

  it("finds the donation content among the words a bank adds, whatever it did to case and spaces", () => {
    expect(isDonation("MBVCB.3278907687.UNG HO ONESEND.CT tu 0011223344", MEMO)).toBe(true);
    expect(isDonation("ung ho onesend", MEMO)).toBe(true);
    expect(isDonation("IBFT UNGHOONESEND", MEMO)).toBe(true);
    expect(isDonation("ung-ho.onesend nhe", MEMO)).toBe(true);
  });

  it("reads the content typed with Vietnamese accents", () => {
    expect(isDonation("Ủng hộ onesend nhé", MEMO)).toBe(true);
    expect(isDonation("ĐI CÀ PHÊ", "DI CA PHE")).toBe(true);
  });

  it("is false for other content, and always for an empty donation content", () => {
    expect(isDonation("OS7KQ2M9XA", MEMO)).toBe(false);
    expect(isDonation("ung ho", MEMO)).toBe(false);
    expect(isDonation("chuyen tien", MEMO)).toBe(false);
    expect(isDonation("UNG HO ONESEND", "")).toBe(false);
    expect(isDonation("", "")).toBe(false);
  });
});

describe("donationChat", () => {
  const MEMO = "NUOI CUN NAU";

  it("finds the conversation's code after the donation content, whatever the bank did to them", () => {
    expect(donationChat("MBVCB.32789.NUOI CUN NAU SX7K2M9QH4.CT tu 0011", MEMO)).toBe("SX7K2M9QH4");
    expect(donationChat("nuoicunnausx7k2m9qh4FT26341", MEMO)).toBe("SX7K2M9QH4");
  });

  it("takes nothing else for one", () => {
    expect(donationChat("NUOI CUN NAU", MEMO)).toBeNull();
    expect(donationChat("CTY SX TM BAC NAM NUOI CUN NAU", MEMO)).toBeNull();
    expect(donationChat("SX7K2M9QH4", MEMO)).toBeNull();
  });
});

describe("vnd", () => {
  it("writes money the Vietnamese way", () => {
    expect(vnd(72_000)).toBe("72.000đ");
    expect(vnd(1_250_000)).toBe("1.250.000đ");
  });
});

describe("space", () => {
  it("writes a key's space as the dials have it", () => {
    expect(space(100 * GIB)).toBe("100 GB");
    expect(space(1024 * GIB)).toBe("1 TB");
    expect(space(1536 * GIB)).toBe("1,5 TB");
  });
});
