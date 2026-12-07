/**
 * Where the law asks for consent before a site measures its visitors: the
 * European Economic Area (with the EU's outermost regions that have country
 * codes of their own), the United Kingdom with Gibraltar and the Crown
 * dependencies, and Switzerland. The web app reads the answer from
 * `/api/config` and, there, loads no analytics until the visitor allows it.
 */
const CONSENT_COUNTRIES: ReadonlySet<string> = new Set(
  [
    // The European Union.
    "AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK",
    // Parts of the EU with codes of their own: Åland and the French outermost regions.
    "AX GF GP MF MQ RE YT",
    // The rest of the European Economic Area.
    "IS LI NO",
    // The United Kingdom, Gibraltar, Guernsey, Jersey and the Isle of Man.
    "GB GI GG JE IM",
    // Switzerland.
    "CH",
  ].flatMap((codes) => codes.split(" ")),
);

/**
 * Whether a visitor from `country` (the ISO 3166-1 alpha-2 code Cloudflare
 * gives a request) must allow measuring first. A country that cannot be
 * told (none, `XX`, or `T1` for Tor) is treated as one that asks.
 */
export function consentRequired(country: string | null | undefined): boolean {
  if (!country || !/^[A-Z]{2}$/.test(country)) return true;
  if (country === "XX") return true;
  return CONSENT_COUNTRIES.has(country);
}
