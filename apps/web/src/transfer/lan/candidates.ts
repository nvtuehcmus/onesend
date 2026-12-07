/**
 * Which network paths a local-network connection may use. Connections are
 * opened with no STUN or TURN server, so browsers only offer "host"
 * candidates: their own addresses. A host address can still be a public one
 * (a global IPv6 address, or a computer with a public IPv4), which would let
 * the connection cross the internet. Only these pass, on both ends:
 *
 * - an mDNS name (`<uuid>.local`), which browsers put in place of the real
 *   address and which only resolves on the same link;
 * - private IPv4 (10/8, 172.16/12, 192.168/16), link-local (169.254/16) and
 *   loopback (127/8);
 * - IPv6 unique-local (fc00::/7), link-local (fe80::/10) and loopback (::1).
 *
 * What the other device sends is read the way a browser reads it: one
 * candidate per CRLF-terminated line, fields separated by single spaces.
 * Anything a browser could read differently from this code (a bare line feed,
 * a tab, a doubled space, an address with leading zeros, an IPv6 address with
 * a zone or an embedded IPv4 part) is refused, so the address checked here is
 * the address the browser will use.
 */

const OCTET = "(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])";

/** Dotted-quad IPv4 without leading zeros: the one form every parser reads the same way. */
const IPV4 = new RegExp(`^${OCTET}(?:\\.${OCTET}){3}$`);

/** The names browsers put in place of a host address: a random UUID under `.local`. */
const MDNS = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.local$/i;

/** Printable ASCII words separated by single spaces, which every candidate parser splits alike. */
const WORDS = /^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/;

function isPrivateIpv4(address: string): boolean {
  if (!IPV4.test(address)) return false;
  const [a, b] = address.split(".").map(Number) as [number, number, number, number];
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  );
}

/** The first 16 bits of an IPv6 address in plain hex-and-colons form, or null for any other form. */
function ipv6Head(address: string): number | null {
  if (!/^[0-9a-f:]+$/i.test(address)) return null;
  const halves = address.split("::");
  if (halves.length > 2) return null;
  const groups = halves.map((half) => {
    if (half === "") return [];
    return half.split(":");
  });
  if (groups.flat().some((group) => group.length < 1 || group.length > 4)) return null;
  const count = groups.flat().length;
  if (halves.length === 1 && count !== 8) return null;
  if (halves.length !== 1 && count > 7) return null;
  const first = groups[0]![0];
  if (first === undefined) return 0;
  return parseInt(first, 16);
}

function isLocalIpv6(address: string): boolean {
  if (address === "::1") return true;
  const head = ipv6Head(address);
  if (head === null || address.startsWith("::")) return false;
  return (head & 0xfe00) === 0xfc00 || (head & 0xffc0) === 0xfe80;
}

/** Whether an address may carry a local-network connection. */
export function isLocalAddress(address: string): boolean {
  return MDNS.test(address) || isPrivateIpv4(address) || isLocalIpv6(address);
}

/**
 * Whether an ICE candidate line (`candidate:… <address> <port> typ host …`)
 * is a host candidate on a local address. Anything else, including relayed or
 * server-reflexive candidates and lines a browser could split differently, is
 * refused.
 */
export function isLocalCandidate(candidate: string): boolean {
  let line = candidate;
  if (candidate.startsWith("a=")) line = candidate.slice(2);
  if (!WORDS.test(line)) return false;
  const fields = line.split(" ");
  if (fields.length < 8 || !fields[0]!.startsWith("candidate:")) return false;
  if (fields[6] !== "typ" || fields[7] !== "host") return false;
  return isLocalAddress(fields[4]!);
}

/**
 * A session description with every candidate line that is not local removed,
 * or null when its lines do not all end in CRLF: a browser splits lines at a
 * bare line feed too, so such a description could hide a candidate from this
 * filter.
 */
export function withLocalCandidatesOnly(sdp: string): string | null {
  if (/\r(?!\n)|(?<!\r)\n/.test(sdp)) return null;
  return sdp
    .split("\r\n")
    .filter(
      (line) =>
        !/candidate/i.test(line) ||
        line === "a=end-of-candidates" ||
        (line.startsWith("a=candidate:") && isLocalCandidate(line)),
    )
    .join("\r\n");
}

type Stats = Record<string, unknown>;

/**
 * The remote address of the candidate pair a connection uses, when the browser
 * reports one. Browsers name the pair in different ways: the transport's
 * `selectedCandidatePairId`, a `selected` flag (Firefox), or a nominated pair
 * that succeeded.
 */
export function selectedRemoteAddress(report: RTCStatsReport): string | null {
  const stats = [...(report as unknown as Map<string, Stats>).values()];
  const byId = new Map(stats.map((entry) => [entry.id, entry]));
  const transport = stats.find(
    (entry) => entry.type === "transport" && typeof entry.selectedCandidatePairId === "string",
  );
  let transportPair: Stats | undefined;
  if (transport) transportPair = byId.get(transport.selectedCandidatePairId);
  const pair =
    transportPair ??
    stats.find((entry) => entry.type === "candidate-pair" && entry.selected === true) ??
    stats.find(
      (entry) =>
        entry.type === "candidate-pair" && entry.nominated === true && entry.state === "succeeded",
    );
  let remote: Stats | undefined;
  if (pair) remote = byId.get(pair.remoteCandidateId);
  const address = remote?.address ?? remote?.ip;
  if (typeof address === "string" && address !== "") return address;
  return null;
}

/**
 * Whether the path a connection uses stays on the local network, as far as
 * the browser tells. It backs up the candidate filter: if the filter and the
 * browser ever read a candidate differently, a public IPv4 address shows here.
 * Only plain IPv4 is judged. For the mDNS candidates two devices on one
 * network normally use, browsers report a name or nothing, and an IPv6 address
 * resolved from such a name can be global although both devices share the
 * network. When the browser cannot say, the filter's answer stands.
 */
export async function routeIsLocal(pc: RTCPeerConnection): Promise<boolean> {
  if (typeof pc.getStats !== "function") return true;
  let address: string | null;
  try {
    address = selectedRemoteAddress(await pc.getStats());
  } catch {
    return true;
  }
  return address === null || !IPV4.test(address) || isPrivateIpv4(address);
}
