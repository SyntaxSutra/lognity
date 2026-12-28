import { AlertTriangle, Ban, Check, Clock, Loader, type LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import type { JobState } from "../lib/api";

const TONES = {
  primary: "bg-accent-fill text-white hover:brightness-110",
  danger: "bg-[#b3261e] text-white hover:bg-[#9c1f18]",
  plain: "border border-muted/50 bg-card text-ink hover:border-ink",
  ghost: "text-soft hover:bg-raised hover:text-ink",
};

export function Button({
  tone = "plain",
  icon: Icon,
  busy = false,
  className = "",
  children,
  disabled,
  ...props
}: ComponentProps<"button"> & { tone?: keyof typeof TONES; icon?: LucideIcon; busy?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled || busy}
      className={`inline-flex h-9 items-center justify-center gap-2 rounded-md px-3.5 text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,filter,transform] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45 ${TONES[tone]} ${className}`}
    >
      {busy ? <Loader className="size-4 animate-spin" /> : Icon && <Icon className="size-4" aria-hidden />}
      {children}
    </button>
  );
}

export const Card = ({ className = "", ...props }: ComponentProps<"section">) => (
  <section {...props} className={`min-w-0 rounded-lg border border-line bg-card shadow-card ${className}`} />
);

export const CardTitle = ({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children?: ReactNode;
}) => (
  <header className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-3">
    <div>
      <h2 className="text-xl font-semibold">{title}</h2>
      {note && <p className="mt-0.5 max-w-prose text-sm text-muted">{note}</p>}
    </div>
    {children}
  </header>
);

export const PageTitle = ({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children?: ReactNode;
}) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
    <div>
      <h1 className="text-3xl font-semibold tracking-[-0.015em] sm:text-4xl">{title}</h1>
      <p className="mt-1.5 max-w-[65ch] text-soft">{note}</p>
    </div>
    <div className="flex flex-wrap gap-2">{children}</div>
  </div>
);

export const inputClass =
  "h-9 w-full rounded-md border border-muted/60 bg-card px-3 text-sm text-ink placeholder:text-muted disabled:opacity-50";

export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="block text-sm">
    <span className="mb-1.5 block font-medium text-soft">{label}</span>
    {children}
    {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
  </label>
);

export const ErrorText = ({ children }: { children?: ReactNode }) =>
  children ? (
    <p role="alert" className="flex items-start gap-2 text-sm text-bad-ink">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {children}
    </p>
  ) : null;

// Icon, word and colour together, so that colour is never the only sign.
export const LOOK: Record<JobState, { label: string; icon: LucideIcon; className: string }> = {
  PENDING: { label: "Waiting", icon: Clock, className: "text-soft" },
  RUNNING: { label: "Processing", icon: Loader, className: "text-soft" },
  UNKNOWN: { label: "Processing", icon: Loader, className: "text-soft" },
  RECONCILING: { label: "Processing", icon: Loader, className: "text-soft" },
  RETRY_WAIT: { label: "Waiting", icon: Clock, className: "text-soft" },
  DONE: { label: "Done", icon: Check, className: "text-ok-ink" },
  DEAD: { label: "Needs attention", icon: AlertTriangle, className: "text-bad-ink" },
  CANCELLED: { label: "Cancelled", icon: Ban, className: "text-muted" },
};

export function StateBadge({ state }: { state: JobState }) {
  const { label, icon: Icon, className } = LOOK[state];
  return (
    <span className={`inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap ${className}`}>
      <Icon key={state} className={`size-3.5 ${Icon === Loader ? "animate-spin" : "anim-pop"}`} aria-hidden />
      {label}
    </span>
  );
}

export const TestBadge = () => (
  <span
    title="A demo, an experiment or sample data. Not counted as work done."
    className="ml-2 inline-block rounded-sm border border-warn/60 bg-warn/10 px-1.5 align-middle text-xs leading-5 font-medium text-warn-ink"
  >
    Test
  </span>
);

export const Skeleton = ({ className = "" }: { className?: string }) => (
  <div className={`animate-pulse rounded-md bg-raised ${className}`} />
);

export const RowsSkeleton = ({ rows = 6 }: { rows?: number }) => (
  <div className="space-y-2 p-5" role="status">
    <p className="text-sm text-soft">Loading</p>
    {Array.from({ length: rows }, (_, i) => (
      <Skeleton key={i} className="h-9" />
    ))}
  </div>
);

export const Empty = ({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
}) => (
  <div className="flex flex-col items-center px-6 py-14 text-center">
    <span className="mb-3 text-muted">
      <Icon className="size-6" aria-hidden />
    </span>
    <p className="display text-lg font-semibold">{title}</p>
    <div className="mt-1 max-w-sm text-sm text-muted">{children}</div>
  </div>
);

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex flex-wrap gap-0.5 rounded-md border border-line bg-bg p-0.5"
    >
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={v === value}
          onClick={() => onChange(v)}
          className={`rounded-md px-3 py-1 text-sm ${v === value ? "bg-raised font-medium text-ink" : "text-muted hover:text-ink"}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export const Th = ({ className = "", ...props }: ComponentProps<"th">) => (
  <th
    {...props}
    className={`px-3 py-2.5 text-sm font-medium whitespace-nowrap text-muted sm:px-5 ${className}`}
  />
);
export const Td = ({ className = "", ...props }: ComponentProps<"td">) => (
  <td {...props} className={`px-3 py-3 sm:px-5 ${className}`} />
);
export const Mono = ({ className = "", ...props }: ComponentProps<"span">) => (
  <span {...props} className={`font-mono text-[0.8125rem] ${className}`} />
);

// A table without a box: a strong line on top, a thin one under each row.
export const Ledger = ({ className = "", ...props }: ComponentProps<"table">) => (
  <table
    {...props}
    className={`w-full border-b border-line text-left text-[0.9375rem] [&_td:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:first-child]:pl-0 [&_th:last-child]:pr-0 ${className}`}
  />
);
