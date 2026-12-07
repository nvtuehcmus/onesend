import { describe, expect, it } from "vitest";

import { isLocalHost } from "../host";

describe("a local host, where a simulated payment is honoured", () => {
  it("is one that cannot be public", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]", "app.localhost", "onesend.test"]) {
      expect(isLocalHost(host), host).toBe(true);
    }
    for (const host of ["onesend.app", "localhost.example.com", "10.0.0.1", "test"]) {
      expect(isLocalHost(host), host).toBe(false);
    }
  });
});
