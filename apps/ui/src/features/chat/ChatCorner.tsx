import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { CHAT_ORIGIN } from "../../config/origins";
import { useAnalytics } from "../../shared/lib/analytics";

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
      () => {},
    );
    return () => {
      gone = true;
    };
  }, []);

  if (asking) return null;
  return dog;
}
