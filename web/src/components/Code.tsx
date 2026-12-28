import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copied");
  } catch {
    toast.error("The browser did not allow copying. Select the text instead.");
  }
}

export function CopyButton({
  text,
  label = "Copy",
  className = "",
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [done, setDone] = useState(false);
  const Icon = done ? Check : Copy;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`grid size-8 shrink-0 place-items-center rounded-md ${className}`}
      onClick={() =>
        void copyText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        })
      }
    >
      <Icon key={String(done)} className={`size-4 ${done ? "anim-pop" : ""}`} />
    </button>
  );
}

export function Code({ code, title }: { code: string; title?: string }) {
  return (
    <div className="overflow-hidden rounded-md bg-pine-deep text-birch">
      <div className="flex items-center justify-between border-b border-birch/15 py-1 pr-1 pl-4">
        <span className="font-mono text-xs text-birch/70">{title}</span>
        <CopyButton
          text={code}
          label="Copy the code"
          className="text-birch/70 hover:bg-birch/10 hover:text-birch"
        />
      </div>
      <pre tabIndex={0} className="overflow-x-auto p-4 font-mono text-[0.8125rem] leading-relaxed">
        <code>
          {code.split("\n").map((line, i) => (
            <span key={i} className={/^\s*(\/\/|#)/.test(line) ? "text-birch/60" : undefined}>
              {line}
              {"\n"}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

export function CodeTabs({ tabs }: { tabs: { name: string; code: string }[] }) {
  const [picked, pick] = useState(0);
  return (
    <div>
      <div role="group" aria-label="Language" className="relative mb-2 flex flex-wrap gap-1">
        {tabs.map((t, i) => (
          <button
            key={t.name}
            type="button"
            aria-pressed={i === picked}
            onClick={() => pick(i)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium ${i === picked ? "bg-ink text-bg" : "text-soft hover:bg-raised"}`}
          >
            {t.name}
          </button>
        ))}
      </div>
      <Code code={tabs[picked]!.code} title={tabs[picked]!.name} />
    </div>
  );
}
