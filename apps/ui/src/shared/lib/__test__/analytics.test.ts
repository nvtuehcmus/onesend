import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ID = "G-TEST1234";
const DISABLE = `ga-disable-${ID}`;

interface FakeBrowser {
  window: Record<string, unknown> & {
    location: { pathname: string; href: string; hostname: string };
  };
  scripts: string[];
  storage: Map<string, string>;
  cookies: Map<string, string>;
  cookieWrites: string[];
  silencedAtMove: boolean[];
  goTo: (pathname: string) => void;
}

let browser: FakeBrowser;
let answer: (config: { consentRequired: boolean }) => void;

function at(pathname: string): void {
  browser.window.location.pathname = pathname;
  browser.window.location.href = `https://onesend.click${pathname}`;
}

function fakeBrowser(pathname: string): void {
  const storage = new Map<string, string>();
  const cookies = new Map<string, string>();
  const onPopState: (() => void)[] = [];
  browser = {
    window: {
      location: { pathname: "", href: "", hostname: "onesend.click" },
      scrollTo: () => {},
      addEventListener: (type: string, listener: () => void) => {
        if (type === "popstate") onPopState.push(listener);
      },
      removeEventListener: () => {},
    },
    scripts: [],
    storage,
    cookies,
    cookieWrites: [],
    silencedAtMove: [],
    goTo: (path) => {
      at(path);
      for (const listener of onPopState) listener();
    },
  };
  at(pathname);
  const move = (_state: unknown, _title: string, path: string) => {
    browser.silencedAtMove.push(browser.window[DISABLE] === true);
    at(new URL(path, browser.window.location.href).pathname);
  };
  vi.stubGlobal("window", browser.window);
  vi.stubGlobal("history", { pushState: move, replaceState: move });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  vi.stubGlobal("document", {
    createElement: () => ({ async: false, src: "" }),
    head: { append: (script: { src: string }) => browser.scripts.push(script.src) },
    get cookie() {
      return [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    },
    set cookie(line: string) {
      browser.cookieWrites.push(line);
      const name = line.split("=")[0]!;
      if (line.includes("Max-Age=0")) cookies.delete(name);
    },
  });
}

async function load(pathname: string, measurementId = ID) {
  fakeBrowser(pathname);
  vi.stubEnv("VITE_GA_MEASUREMENT_ID", measurementId);
  vi.doMock("../config", () => ({
    configLoaded: () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
    useConfig: () => null,
  }));
  const analytics = await import("../analytics");
  const router = await import("../router");
  return { ...analytics, navigate: router.navigate };
}

function queued(): unknown[][] {
  const queue = (browser.window.dataLayer as ArrayLike<unknown>[] | undefined) ?? [];
  return queue.map((entry) => Array.from(entry));
}

function events(): unknown[][] {
  return queued().filter(([kind]) => kind === "event");
}

async function settle(config: { consentRequired: boolean }): Promise<void> {
  answer(config);
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.doUnmock("../config");
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("analytics", () => {
  it("does nothing at all in a build without a property", async () => {
    const { startAnalytics, chooseAnalytics, track, analyticsState } = await load("/", "");
    startAnalytics();
    chooseAnalytics("granted");
    track("create_session");
    expect(analyticsState()).toBe("off");
    expect(browser.scripts).toEqual([]);
    expect(browser.window.dataLayer).toBeUndefined();
  });

  it("never loads in a document opened on a session's page, whatever the visitor chose", async () => {
    const { startAnalytics, chooseAnalytics, analyticsState } = await load("/s/12345678");
    browser.storage.set("onesend.analytics", "granted");
    startAnalytics();
    chooseAnalytics("granted");
    expect(analyticsState()).toBe("off");
    expect(browser.scripts).toEqual([]);
    expect(browser.window[DISABLE]).toBe(true);
  });

  it("loads on a public page where no consent is asked, with ads and signals off", async () => {
    const { startAnalytics, analyticsState } = await load("/en/send-large-files");
    startAnalytics();
    expect(browser.scripts).toEqual([]);
    await settle({ consentRequired: false });
    expect(analyticsState()).toBe("on");
    expect(browser.scripts).toEqual([`https://www.googletagmanager.com/gtag/js?id=${ID}`]);
    const [consent, settings, start, config] = queued();
    expect(consent).toEqual([
      "consent",
      "default",
      {
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
        analytics_storage: "granted",
      },
    ]);
    expect(settings).toEqual([
      "set",
      {
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        cookie_domain: "none",
        cookie_expires: 390 * 24 * 60 * 60,
        cookie_update: false,
      },
    ]);
    expect(start).toEqual(["js", expect.any(Date)]);
    expect(config).toEqual(["config", ID]);
  });

  it("is silenced before the address moves to a session's page, and stays silent", async () => {
    const { startAnalytics, track, analyticsState, navigate } = await load("/");
    startAnalytics();
    await settle({ consentRequired: false });
    navigate("/gioi-thieu");
    track("upgrade_open");
    expect(browser.silencedAtMove).toEqual([false]);
    expect(events()).toEqual([["event", "upgrade_open", {}]]);

    navigate("/s/12345678");
    expect(browser.silencedAtMove).toEqual([false, true]);
    expect(analyticsState()).toBe("off");
    track("join_session");
    navigate("/");
    track("create_session");
    expect(browser.window[DISABLE]).toBe(true);
    expect(events()).toEqual([["event", "upgrade_open", {}]]);
  });

  it("is silenced when Back or Forward shows a session's page, and stays silent", async () => {
    const { startAnalytics, track, analyticsState } = await load("/");
    startAnalytics();
    await settle({ consentRequired: false });
    browser.goTo("/gioi-thieu");
    expect(browser.window[DISABLE]).toBeUndefined();
    expect(analyticsState()).toBe("on");

    browser.goTo("/s/12345678");
    expect(browser.window[DISABLE]).toBe(true);
    expect(analyticsState()).toBe("off");
    browser.goTo("/");
    track("create_session");
    expect(browser.window[DISABLE]).toBe(true);
    expect(events()).toEqual([]);
  });

  it("is silenced for good once two devices connect, whatever the visitor chooses next", async () => {
    const { startAnalytics, stopAnalytics, chooseAnalytics, track, analyticsState } =
      await load("/p2p");
    startAnalytics();
    await settle({ consentRequired: false });
    track("p2p_connect");
    stopAnalytics();
    expect(browser.window[DISABLE]).toBe(true);
    chooseAnalytics("granted");
    track("create_session");
    expect(browser.window[DISABLE]).toBe(true);
    expect(analyticsState()).toBe("off");
    expect(events()).toEqual([["event", "p2p_connect", {}]]);
  });

  it("loads nothing if two devices connect before it is known whether to ask", async () => {
    const { startAnalytics, stopAnalytics, analyticsState } = await load("/p2p");
    startAnalytics();
    stopAnalytics();
    await settle({ consentRequired: false });
    expect(analyticsState()).toBe("off");
    expect(browser.scripts).toEqual([]);
  });

  it("asks first where the law wants consent, and loads only once allowed", async () => {
    const { startAnalytics, chooseAnalytics, analyticsState } = await load("/");
    startAnalytics();
    await settle({ consentRequired: true });
    expect(analyticsState()).toBe("ask");
    expect(browser.scripts).toEqual([]);
    chooseAnalytics("granted");
    expect(analyticsState()).toBe("on");
    expect(browser.scripts).toHaveLength(1);
    expect(browser.storage.get("onesend.analytics")).toBe("granted");
  });

  it("loads nothing once the visitor declined, wherever they are", async () => {
    const { startAnalytics, chooseAnalytics, analyticsState } = await load("/");
    startAnalytics();
    await settle({ consentRequired: true });
    chooseAnalytics("denied");
    expect(analyticsState()).toBe("declined");
    expect(browser.storage.get("onesend.analytics")).toBe("denied");

    vi.resetModules();
    const next = await load("/");
    browser.storage.set("onesend.analytics", "denied");
    next.startAnalytics();
    await settle({ consentRequired: false });
    expect(next.analyticsState()).toBe("declined");
    expect(browser.scripts).toEqual([]);
  });

  it("follows a saved yes without waiting for the server", async () => {
    const { startAnalytics, analyticsState } = await load("/policy/privacy");
    browser.storage.set("onesend.analytics", "granted");
    startAnalytics();
    expect(analyticsState()).toBe("on");
    expect(browser.scripts).toHaveLength(1);
  });

  it("turns off on the privacy page: silenced, storage denied, Google's cookies deleted", async () => {
    const { startAnalytics, chooseAnalytics, track, analyticsState } =
      await load("/policy/privacy");
    startAnalytics();
    await settle({ consentRequired: false });
    browser.cookies.set("_ga", "GA1.1.1.1");
    browser.cookies.set(`_ga_${ID.slice(2)}`, "GS1.1.1");
    browser.cookies.set("theme", "dark");

    chooseAnalytics("denied");
    expect(analyticsState()).toBe("declined");
    expect(browser.window[DISABLE]).toBe(true);
    expect(queued().at(-1)).toEqual(["consent", "update", { analytics_storage: "denied" }]);
    expect([...browser.cookies.keys()]).toEqual(["theme"]);
    expect(browser.cookieWrites).toContain("_ga=; Max-Age=0; Path=/; Domain=.onesend.click");
    track("upgrade_open");
    expect(events()).toEqual([]);

    chooseAnalytics("granted");
    expect(analyticsState()).toBe("on");
    expect(browser.window[DISABLE]).toBe(false);
    expect(browser.scripts).toHaveLength(1);
  });

  it("sends an event's kind and counts, only while measuring", async () => {
    const { startAnalytics, track } = await load("/");
    startAnalytics();
    track("create_session", { file_count: 2 });
    await settle({ consentRequired: false });
    track("create_session", { mode: "password", file_count: 2, with_text: false });
    expect(events()).toEqual([
      ["event", "create_session", { mode: "password", file_count: 2, with_text: false }],
    ]);
  });
});
