import type { ReactNode } from "react";
import { prerender } from "react-dom/static";
import { describe, expect, it } from "vitest";

import { translate } from "../../lib/i18n";
import { later } from "../later";

async function htmlOf(node: ReactNode): Promise<string> {
  const { prelude } = await prerender(node);
  return new Response(prelude).text();
}

function Letter({ to }: { to: string }) {
  return <p>To {to}</p>;
}

describe("a part of the app in a script of its own", () => {
  it("shows once its script is here", async () => {
    const Part = later(() => Promise.resolve(Letter));
    expect(await htmlOf(<Part to="you" />)).toContain("you</p>");
  });

  it("says so when its script does not come, and offers to load again", async () => {
    const Part = later<{ to: string }>(() => Promise.reject(new TypeError("Failed to fetch")));
    const html = await htmlOf(<Part to="you" />);
    expect(html).toContain(translate("vi", "error.network"));
    expect(html).toContain(translate("vi", "common.retry"));
  });
});
