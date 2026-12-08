// PostHog Logs for the website server: a dedicated OpenTelemetry logger that sends only the lines written with it
// (the server's own console output is not exported). Without POSTHOG_PROJECT_TOKEN and POSTHOG_HOST nothing is sent
// and the server runs as before. Lines carry no page addresses, visitor addresses, request bodies or account data.
// To send the server's other logs too, route them through `log` (e.g. `log.info(message, attrs)`) instead of console.
import { SeverityNumber } from "@opentelemetry/api-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { localEnv } from "./browserless.mjs";

const env = { ...localEnv(), ...process.env };
if (process.env.NODE_ENV !== "production") for (const v of ["POSTHOG_PROJECT_TOKEN", "POSTHOG_HOST"]) if (!env[v]) console.warn(`${v} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${v} is configured`);

let provider = null;
let logger = null;
if (env.POSTHOG_PROJECT_TOKEN && env.POSTHOG_HOST) {
  try {
    provider = new LoggerProvider({
      resource: resourceFromAttributes({ "service.name": "stylelift-web" }),
      processors: [new BatchLogRecordProcessor(new OTLPLogExporter({ url: `${env.POSTHOG_HOST.replace(/\/+$/, "")}/i/v1/logs`, headers: { Authorization: `Bearer ${env.POSTHOG_PROJECT_TOKEN}` } }))],
    });
    logger = provider.getLogger("stylelift-web"); // from this provider, not the global logs API (which can stay a no-op)
  } catch { provider = null; logger = null; } // logging must never stop the server from starting
}

const emit = (severityText, severityNumber) => (body, attributes = {}) => {
  try { logger?.emit({ severityText, severityNumber, body, attributes }); } catch { /* logging must never fail the app's work */ }
};
export const log = {
  info: emit("info", SeverityNumber.INFO),
  warn: emit("warn", SeverityNumber.WARN),
  error: emit("error", SeverityNumber.ERROR),
};

/** Sends the lines still waiting before the server exits (called from its shutdown). Never throws, waits at most 3 s. */
export const flushLogs = async () => {
  if (!provider) return;
  try { await Promise.race([provider.shutdown(), new Promise((r) => setTimeout(r, 3000).unref())]); } catch { /* never stop a shutdown */ }
};
