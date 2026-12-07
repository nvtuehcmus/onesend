import type { Sponsorship } from "@onesend/shared/contract";
import {
  Donation,
  Sponsor,
  SponsorId,
  Sponsorship as SponsorshipSchema,
} from "@onesend/shared/contract";

import { errorMessage, log } from "../shared/log";
import { ConfigRepository } from "../repository/config.repository";
import type { LogoType } from "./sponsor.policy";
import { isServableLogo } from "./sponsor.policy";
import { SponsorRepository } from "../repository/sponsor.repository";
import { database } from "../shared/database";
import { createPayment } from "../shared/provider/payment";
import { viewDay } from "../shared/util/time";

/**
 * The sponsor slot and the support dialog: who pays for the free sessions now
 * and their logo, where to ask about sponsoring, and where a donation goes.
 *
 * Rows are written by `npm run sponsor`. They are checked again here against
 * the wire schema, so a row written by hand that breaks the rules (a link that
 * is not https, a name too long) hides its part instead of reaching a page.
 */
export class SponsorService {
  private readonly sponsors: SponsorRepository;
  private readonly config: ConfigRepository;

  constructor(private readonly env: Env) {
    this.sponsors = new SponsorRepository(database(env));
    this.config = new ConfigRepository(database(env));
  }

  async sponsorship(now = Date.now()): Promise<Sponsorship> {
    const [row, settings] = await Promise.all([this.sponsors.shown(now), this.config.settings()]);

    let sponsor: Sponsor | null = null;
    if (row) {
      const parsed = Sponsor.safeParse(row);
      if (parsed.success) sponsor = parsed.data;
      else log.warn("sponsor.row_invalid", { sponsorId: row.id });
    }

    let contact: string | null = null;
    if (settings.sponsorContact !== "") {
      const parsed = SponsorshipSchema.shape.contact.safeParse(settings.sponsorContact);
      if (parsed.success) contact = parsed.data;
      else log.warn("sponsor.contact_invalid");
    }

    // A donation goes to the account orders are paid to, and only once the
    // operator has chosen the content that marks a transfer as one.
    let donation: Donation | null = null;
    const account = createPayment(this.env)?.account;
    if (account && settings.donationMemo !== "") {
      const parsed = Donation.safeParse({ ...account, memo: settings.donationMemo });
      if (parsed.success) donation = parsed.data;
      else log.warn("sponsor.donation_invalid");
    }

    return { sponsor, contact, donation };
  }

  /**
   * The logo of the sponsor shown now, counted as one view. Null for any other
   * id, for a sponsor whose period is over, and for bytes that are not the
   * image they claim to be.
   */
  async logo(
    id: string,
    now = Date.now(),
  ): Promise<{ bytes: Uint8Array<ArrayBuffer>; type: LogoType } | null> {
    if (!SponsorId.safeParse(id).success) return null;
    const logo = await this.sponsors.shownLogo(id, now);
    if (!logo) return null;
    if (!isServableLogo(logo.bytes, logo.type)) {
      log.warn("sponsor.logo_refused", {
        sponsorId: id,
        type: logo.type,
        bytes: logo.bytes.length,
      });
      return null;
    }
    // A view that could not be counted still shows the logo.
    try {
      await this.sponsors.countView(id, viewDay(now));
    } catch (error) {
      log.warn("sponsor.view_not_counted", { sponsorId: id, error: errorMessage(error) });
    }
    return { bytes: logo.bytes, type: logo.type };
  }
}
