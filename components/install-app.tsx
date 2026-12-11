"use client";

import { useEffect, useState } from "react";
import { Download, Smartphone } from "lucide-react";

/**
 * "Install app" card for Settings.
 * Chrome / Edge / Android give us a real install prompt. iPhone and iPad
 * don't, so there we show the Share → Add to Home Screen steps instead.
 */
export function InstallApp() {
  const [promptEvent, setPromptEvent] = useState<any>(null);
  const [installed, setInstalled] = useState(false);
  const [isIos, setIsIos] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as any).standalone === true;
    setInstalled(standalone);
    setIsIos(/iphone|ipad|ipod/i.test(window.navigator.userAgent));

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPromptEvent(e);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPromptEvent(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = async () => {
    if (!promptEvent) return;
    promptEvent.prompt();
    await promptEvent.userChoice;
    setPromptEvent(null);
  };

  return (
    <section className="sabi-card mb-6">
      <div className="flex items-center gap-2 mb-2">
        <Smartphone className="w-4 h-4 text-jollof" />
        <h2 className="font-display text-2xl">Install Sabi on this device</h2>
      </div>
      {installed ? (
        <p className="text-sm text-[var(--text-muted)]">
          Sabi is installed and you are using the app now.
        </p>
      ) : promptEvent ? (
        <>
          <p className="text-sm text-[var(--text-muted)] mb-4">
            Put Sabi on your home screen so it opens like an app, without the
            browser bar.
          </p>
          <button onClick={install} className="sabi-btn-jollof">
            <Download className="w-4 h-4" /> Install app
          </button>
        </>
      ) : isIos ? (
        <ol className="text-sm text-[var(--text-muted)] list-decimal pl-5 space-y-1">
          <li>Open this page in Safari.</li>
          <li>Tap the Share button (the square with an arrow pointing up).</li>
          <li>Choose "Add to Home Screen", then tap Add.</li>
        </ol>
      ) : (
        <p className="text-sm text-[var(--text-muted)]">
          On an Android phone or a computer, open the browser menu (⋮) in
          Chrome or Edge and choose "Install app" or "Add to Home screen". You
          still need internet to use Sabi.
        </p>
      )}
    </section>
  );
}
