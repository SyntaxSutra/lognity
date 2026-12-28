import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function Banner({
  icon: Icon,
  tone,
  ink,
  title,
  children,
}: {
  icon: LucideIcon;
  tone: string;
  ink: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div role="status" className={`mb-6 flex gap-3 rounded-md border px-4 py-3 ${tone}`}>
      <Icon className={`mt-0.5 size-5 shrink-0 ${ink}`} aria-hidden />
      <div>
        <p className={`font-semibold tabular-nums ${ink}`}>{title}</p>
        <div className="text-sm text-soft">{children}</div>
      </div>
    </div>
  );
}
