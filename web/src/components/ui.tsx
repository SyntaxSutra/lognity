import { AlertTriangle, Ban, Check, Clock, Loader, X, type LucideIcon } from "lucide-react";
import { animate, useReducedMotion } from "motion/react";
import { AlertDialog, Dialog } from "radix-ui";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import type { JobState } from "../lib/api";
import { whole } from "../lib/format";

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
  <section {...props} className={`min-w-0 rounded-md border border-t-2 border-line border-t-ink bg-card ${className}`} />
);

export const CardTitle = ({ title, note, children }: { title: string; note?: string; children?: ReactNode }) => (
  <header className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-3">
    <div>
      <h2 className="text-xl font-semibold">{title}</h2>
      {note && <p className="mt-0.5 max-w-prose text-sm text-muted">{note}</p>}
    </div>
    {children}
  </header>
);

export const PageTitle = ({ title, note, children }: { title: string; note: string; children?: ReactNode }) => (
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
  <span title="A demo, an experiment or sample data. Not counted as work done." className="ml-2 inline-block rounded-sm border border-warn/60 bg-warn/10 px-1.5 align-middle text-xs leading-5 font-medium text-warn-ink">Test</span>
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

export const Empty = ({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) => (
  <div className="flex flex-col items-center px-6 py-14 text-center">
    <span className="mb-3 text-muted">
      <Icon className="size-6" aria-hidden />
    </span>
    <p className="display text-lg font-semibold">{title}</p>
    <div className="mt-1 max-w-sm text-sm text-muted">{children}</div>
  </div>
);

// Counts up to a new value. The real number is there at once for screen readers.
export function Counter({ value, format = whole }: { value: number; format?: (n: number) => string }) {
  const [shown, setShown] = useState(0);
  const last = useRef(0);
  const still = useReducedMotion();
  useEffect(() => {
    const from = last.current;
    last.current = value;
    if (still || from === value) return setShown(value);
    const run = animate(from, value, { duration: 0.6, ease: "easeOut", onUpdate: setShown });
    return () => run.stop();
  }, [value, still]);
  return (
    <>
      <span aria-hidden>{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </>
  );
}

const overlay = "anim-fade fixed inset-0 z-40 bg-black/60";

// Puts the keyboard back where it was when a dialog closes. Radix does that only
// for a dialog with its own trigger button.
export function useFocusBack(open: boolean) {
  const back = useRef<Element | null>(null);
  const was = useRef(false);
  if (open && !was.current) back.current = document.activeElement; // before the dialog takes the focus
  was.current = open;
  return (e: Event) => {
    e.preventDefault();
    if (back.current instanceof HTMLElement) back.current.focus({ preventScroll: true });
  };
}

export function Modal({ title, note, open, onOpenChange, children }: {
  title: string;
  note?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const focusBack = useFocusBack(open);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlay} />
        <Dialog.Content
          onCloseAutoFocus={focusBack}
          {...(!note && { "aria-describedby": undefined })}
          className="anim-rise fixed top-1/2 left-1/2 z-50 max-h-[92dvh] w-[min(28rem,calc(100vw-2rem))] -translate-1/2 overflow-y-auto rounded-md border border-line bg-card p-5 shadow-lg"
        >
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="display text-xl font-semibold">{title}</Dialog.Title>
              {note && <Dialog.Description className="mt-1 text-sm text-muted">{note}</Dialog.Description>}
            </div>
            <CloseButton />
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const CloseButton = () => (
  <Dialog.Close aria-label="Close" className="grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-raised hover:text-ink">
    <X className="size-4" />
  </Dialog.Close>
);

export function Drawer({ title, open, onClose, children }: { title: ReactNode; open: boolean; onClose: () => void; children: ReactNode }) {
  const focusBack = useFocusBack(open);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlay} />
        <Dialog.Content onCloseAutoFocus={focusBack}
          aria-describedby={undefined}
          className="anim-slide fixed inset-y-0 right-0 z-50 flex w-[min(32rem,100vw)] flex-col border-l border-line bg-card shadow-lg"
        >
          <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
            <Dialog.Title className="display text-xl font-semibold">{title}</Dialog.Title>
            <CloseButton />
          </div>
          <div className="flex-1 overflow-y-auto p-5">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Confirm({ trigger, title, children, action, danger = false, onConfirm }: {
  trigger: ReactNode;
  title: string;
  children: ReactNode;
  action: string;
  danger?: boolean;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={overlay} />
        <AlertDialog.Content className="anim-rise fixed top-1/2 left-1/2 z-50 w-[min(26rem,calc(100vw-2rem))] -translate-1/2 rounded-md border border-line bg-card p-5 shadow-lg">
          <AlertDialog.Title className="display text-xl font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-soft">{children}</AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button>Go back</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild onClick={onConfirm}>
              <Button tone={danger ? "danger" : "primary"}>{action}</Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap gap-0.5 rounded-md border border-line bg-bg p-0.5">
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
  <th {...props} className={`px-3 py-2.5 text-sm font-medium whitespace-nowrap text-muted sm:px-5 ${className}`} />
);
export const Td = ({ className = "", ...props }: ComponentProps<"td">) => (
  <td {...props} className={`px-3 py-3 sm:px-5 ${className}`} />
);
export const Mono = ({ className = "", ...props }: ComponentProps<"span">) => (
  <span {...props} className={`font-mono text-[0.8125rem] ${className}`} />
);

// A table without a box: a strong line on top, a thin one under each row.
export const Ledger = ({ className = "", ...props }: ComponentProps<"table">) => (
  <table {...props} className={`w-full border-t-2 border-b border-ink border-b-line text-left text-[0.9375rem] [&_td:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:first-child]:pl-0 [&_th:last-child]:pr-0 ${className}`} />
);
