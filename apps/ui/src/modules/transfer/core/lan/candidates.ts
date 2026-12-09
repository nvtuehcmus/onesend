const OCTET = "(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])";

const IPV4 = new RegExp(`^${OCTET}(?:\\.${OCTET}){3}$`);

const MDNS = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.local$/i;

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

export function isLocalAddress(address: string): boolean {
  return MDNS.test(address) || isPrivateIpv4(address) || isLocalIpv6(address);
}

export function isLocalCandidate(candidate: string): boolean {
  let line = candidate;
  if (candidate.startsWith("a=")) line = candidate.slice(2);
  if (!WORDS.test(line)) return false;
  const fields = line.split(" ");
  if (fields.length < 8 || !fields[0]!.startsWith("candidate:")) return false;
  if (fields[6] !== "typ" || fields[7] !== "host") return false;
  return isLocalAddress(fields[4]!);
}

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
