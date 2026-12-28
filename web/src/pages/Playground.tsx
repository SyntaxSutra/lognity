import { Copy, CopyPlus, Pencil, RotateCcw, Send, Sparkles } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Route, type RouteHandle } from "../components/Route";
import { Counter } from "../components/Counter";
import { Button, Card, CardTitle, Empty, Field, inputClass, Mono, PageTitle } from "../components/ui";
import { businessHeader, ApiError, newKey, type Payment } from "../lib/api";
import { money, parseAmount, shortKey } from "../lib/format";
import { useCan, useGet } from "../lib/hooks";

interface Reply {
  n: number;
  status: number;
  label: string;
  text: string;
  ms: number;
}
const LOOKS: Record<string, string> = {
  Created: "bg-ok/15 text-ok-ink",
  Existing: "bg-accent/15 text-accent-ink",
  Conflict: "bg-bad/15 text-bad-ink",
  Failed: "bg-warn/15 text-warn-ink",
};

// Sends once and reports the raw status, unlike sendJob(), which retries.
async function sendOnce(key: string, amount_cents: number): Promise<Omit<Reply, "n">> {
  const started = performance.now();
  try {
    const res = await fetch("/api/jobs", {
      method: "POST",
      headers: { ...businessHeader(), "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify({
        type: "refund",
        order_id: "PLAYGROUND",
        amount_cents,
        currency: "INR",
        note: "Idempotency playground",
      }),
    });
    const body = await res.json().catch(() => ({}));
    const ms = performance.now() - started;
    if (res.status === 201) return { status: 201, label: "Created", text: `New refund ${body.id}`, ms };
    if (res.status === 200)
      return { status: 200, label: "Existing", text: `Same refund ${body.id}, nothing new`, ms };
    return {
      status: res.status,
      label: res.status === 409 ? "Conflict" : "Failed",
      text: body.error ?? new ApiError(res.status, "").message,
      ms,
    };
  } catch {
    return { status: 0, label: "Failed", text: "No answer", ms: performance.now() - started };
  }
}

const Figure = ({ n, text, good = false }: { n: number; text: string; good?: boolean }) => (
  <span>
    <span className={`display block text-4xl font-medium tabular-nums ${good ? "text-ok-ink" : ""}`}>
      <Counter value={n} />
    </span>{" "}
    <span className="text-sm text-soft">{text}</span>
  </span>
);

export function Playground() {
  const canSend = useCan("operator");
  const client = useQueryClient();
  const [key, setKey] = useState(() => `play-${newKey()}`);
  const [amount, setAmount] = useState("250.00");
  const [replies, setReplies] = useState<Reply[]>([]);
  const [busy, setBusy] = useState(false);
  const route = useRef<RouteHandle>(null);
  const cents = parseAmount(amount);
  const ledger =
    useGet<{ payments: Payment[] }>(replies.length ? `/ledger?q=${encodeURIComponent(key)}` : null).data
      ?.payments ?? [];

  const send = async (amounts: number[]) => {
    setBusy(true);
    const got = await Promise.all(amounts.map((a) => sendOnce(key, a)));
    // Only what the server really answered: a coin flies on if it said "created".
    const answered = got.filter((r) => r.status);
    route.current?.burst(
      answered.length,
      answered.some((r) => r.status === 201),
    );
    setReplies((old) => [...got.map((r, i) => ({ ...r, n: old.length + i + 1 })).reverse(), ...old]);
    setBusy(false);
    void client.invalidateQueries();
  };
  const reset = () => {
    setKey(`play-${newKey()}`);
    setReplies([]);
  };
  const off = !canSend || busy || cents === null || key.length < 8;

  return (
    <>
      <PageTitle
        title="Same key twice"
        note="A key names one refund. Send it as often as you like: the first request creates the refund, every other one finds it."
      >
        <Button icon={RotateCcw} onClick={reset}>
          New key
        </Button>
      </PageTitle>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,22rem)_1fr]">
        <Card className="space-y-4 self-start p-5">
          <Field label="Idempotency key">
            <span className="flex gap-2">
              <input
                className={`${inputClass} font-mono text-xs`}
                value={key}
                maxLength={100}
                disabled={replies.length > 0}
                onChange={(e) => setKey(e.target.value)}
              />
              <Button
                aria-label="Copy key"
                icon={Copy}
                className="px-2.5"
                onClick={() => void navigator.clipboard?.writeText(key)}
              />
            </span>
          </Field>
          <Field label="Amount (INR)" hint={cents === null ? "Enter an amount such as 250.00" : undefined}>
            <input
              className={inputClass}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <div className="space-y-2">
            <Button
              tone="primary"
              icon={Send}
              className="w-full"
              disabled={off}
              onClick={() => void send([cents!])}
            >
              Send request
            </Button>
            <Button
              icon={CopyPlus}
              className="w-full"
              disabled={off}
              onClick={() => void send(Array(10).fill(cents!))}
            >
              Send 10 at the same time
            </Button>
            <Button
              icon={Pencil}
              className="w-full"
              disabled={off || replies.length === 0}
              onClick={() => void send([cents! + 100])}
            >
              Same key, different amount
            </Button>
          </div>
          {!canSend && <p className="text-sm text-warn-ink">Sending needs the operator role.</p>}
        </Card>

        <div className="min-w-0 space-y-6">
          <Card>
            <div className="p-5">
              <Route
                ref={route}
                at={null}
                bad={false}
                done={false}
                notes={[
                  <Figure
                    key="a"
                    n={replies.length}
                    text={`request${replies.length === 1 ? "" : "s"} sent`}
                  />,
                  <span key="b" className="self-center text-sm text-soft">
                    Lognity knows the key
                  </span>,
                  <Figure
                    key="c"
                    n={ledger.length}
                    text={`payment${ledger.length === 1 ? "" : "s"} in the simulator's record`}
                    good
                  />,
                ]}
              />
            </div>
            {ledger.map((p) => (
              <p key={p.payment_id} className="border-t border-line px-5 py-3 text-sm text-soft">
                <Mono className="text-ink">{p.payment_id}</Mono> for {money(p.amount_cents, p.currency)}, key{" "}
                <Mono className="break-all">{shortKey(p.key)}</Mono>
              </p>
            ))}
          </Card>
          <Card>
            <CardTitle title="Answers" note="Newest first" />
            {replies.length === 0 ? (
              <Empty icon={Sparkles} title="Send the first request">
                Then send it again and compare the two answers.
              </Empty>
            ) : (
              <ul className="max-h-96 overflow-y-auto pb-2">
                {replies.map((r) => (
                  <li
                    key={r.n}
                    className="anim-rise flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-5 py-2.5 text-sm"
                  >
                    <span className="w-6 text-muted tabular-nums">{r.n}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${LOOKS[r.label]}`}>
                      {r.status || "–"} {r.label}
                    </span>
                    <span className="min-w-0 flex-1 break-words text-soft">{r.text}</span>
                    <span className="text-muted tabular-nums">{r.ms.toFixed(0)} ms</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
