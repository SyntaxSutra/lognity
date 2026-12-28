import { CloudOff, Clock, Gauge, Landmark, MailX, Shuffle, Sun, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Card, CardTitle, ErrorText, PageTitle, RowsSkeleton } from "../components/ui";
import { api, type Behaviour, type Payment } from "../lib/api";
import { useAction, useGet, useMe } from "../lib/hooks";
import { whole } from "../lib/format";

const NORMAL: Behaviour = {
  available: true,
  latency_ms: 0,
  fail_percent: 0,
  delay_percent: 0,
  drop_percent: 0,
};
const PRESETS: { title: string; text: string; icon: LucideIcon; set: Partial<Behaviour> }[] = [
  { title: "Normal", text: "Pays at once", icon: Sun, set: {} },
  { title: "Slow", text: "Each answer takes 400 ms", icon: Clock, set: { latency_ms: 400 } },
  { title: "Unreliable", text: "Refuses 4 of 10 calls", icon: Shuffle, set: { fail_percent: 40 } },
  { title: "Times out", text: "Half the answers come too late", icon: Gauge, set: { delay_percent: 50 } },
  {
    title: "Loses replies",
    text: "Pays, then half the answers vanish",
    icon: MailX,
    set: { drop_percent: 50 },
  },
  { title: "Offline", text: "Refuses every call", icon: CloudOff, set: { available: false } },
];
const SLIDERS = [
  { key: "latency_ms", label: "Extra time per answer", unit: " ms", max: 2000, step: 50 },
  { key: "fail_percent", label: "Refused calls", unit: "%", max: 100, step: 5 },
  { key: "delay_percent", label: "Answers that come too late", unit: "%", max: 100, step: 5 },
  { key: "drop_percent", label: "Payments whose reply is lost", unit: "%", max: 100, step: 5 },
] as const;
const same = (a: Behaviour, b: Behaviour) =>
  (Object.keys(NORMAL) as (keyof Behaviour)[]).every((k) => a[k] === b[k]);

export function Simulator() {
  const { demoMode, owner } = useMe();
  const allowed = owner && demoMode;
  const { data, error } = useGet<Behaviour>("/provider");
  const ledger = useGet<{ payments: Payment[]; total: number; repeated_calls: number }>("/ledger?q=").data;
  const [draft, setDraft] = useState<Behaviour | null>(null);
  const save = useAction(
    (b: Behaviour) => api("/provider", { method: "PUT", body: b }),
    "The provider changed its behaviour",
  );
  // Someone else may change it too. Their change replaces an unsaved draft.
  const saved = JSON.stringify(data);
  useEffect(() => {
    setDraft(null);
  }, [saved]);
  const now = draft ?? data;
  if (data?.kind && data.kind !== "simulator")
    return (
      <>
        <PageTitle title="Payment company" note="Where refunds are sent." />
        <Card className="max-w-xl p-5">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Landmark className="size-5 text-muted" aria-hidden />{" "}
            <span className="capitalize">{data.kind}</span>
            {data.mode === "test" && (
              <span className="rounded bg-warn/15 px-2 py-0.5 text-xs font-medium text-warn-ink">
                test mode
              </span>
            )}
          </h2>
          <p className={`mt-3 text-sm ${data.available ? "text-ok-ink" : "text-bad-ink"}`}>
            {data.available ? "Connected. The keys work." : `Not working. ${data.error ?? ""}`}
          </p>
          <p className="mt-3 text-sm text-soft">
            Every refund needs the ID of the payment it belongs to. "Paid" means that the company accepted the
            refund. The bank can take some days more, and Payment records show it if that fails.
          </p>
        </Card>
      </>
    );

  if (!owner)
    return (
      <ErrorText>
        Only the owner of this server can open this page, because it affects every business.
      </ErrorText>
    );
  return (
    <>
      <PageTitle
        title="Simulator"
        note="It stands in for a payment company, and no real money moves. Make it misbehave, then send refunds and watch how the engine copes. It affects every refund."
      />
      {error && <ErrorText>{error.message}</ErrorText>}
      {!demoMode && (
        <p className="mb-6 text-sm text-warn-ink">
          You can look but not change anything, because the server does not run in demo mode.
        </p>
      )}
      {!now || !data ? (
        <RowsSkeleton />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.2fr_1fr]">
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">Choose a mood</h2>
            <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
              {PRESETS.map((p) => {
                const value = { ...NORMAL, ...p.set };
                const on = same(value, data);
                return (
                  <button
                    key={p.title}
                    type="button"
                    disabled={!allowed || save.isPending}
                    aria-pressed={on}
                    onClick={() => save.mutate(value)}
                    className={`flex items-center gap-3 rounded-md border p-3 text-left transition-colors disabled:cursor-not-allowed ${on ? "border-accent bg-accent/10" : "border-line hover:border-muted/60"}`}
                  >
                    <p.icon
                      className={`size-5 shrink-0 ${on ? "text-accent-ink" : "text-muted"}`}
                      aria-hidden
                    />
                    <span className="text-sm">
                      <span className="block font-medium">{p.title}</span>
                      <span className="text-muted">{p.text}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </Card>
          <Card className="p-5">
            <h2 className="mb-4 font-semibold">Or mix your own</h2>
            <div className="space-y-4">
              {SLIDERS.map((s) => (
                <label key={s.key} className="block text-sm">
                  <span className="mb-1.5 flex justify-between">
                    <span className="text-soft">{s.label}</span>
                    <span className="font-medium tabular-nums">
                      {now[s.key]}
                      {s.unit}
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={s.max}
                    step={s.step}
                    disabled={!allowed}
                    value={now[s.key]}
                    onChange={(e) => setDraft({ ...now, [s.key]: Number(e.target.value) })}
                    className="w-full accent-accent"
                  />
                </label>
              ))}
            </div>
            <Button
              tone="primary"
              className="mt-5 w-full"
              disabled={!allowed || !draft || same(draft, data)}
              busy={save.isPending}
              onClick={() => draft && save.mutate({ ...draft, available: true })}
            >
              Apply
            </Button>
          </Card>
          <Card className="lg:col-span-2">
            <CardTitle
              title="What the provider remembers"
              note="A repeated key returns the first payment. That is what makes a retry safe."
            />
            <dl className="flex flex-wrap gap-x-12 gap-y-4 px-5 pb-5">
              <div>
                <dt className="flex items-center gap-2 text-sm text-muted">
                  <Landmark className="size-4" aria-hidden /> Payments made
                </dt>
                <dd className="mt-1 text-2xl font-semibold tabular-nums">
                  {ledger ? whole(ledger.total) : "–"}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-muted">Repeated keys caught</dt>
                <dd className="mt-1 text-2xl font-semibold tabular-nums">
                  {ledger ? whole(ledger.repeated_calls) : "–"}
                </dd>
              </div>
            </dl>
          </Card>
        </div>
      )}
    </>
  );
}
