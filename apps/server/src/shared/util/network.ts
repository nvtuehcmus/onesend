export function clientIp(headers: Headers): string | null {
  return headers.get("cf-connecting-ip");
}

function fullGroups(halves: string[]): string[] {
  const left = groupsOf(halves[0]);
  if (halves.length !== 2) return left;
  const right = groupsOf(halves[1]);
  const zeros = new Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0");
  return [...left, ...zeros, ...right];
}

function groupsOf(part: string | undefined): string[] {
  if (!part) return [];
  return part.split(":");
}

export function networkOf(ip: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!/^[0-9a-f:]+$/i.test(ip)) return ip;
  const halves = ip.toLowerCase().split("::");
  if (halves.length > 2) return ip;
  const groups = fullGroups(halves);
  if (groups.length !== 8) return ip;
  const prefix = groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, ""));
  return `${prefix.join(":")}::/64`;
}
