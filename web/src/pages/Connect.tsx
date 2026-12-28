import { Check, Download, Inbox, KeyRound, Play, Send, Settings2, Trash2 } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { CodeTabs, CopyButton } from "../components/Code";
import { Confirm } from "../components/Dialog";
import { Button, Card, Empty, ErrorText, inputClass, Mono, PageTitle, RowsSkeleton } from "../components/ui";
import { api, newKey } from "../lib/api";
import { clock } from "../lib/format";
import { useAction, useCan, useGet, useMe, useOpenJob } from "../lib/hooks";
import { webhookProblem } from "../lib/plain";
import { quickSamples } from "../lib/samples";
import type { Data } from "./Business";

const INBOX = "inbox:test";
// The server shows a key once. This page remembers it until it is reloaded.
let knownKey: string | undefined;

export function Connect() {
  const admin = useCan("admin");
  const { business } = useMe();
  const { data, error } = useGet<Data>(admin ? "/business" : null);
  const title = (
    <PageTitle
      title="Connect"
      note={`Let the shop or app of ${business!.name} send jobs by itself: refunds, payments, orders and messages. It takes three steps.`}
    >
      {admin && (
        <Link
          to="/app/business"
          className="inline-flex h-9 items-center gap-2 text-sm font-medium text-accent-ink hover:underline"
        >
          <Settings2 className="size-4" aria-hidden /> Name, limits and more
        </Link>
      )}
    </PageTitle>
  );
  if (!admin)
    return (
      <>
        {title}
        <Card>
          <Empty icon={KeyRound} title="Only an admin can connect an app">
            Ask an admin of {business!.name} to do it, or to make you an admin in Settings.
          </Empty>
        </Card>
      </>
    );
  if (error && !data)
    return (
      <>
        {title}
        <ErrorText>{error.message}</ErrorText>
      </>
    );
  if (!data)
    return (
      <>
        {title}
        <RowsSkeleton />
      </>
    );
  if (data.business.disabled_at)
    return (
      <>
        {title}
        <Card>
          <Empty icon={KeyRound} title="This business is switched off">
            Its API keys do not work.{" "}
            <Link to="/app/business" className="font-medium text-accent-ink underline">
              Switch it on again
            </Link>
          </Empty>
        </Card>
      </>
    );
  return (
    <>
      {title}
      <Steps data={data} />
    </>
  );
}

function Step({
  n,
  title,
  done,
  children,
}: {
  n: number;
  title: string;
  done: boolean;
  children: ReactNode;
}) {
  return (
    <li className="grid gap-x-5 gap-y-3 rounded-md border border-line bg-card p-5 sm:grid-cols-[2.25rem_minmax(0,1fr)] sm:p-7">
      <span
        className={`display grid size-9 place-items-center rounded-full font-bold transition-colors duration-500 ${done ? "bg-ok text-white" : "border-2 border-ink"}`}
        aria-hidden
      >
        {done ? <Check className="anim-pop size-5" /> : n}
      </span>
      <div className="min-w-0">
        <h2 className="mb-3 text-xl font-bold tracking-tight sm:mt-1">
          {title}
          {done && <span className="sr-only"> (done)</span>}
        </h2>
        {children}
      </div>
    </li>
  );
}

