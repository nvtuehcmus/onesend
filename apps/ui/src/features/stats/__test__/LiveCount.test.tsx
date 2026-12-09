import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LiveCount } from "../LiveCount";

describe("the visit counter in the footer", () => {
  it("renders at build time with a dash for each number, touching no browser API", () => {
    const html = renderToStaticMarkup(<LiveCount />);
    expect(html).toContain("Đang online");
    expect(html).toContain("Hôm nay");
    expect(html).toContain("Tổng");
    expect(html.match(/—/g)).toHaveLength(3);
  });
});
