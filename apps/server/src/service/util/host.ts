/**
 * Whether a host name can only be reached from this machine or a test setup.
 * A simulated payment is honoured on such a host only, so a server that was
 * deployed with the stand-in by mistake still sells nothing for free.
 */
export function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".localhost") ||
    host.endsWith(".test")
  );
}
