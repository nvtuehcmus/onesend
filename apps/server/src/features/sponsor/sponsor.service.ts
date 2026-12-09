import { database } from "../../modules/database";
import { createPayment } from "../../modules/payment";
import type { Sponsorship } from "../../shared/contract";
import {
  Donation,
  Sponsor,
  SponsorId,
  Sponsorship as SponsorshipSchema,
} from "../../shared/contract";
import { errorMessage, log } from "../../shared/log";
import { ConfigRepository } from "../../shared/repository/config.repository";
import { viewDay } from "../../shared/util/time";
import { SponsorRepository } from "./sponsor.repository";

type LogoType = "image/png" | "image/jpeg" | "image/webp" | "image/avif";

export const MAX_LOGO_BYTES = 100 * 1024;

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

export function sniffLogoType(bytes: Uint8Array): LogoType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "image/webp";
  if (
    startsWith(bytes, ascii("ftyp"), 4) &&
    (startsWith(bytes, ascii("avif"), 8) || startsWith(bytes, ascii("avis"), 8))
  ) {
    return "image/avif";
  }
  return null;
}

export function isServableLogo(bytes: Uint8Array, storedType: string): storedType is LogoType {
  return bytes.length > 0 && bytes.length <= MAX_LOGO_BYTES && sniffLogoType(bytes) === storedType;
}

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

    let donation: Donation | null = null;
    const account = createPayment(this.env)?.account;
    if (account && settings.donationMemo !== "") {
      const parsed = Donation.safeParse({ ...account, memo: settings.donationMemo });
      if (parsed.success) donation = parsed.data;
      else log.warn("sponsor.donation_invalid");
    }

    return { sponsor, contact, donation };
  }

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
    try {
      await this.sponsors.countView(id, viewDay(now));
    } catch (error) {
      log.warn("sponsor.view_not_counted", { sponsorId: id, error: errorMessage(error) });
    }
    return { bytes: logo.bytes, type: logo.type };
  }
}
