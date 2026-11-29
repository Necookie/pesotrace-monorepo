"use client";

import { useSyncExternalStore } from "react";

// Matches the panel's `lg:` breakpoint. A hidden <video> can still download,
// so phones and reduced-motion users never mount it; they get the poster.
const SHOULD_PLAY = "(min-width: 64rem) and (prefers-reduced-motion: no-preference)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(SHOULD_PLAY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function AuthBackgroundVideo() {
  const shouldPlay = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(SHOULD_PLAY).matches,
    () => false,
  );

  if (!shouldPlay) return null;

  return (
    <video
      className="pointer-events-none absolute inset-0 -z-10 size-full object-cover"
      src="/auth-background.webm"
      poster="/auth-background-poster.webp"
      autoPlay
      loop
      muted
      playsInline
      disablePictureInPicture
      aria-hidden="true"
      tabIndex={-1}
    />
  );
}
