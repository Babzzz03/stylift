// PostHog init for the extension pages (panel, options, studio). Import `posthog` from here
// anywhere in those pages; importing the module initialises it once per page.
//
// Extension pages can't load remote code under MV3's default CSP, so this uses the
// no-external build (everything the page needs is bundled; nothing lazy-loads from the CDN).
// Events go to the PostHog host over fetch, which the default extension CSP doesn't restrict.
// The service worker is not instrumented: posthog-js needs a DOM.
import posthog from "posthog-js/dist/module.no-external";

const token = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN;
const host = import.meta.env.VITE_POSTHOG_HOST;

if (token && host) {
  posthog.init(token, {
    api_host: host,
    defaults: "2026-08-30",
    // Extension pages have no usable cookies; keep the identity in localStorage.
    persistence: "localStorage",
    // Uncaught errors and unhandled promise rejections (window.onerror / onunhandledrejection)
    // become $exception events. This is the single place error tracking is wired up.
    capture_exceptions: true,
    // Only the events StyleLift sends on purpose (feature counts, never page content): no automatic click capture
    // (a click in Studio can land on a layer named with the captured page's own words), no page views (a Studio
    // tab's title is the captured page's title), no session recording.
    autocapture: false,
    capture_pageview: false,
    capture_pageleave: false,
    disable_session_recording: true,
  });
} else if (import.meta.env.DEV) {
  const missing = !token ? "VITE_POSTHOG_PROJECT_TOKEN" : "VITE_POSTHOG_HOST";
  throw new Error(
    `${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`,
  );
}

export { posthog };
