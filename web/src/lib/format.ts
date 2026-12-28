import type { JobEvent, JobType } from "./api";
import { cause, KINDS } from "./plain";

// An order or a message can be without an amount.
export const money = (cents: number | null, currency: string | null) =>
  cents === null || !currency
    ? "–"
    : new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(cents / 100);

export const clock = (at: string | number) => new Date(at).toLocaleTimeString("en-GB", { hour12: false });

export function duration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

// "12.34" -> 1234 without floating point surprises. Null if it is not an amount.
export function parseAmount(text: string): number | null {
  const m = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return cents > 0 && cents <= 10_000_000 ? cents : null;
}

export const bytes = (n: number) => {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  for (; n >= 1024 && i < units.length - 1; ++i) n /= 1024;
  return `${n.toFixed(i === 0 || n >= 100 ? 0 : 1)} ${units[i]}`;
};

export const whole = (n: number) => new Intl.NumberFormat("en-IN").format(Math.round(n));

export const dateTime = (at: string | number) =>
  new Date(at).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

export const day = (at: string | number) =>
  new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

// The part of the key the person chose, without the prefix for business and user.
export const shortKey = (key: string) => key.replace(/^(?:[up]\d+|b\d+u\d+):/, "");

// "2026-12-25" to the first moment of that day here, or of the day after.
export function startOfDay(date: string, plusDays = 0): string | null {
  const [y, m, d] = date.split("-").map(Number);
  const at = new Date(y!, m! - 1, d! + plusDays); // also right on days with 23 or 25 hours
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(at.getTime()) ? at.toISOString() : null;
}

// What an event means, for someone who has never seen this project.
export function explain(
  { type, data: d }: Pick<JobEvent, "type" | "data">,
  kind: JobType = "refund",
): { title: string; detail?: string } {
  const k = KINDS[kind];
  switch (type) {
    case "CREATED":
      return { title: `${k.name} accepted`, detail: "Lognity saved it before it answered." };
    case "RUNNING":
      return {
        title:
          d.attempt > 1
            ? `Asked the ${k.service} again (try ${d.attempt})`
            : `Asked the ${k.service} to ${k.act}`,
      };
    case "UNKNOWN":
      return {
        title: "No clear answer",
        detail: `${cause(d.error, kind)}. ${k.maybe}, so Lognity asks before it tries again.`,
      };
    case "RECONCILING":
      return { title: `Asked if ${k.ifDone}` };
    case "RETRY_WAIT":
      return {
        title: "It did not work yet",
        detail: `${cause(d.error, kind)}. Lognity tries again at ${clock(d.next_run_ms)}.`,
      };
    case "RECOVERED":
      return {
        title: "The server stopped and came back",
        detail: `Lognity does not know if ${k.ifDone}, so it asks first.`,
      };
    case "DONE":
      return {
        title: k.done,
        detail: d.by_lookup ? `It turned out that ${k.ifDone}, so nothing was done twice.` : undefined,
      };
    case "DEAD":
      return { title: "Lognity stopped trying", detail: `${cause(d.error, kind)}.` };
    case "REQUEUED":
      return {
        title: "Somebody pressed Retry",
        detail: `By ${d.by}. It is still the same ${k.name.toLowerCase()}.`,
      };
    case "CANCELLED":
      return { title: "Cancelled", detail: `By ${d.by}, before anything happened.` };
    case "PAUSED":
      return { title: "Lognity was paused", detail: `By ${d.by}` };
    case "RESUMED":
      return { title: "Lognity was resumed", detail: `By ${d.by}` };
    case "SETTINGS":
      return { title: "Settings changed", detail: `By ${d.by}` };
    default:
      return { title: type };
  }
}

// The last n days in this computer's time zone, oldest first, such as 2026-12-25.
export const lastDays = (n: number, now = new Date()): string[] =>
  Array.from({ length: n }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (n - 1 - i));
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, "0")).join("-");
  });