function Steps({ data }: { data: Data }) {
  const { demoMode } = useMe();
  const [key, setKey] = useState(knownKey);
  const [order] = useState(() => `TEST-${Math.floor(1000 + Math.random() * 9000)}`); // must not change while someone copies
  const fresh = useAction(() =>
    api<{ key: string }>("/business/keys", {
      method: "POST",
      body: { name: `Key ${clock(Date.now())}`, can_write: true },
    }).then((r) => {
      knownKey = r.key;
      setKey(r.key);
    }),
  );
  const keys = data.keys.filter((k) => !k.revoked_at);
  return (
    <ol className="stagger space-y-4">
      <Step n={1} title="Copy your key" done={keys.length > 0}>
        {key ? (
          <>
            <div className="flex items-center gap-1 rounded-md bg-pine-deep p-1.5 pl-3 text-birch">
              <code className="min-w-0 flex-1 font-mono text-sm break-all">{key}</code>
              <CopyButton text={key} label="Copy key" className="hover:bg-birch/10" />
            </div>
            <p className="mt-2 text-sm text-soft">
              Save it now, because it is shown only once. Keep it on your server and never in a web page:
              whoever has it can send jobs.
            </p>
          </>
        ) : (
          <>
            <p className="text-soft">
              {keys.length ? (
                <>
                  You have {keys.length === 1 ? "a key" : `${keys.length} keys`}, the newest starts with{" "}
                  <Mono>{keys[0]!.start}…</Mono> For safety, Lognity cannot show it again.
                </>
              ) : (
                "Your app shows this key with every request, so Lognity knows it is you."
              )}
            </p>
            <Button className="mt-3" icon={KeyRound} busy={fresh.isPending} onClick={() => fresh.mutate()}>
              {keys.length ? "Make a new key" : "Make my key"}
            </Button>
          </>
        )}
      </Step>
      <Step n={2} title="Send a job from your app" done={keys.some((k) => k.last_used_at)}>
        <p className="mb-4 text-soft">
          {key
            ? "Your key is already in the example. Copy it and run it. For another kind of job, change the type."
            : "Replace YOUR_KEY with your key, or make a new one above."}
        </p>
        <CodeTabs tabs={quickSamples(window.location.origin, key ?? "YOUR_KEY", order, demoMode)} />
        <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          <a
            href="/sdk/lognity.hpp"
            download
            className="inline-flex items-center gap-1.5 font-medium text-accent-ink hover:underline"
          >
            <Download className="size-4" aria-hidden /> lognity.hpp for C++
          </a>
          <a
            href="/sdk/lognity.mjs"
            download
            className="inline-flex items-center gap-1.5 font-medium text-accent-ink hover:underline"
          >
            <Download className="size-4" aria-hidden /> lognity.mjs for Node
          </a>
          <a
            href="/sdk/lognity.py"
            download
            className="inline-flex items-center gap-1.5 font-medium text-accent-ink hover:underline"
          >
            <Download className="size-4" aria-hidden /> lognity.py for Python
          </a>
          <Link to="/developers" className="font-medium text-accent-ink hover:underline">
            Quick start on one page
          </Link>
        </p>
        {demoMode && key && <RunIt secret={key} />}
      </Step>
      <Webhook data={data} />
    </ol>
  );
}

function RunIt({ secret }: { secret: string }) {
  const [, openJob] = useOpenJob();
  const send = useAction(async () => {
    const run = newKey();
    const res = await fetch("/v1/jobs", {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
        "idempotency-key": `test-${run}`,
      },
      body: JSON.stringify({
        type: "refund",
        order_id: `TEST-${run.slice(0, 5).toUpperCase()}`,
        amount_cents: 49900,
        currency: "INR",
      }),
    }).catch(() => {
      throw new Error("Lognity did not answer. Check that it is running and try again.");
    });
    const body = await res.json();
    if (!res.ok) throw new Error([body.error, body.next].filter(Boolean).join(". "));
    return body as { id: string; order_id: string };
  });
  return (
    <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-5">
      <Button icon={Play} busy={send.isPending} onClick={() => send.mutate()}>
        Run it for me
      </Button>
      {send.data ? (
        <span role="status" className="flex items-center gap-1.5">
          <Check className="size-4 text-ok-ink" aria-hidden /> It works.{" "}
          <button
            type="button"
            className="font-medium text-accent-ink underline"
            onClick={() => openJob(send.data!.id)}
          >
            See refund {send.data.order_id}
          </button>
        </span>
      ) : (
        <span className="text-sm text-soft">Sends a test refund of ₹499 with your key.</span>
      )}
    </div>
  );
}

