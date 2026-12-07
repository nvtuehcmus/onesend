/** Tells people from scripts before an anonymous visitor may create or enter a session. */
export interface BotCheck {
  /** Identifier the web app uses to load the matching widget. `none` means no check. */
  readonly provider: BotCheckProviderName;

  /** Public key for the widget, when the provider has one. */
  readonly siteKey: string | null;

  /**
   * The page that runs the widget, on an origin of its own: the widget's
   * script must never run on the app's origin, where it could read what the
   * app stores. Null when there is no check.
   */
  readonly page: string | null;

  /**
   * Verifies a token the widget produced on `page`. Resolves false for a bad,
   * expired or reused token, and for one produced anywhere else.
   */
  verify(token: string, remoteIp: string | null): Promise<boolean>;
}

export type BotCheckProviderName = "none" | "turnstile";
