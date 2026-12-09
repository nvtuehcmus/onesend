export interface BotCheck {
  readonly provider: "none" | "turnstile";

  readonly siteKey: string | null;

  readonly page: string | null;

  verify(token: string, remoteIp: string | null): Promise<boolean>;
}
