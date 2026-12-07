import type { Sponsorship } from "@onesend/shared/contract";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Sheet, SheetTop } from "../../../components/ui";
import { addressText, SupportContent } from "../SupportDialog";
import { SupportPeek } from "../SupportPeek";

const DONATION = {
  bankName: "MB",
  bankBin: "970422",
  accountNumber: "0123456789",
  accountName: "NGUYEN VAN A",
  memo: "UNG HO ONESEND",
};

function content(sponsorship: Sponsorship | null, offerPlus = false, seated = true): string {
  return renderToStaticMarkup(
    <SupportContent
      sponsorship={sponsorship}
      offerPlus={offerPlus}
      titleId="support-title"
      onUpgrade={() => undefined}
      seated={seated}
    />,
  );
}

describe("the puppy over the sheet", () => {
  it("is drawn at build time with every sheet the app gives it, as a button that opens a dialog", () => {
    const html = renderToStaticMarkup(
      <SheetTop.Provider value={<SupportPeek />}>
        <Sheet>
          <p>letter</p>
        </Sheet>
      </SheetTop.Provider>,
    );
    expect(html).toContain("sheet-peeked");
    expect(html).toContain('aria-label="Nuôi Cún Nâu"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain("Hi!");
    // The first time on a page it rises and says hi.
    expect(html).toContain("pup-greet");
    // The page's policy refuses style attributes: everything is in styles.css.
    expect(html).not.toContain("style=");
  });

  it("is not there for a sheet drawn without it", () => {
    const html = renderToStaticMarkup(
      <Sheet>
        <p>letter</p>
      </Sheet>,
    );
    expect(html).not.toContain("sheet-peeked");
    expect(html).not.toContain("pup");
  });
});

describe("the support dialog", () => {
  it("offers a transfer of 50,000 dong by default, with the details to type it by hand", () => {
    const html = content({ sponsor: null, contact: null, donation: DONATION });
    expect(html).toContain("Cho Cún Nâu một muỗng cám");
    expect(html).toContain("0123456789");
    expect(html).toContain("NGUYEN VAN A");
    expect(html).toContain("UNG HO ONESEND");
    expect(html).toContain('aria-label="Mã VietQR để cho Cún Nâu ăn"');
    expect(html).toMatch(/aria-pressed="true"[^>]*><span>Tô 50\.000/);
    expect(html).toContain("Tuỳ ní");
    // The terms say how a mistaken transfer is paid back.
    expect(html).toContain('href="/policy/terms"');
  });

  it("seats the whole puppy in its corner, the seat empty while it jumps there or away", () => {
    const html = content({ sponsor: null, contact: null, donation: DONATION });
    expect(html).toContain("pup-sit pup-seat");
    expect(html).toContain("sit-wag");
    expect(html).toContain("pup-tongue");
    expect(html).not.toContain("pup-seat-empty");
    expect(content({ sponsor: null, contact: null, donation: DONATION }, false, false)).toContain(
      "pup-seat-empty",
    );
    // It says little: one line on why, before the transfer.
    expect(html).toContain("Em đưa thư cả ngày, đói meo rồi ní ơi!");
    expect(html).not.toContain("máy chủ");
  });

  it("offers no transfer where the instance takes none, but still names its sponsors", () => {
    const html = content({ sponsor: null, contact: "mailto:contact@onesend.test", donation: null });
    expect(html).not.toContain("Chuyển khoản");
    expect(html).toContain("Chưa có nhà tài trợ.");
    expect(html).toContain('href="mailto:contact@onesend.test"');
    expect(html).toContain(">contact@onesend.test</a>");
  });

  it("shows the sponsor of the moment as its imprint", () => {
    const html = content({
      sponsor: { id: "acme", name: "ACME", url: "https://acme.example/" },
      contact: null,
      donation: null,
    });
    expect(html).toContain('data-testid="support-sponsor"');
    expect(html).toContain("/api/sponsors/acme/logo");
    expect(html).not.toContain("Chưa có nhà tài trợ.");
  });

  it("offers the paid plan only when asked to, and waits for the configuration", () => {
    expect(content({ sponsor: null, contact: null, donation: null }, true)).toContain(
      "Xem gói Nâng cao",
    );
    expect(content({ sponsor: null, contact: null, donation: null })).not.toContain(
      "Xem gói Nâng cao",
    );
    expect(content(null)).toContain("Đang tải…");
  });

  it("writes a contact address the way people read it", () => {
    expect(addressText("mailto:contact@onesend.click")).toBe("contact@onesend.click");
    expect(addressText("mailto:contact@onesend.click?subject=Sponsor")).toBe(
      "contact@onesend.click",
    );
    expect(addressText("https://onesend.click/sponsor/")).toBe("onesend.click/sponsor");
  });
});