function Webhook({ data }: { data: Data }) {
  const { localWebhooks } = useMe();
  const [url, setUrl] = useState("");
  const base = "/business/webhooks";
  const test = useAction((hook: number) => api(`${base}/${hook}/test`, { method: "POST" }));
  const add = useAction(async (address: string) => {
    const { id: hook } = await api<{ id: number }>(base, { method: "POST", body: { url: address } });
    setUrl("");
    await api(`${base}/${hook}/test`, { method: "POST" }); // see at once if it works
  });
  const remove = useAction((hook: number) => api(`${base}/${hook}`, { method: "DELETE" }), "Address removed");
  const NAMES: Record<string, string> = {
    ping: "Test message",
    "job.created": "Job accepted",
    "job.done": "Job done",
    "job.needs_attention": "Job needs attention",
    "job.cancelled": "Job cancelled",
  };
  return (
    <Step n={3} title="Hear when a job is done" done={data.deliveries.some((d) => d.state === "delivered")}>
      <p className="mb-4 text-soft">
        Lognity calls your address when something changes, so your app never has to ask. This is optional.
      </p>
      <ul className="space-y-3">
        {data.webhooks.map((h) => {
          const messages = data.deliveries.filter((d) => d.url === h.url).slice(0, 4);
          const latest = messages[0];
          const bad = webhookProblem(latest?.last_error ?? null);
          return (
            <li key={h.id} className="rounded-md border border-line p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Mono className="min-w-0 font-medium break-all">
                  {h.url === INBOX ? "Test inbox (messages stay here)" : h.url}
                </Mono>
                <span className="flex gap-1">
                  <Button icon={Send} busy={test.isPending} onClick={() => test.mutate(h.id)}>
                    Send a test
                  </Button>
                  <Confirm
                    title="Remove this address?"
                    action="Remove"
                    danger
                    onConfirm={() => remove.mutate(h.id)}
                    trigger={<Button tone="ghost" icon={Trash2} aria-label={`Remove ${h.url}`} />}
                  >
                    It gets no more messages. You can add it again later.
                  </Confirm>
                </span>
              </div>
              <div role="status">
                {bad ? (
                  <p className="mt-3 rounded-md bg-bad/10 p-3 text-sm">
                    <b className="font-semibold text-bad-ink">{bad.what}</b> {bad.next}
                  </p>
                ) : (
                  latest && (
                    <p className="mt-3 flex items-center gap-1.5 text-sm">
                      {latest.state === "delivered" ? (
                        <>
                          <Check className="size-4 text-ok-ink" aria-hidden /> It works. The last message
                          arrived at {clock(latest.created_at)}.
                        </>
                      ) : (
                        "Sending"
                      )}
                    </p>
                  )
                )}
              </div>
              {messages.length > 0 && (
                <ul className="mt-3 divide-y divide-line border-t border-line text-sm">
                  {messages.map((d) => (
                    <li key={d.id}>
                      <details>
                        <summary className="flex justify-between gap-3 py-2">
                          <span className="underline decoration-line underline-offset-4">
                            {NAMES[d.type] ?? d.type}
                          </span>
                          <span className="text-muted tabular-nums">{clock(d.created_at)}</span>
                        </summary>
                        <pre
                          tabIndex={0}
                          className="mb-2 overflow-x-auto rounded-md bg-raised p-3 font-mono text-xs"
                        >
                          {JSON.stringify(JSON.parse(d.body), null, 2)}
                        </pre>
                      </details>
                    </li>
                  ))}
                </ul>
              )}
              {h.url !== INBOX && (
                <details className="mt-3 text-sm">
                  <summary className="w-fit text-soft hover:text-ink">Signing secret</summary>
                  <p className="mt-1 text-soft">
                    Your app uses it to check that a message is really from Lognity.
                  </p>
                  <span className="flex items-center gap-1">
                    <Mono className="break-all">{h.secret}</Mono>
                    <CopyButton text={h.secret} label="Copy secret" className="text-muted hover:bg-raised" />
                  </span>
                </details>
              )}
            </li>
          );
        })}
      </ul>
      <form
        className="mt-4 flex flex-wrap gap-2"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          add.mutate(url.trim());
        }}
      >
        <input
          required
          type="url"
          aria-label="Your webhook address"
          placeholder="https://your-shop.com/lognity"
          className={`${inputClass} min-w-0 flex-1 basis-60`}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <Button type="submit" tone="primary" busy={add.isPending}>
          Add and test
        </Button>
      </form>
      {localWebhooks && (
        <p className="mt-2 text-sm text-muted">
          This Lognity runs on your own computer, so an address such as http://localhost:4000/lognity works
          too. A site on the internet refuses those.
        </p>
      )}
      {!data.webhooks.some((h) => h.url === INBOX) && (
        <Button
          tone="ghost"
          icon={Inbox}
          className="mt-2 -ml-3.5"
          disabled={add.isPending}
          onClick={() => add.mutate(INBOX)}
        >
          No address yet? Use the test inbox
        </Button>
      )}
    </Step>
  );
}
