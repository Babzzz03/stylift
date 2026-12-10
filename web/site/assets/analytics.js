// Site analytics with PostHog, without cookies: page views and clicks are counted, nothing is stored in the visitor's
// browser (persistence in memory), there are no session recordings, and Do Not Track is respected. The server only adds
// this script when STYLELIFT_POSTHOG_KEY is set (see web/server.mjs); the key is PostHog's public project key.
(() => {
  const me = document.currentScript;
  const key = me && me.dataset.key;
  if (!key) return;
  const host = me.dataset.host || "https://us.i.posthog.com";
  const assets = me.dataset.assets || host;
  const s = document.createElement("script");
  s.async = true;
  s.src = assets + "/static/array.js";
  s.onload = () => {
    if (!window.posthog || typeof window.posthog.init !== "function") return;
    window.posthog.init(key, {
      api_host: host,
      persistence: "memory",
      person_profiles: "identified_only",
      disable_session_recording: true,
      respect_dnt: true,
      capture_pageview: true,
      autocapture: true,
    });
  };
  document.head.appendChild(s);
})();
