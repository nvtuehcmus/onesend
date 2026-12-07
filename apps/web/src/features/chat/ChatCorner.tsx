import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { CHAT_ORIGIN } from "../../chat/origin";
import { useAnalytics } from "../../lib/analytics";

/**
 * Where the dog and its chat come in, once the page itself is there: neither
 * is part of the script or the HTML that the page waits for.
 */
export function ChatCorner() {
  const [dog, setDog] = useState<ReactNode>(null);
  const asking = useAnalytics() === "ask";

  useEffect(() => {
    if (!CHAT_ORIGIN) return;
    let gone = false;
    import("./ChatDog").then(
      ({ ChatDog }) => {
        if (!gone) setDog(<ChatDog />);
      },
      () => {
        // It could not be loaded: the page does without.
      },
    );
    return () => {
      gone = true;
    };
  }, []);

  // The question about measuring has the corner to itself.
  if (asking) return null;
  return dog;
}
