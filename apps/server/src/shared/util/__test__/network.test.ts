import { describe, expect, it } from "vitest";

import { networkOf } from "../network";

describe("the network an address counts as", () => {
  it("is the whole address for IPv4, also when written inside IPv6", () => {
    expect(networkOf("203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("is the first 64 bits for IPv6, however the address is written", () => {
    const network = "2001:db8:1:2::/64";
    for (const address of [
      "2001:db8:1:2:3:4:5:6",
      "2001:0db8:0001:0002:ffff:ffff:ffff:ffff",
      "2001:db8:1:2::9",
      "2001:DB8:1:2::",
    ]) {
      expect(networkOf(address), address).toBe(network);
    }
    expect(networkOf("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(networkOf("::1")).toBe("0:0:0:0::/64");
  });

  it("leaves anything it cannot read as it is", () => {
    for (const value of ["unknown", "2001:db8::1::2", "1:2:3"]) {
      expect(networkOf(value), value).toBe(value);
    }
  });
});
