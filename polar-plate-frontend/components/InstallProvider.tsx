"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

/** The event with which Chrome says the site can be installed. Typed by hand: it is not in TypeScript's list, since not every browser has it. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<unknown>;
}

interface Install {
  /** True once the app was installed while this page was open. */
  installed: boolean;
  /** Opens the phone's own install prompt. Gives false when the browser offers none or refuses, so the caller can show steps instead. */
  openPrompt: () => Promise<boolean>;
}

// The default is for components rendered without the provider (most tests): nothing to prompt with.
const InstallContext = createContext<Install>({ installed: false, openPrompt: async () => false });

/**
 * Gives a component access to installing the app (see `Install`).
 * @returns Whether it was just installed, and a function that opens the install prompt.
 */
export const useInstall = () => useContext(InstallContext);

/**
 * Keeps Chrome's install prompt for the "Add to Home Screen" button (SystemDesign.md #51). It wraps every page in
 * the root layout because Chrome sends its event only once, possibly on the login page, long before the button exists.
 * Side effects: listens for two window events, and stops Chrome from showing its own install banner.
 * @param children The whole app.
 */
function InstallProvider({ children }: { children: ReactNode }) {
  const [installed, setInstalled] = useState(false);
  // A ref, not state: nothing on screen changes when the event arrives.
  const savedEvent = useRef<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const onOffer = (e: Event) => {
      e.preventDefault(); // no banner from Chrome: our button is the one invitation
      savedEvent.current = e as BeforeInstallPromptEvent;
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener("beforeinstallprompt", onOffer);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onOffer);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const openPrompt = useCallback(async () => {
    const event = savedEvent.current;
    if (!event) return false;
    savedEvent.current = null; // Chrome allows each event to be used only once
    try {
      await event.prompt();
      return true; // also when the user said no: that is an answer, not a failure
    } catch (err) {
      console.error("Error opening the install prompt:", err);
      return false;
    }
  }, []);

  const value = useMemo(() => ({ installed, openPrompt }), [installed, openPrompt]);
  return <InstallContext.Provider value={value}>{children}</InstallContext.Provider>;
}

export default InstallProvider;
