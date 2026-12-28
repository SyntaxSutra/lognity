import { ArrowLeft, ExternalLink, KeyRound, Plus, RotateCw, Send, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Code, CodeTabs, CopyButton } from "../components/Code";
import { Confirm, Modal } from "../components/Dialog";
import {
  Button,
  Card,
  CardTitle,
  Empty,
  ErrorText,
  Field,
  inputClass,
  Mono,
  PageTitle,
  RowsSkeleton,
  Td,
  Th,
} from "../components/ui";
import { api, type Behaviour } from "../lib/api";
import { dateTime, money, parseAmount } from "../lib/format";
import { useAction, useCan, useGet, useMe } from "../lib/hooks";
import { webhookProblem } from "../lib/plain";
import { samples } from "../lib/samples";

interface BusinessInfo {
  id: number;
  name: string;
  brand_color: string;
  allowed_origins: string[];
  daily_limit_cents: number | null;
  disabled_at: string | null;
}

interface Key {
  id: number;
  name: string;
  start: string;
  can_write: boolean;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}
interface Hook {
  id: number;
  url: string;
  secret: string;
}
interface Delivery {
  id: number;
  type: string;
  state: "waiting" | "delivered" | "failed";
  attempts: number;
  next_at: string;
  last_status: number | null;
  last_error: string | null;
  created_at: string;
  body: string;
  url: string;
}
export interface Data {
  business: BusinessInfo;
  keys: Key[];
  webhooks: Hook[];
  deliveries: Delivery[];
  spent: { currency: string; cents: number }[];
}

export function Business() {
  const admin = useCan("admin");
  const { data, error } = useGet<Data>(admin ? "/business" : null);
  if (!admin) return <ErrorText>Only an admin can open this page.</ErrorText>;
  if (error && !data) return <ErrorText>{error.message}</ErrorText>;
  if (!data) return <RowsSkeleton />;
  const p = data.business;
  return (
    <>
      <Link
        to="/app/connect"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-soft hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden /> Connect
      </Link>
      <PageTitle
        title={p.name}
        note={
          p.disabled_at
            ? "Switched off. API keys and refund links do not work."
            : `Refunds and payments in the last 24 hours: ${data.spent.map((s) => money(s.cents, s.currency)).join(", ") || "none"}${p.daily_limit_cents ? ` of ${(p.daily_limit_cents / 100).toLocaleString("en-IN")} per currency` : ""}`
        }
      >
        <Switch p={p} />
      </PageTitle>
      <div className="space-y-6">
        <Keys keys={data.keys} />
        <Webhooks hooks={data.webhooks} deliveries={data.deliveries} />
        <div className="grid gap-6 xl:grid-cols-2">
          <TryLink />
          <Details key={JSON.stringify(p)} p={p} />
        </div>
        <Card>
          <CardTitle title="Add it to the code">
            <Link
              to="/developers"
              className="flex items-center gap-1 text-sm font-medium text-accent-ink hover:underline"
            >
              Full guide <ExternalLink className="size-3.5" aria-hidden />
            </Link>
          </CardTitle>
          <div className="grid gap-6 px-5 pb-5 xl:grid-cols-2">
            <div className="min-w-0">
              <CodeTabs tabs={samples(window.location.origin).create} />
            </div>
            <div className="min-w-0 xl:pt-11">
              <Code title="The widget" code={samples(window.location.origin).widget} />
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}

function Switch({ p }: { p: BusinessInfo }) {
  const flip = useAction(
    () => api(`/business/${p.disabled_at ? "enable" : "disable"}`, { method: "POST" }),
    p.disabled_at ? "Switched on" : "Switched off",
  );
  if (p.disabled_at)
    return (
      <Button tone="primary" busy={flip.isPending} onClick={() => flip.mutate()}>
        Switch on
      </Button>
    );
  return (
    <Confirm
      title={`Switch off ${p.name}?`}
      action="Switch off"
      danger
      onConfirm={() => flip.mutate()}
      trigger={<Button busy={flip.isPending}>Switch off</Button>}
    >
      API keys and refund links stop working at once. Jobs that were already sent are still done. You can
      switch it on again.
    </Confirm>
  );
}

function Keys({ keys }: { keys: Key[] }) {
  const [adding, setAdding] = useState(false);
  const revoke = useAction((k: number) => api(`/business/keys/${k}`, { method: "DELETE" }), "Key revoked");
  return (
    <Card>
      <CardTitle title="API keys" note="To change a key, make a new one, use it, then revoke the old one.">
        <Button icon={Plus} onClick={() => setAdding(true)}>
          New key
        </Button>
      </CardTitle>
      {keys.length === 0 ? (
        <Empty icon={KeyRound} title="No keys">
          Without a key, your app cannot call.
        </Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Starts with</Th>
                <Th>May</Th>
                <Th>Last used</Th>
                <Th aria-label="Revoke" />
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id} className={`border-t border-line ${k.revoked_at ? "text-muted" : ""}`}>
                  <Td className="font-medium">{k.name}</Td>
                  <Td>
                    <Mono>{k.start}…</Mono>
                  </Td>
                  <Td className="whitespace-nowrap">{k.can_write ? "send and read" : "read only"}</Td>
                  <Td className="whitespace-nowrap tabular-nums">
                    {k.last_used_at ? dateTime(k.last_used_at) : "never"}
                  </Td>
                  <Td className="text-right">
                    {k.revoked_at ? (
                      "revoked"
                    ) : (
                      <Confirm
                        title={`Revoke “${k.name}”?`}
                        action="Revoke key"
                        danger
                        onConfirm={() => revoke.mutate(k.id)}
                        trigger={<Button tone="ghost">Revoke</Button>}
                      >
                        Calls with this key are refused from now on. This cannot be undone.
                      </Confirm>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Modal title="New key" open={adding} onOpenChange={setAdding}>
        <KeyForm done={() => setAdding(false)} />
      </Modal>
    </Card>
  );
}
function KeyForm({ done }: { done: () => void }) {
  const [name, setName] = useState("");
  const [write, setWrite] = useState(true);
  const add = useAction(() =>
    api<{ key: string }>("/business/keys", { method: "POST", body: { name, can_write: write } }),
  );
  if (add.data)
    return (
      <div className="space-y-4">
        <NewKey secret={add.data.key} />
        <Button tone="primary" className="w-full" onClick={done}>
          I have saved it
        </Button>
      </div>
    );
  return (
    <form
      className="space-y-4"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        add.mutate();
      }}
    >
      <Field label="Name">
        <input
          required
          maxLength={60}
          autoFocus
          className={inputClass}
          placeholder="Production server"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <label className="flex items-center gap-2.5 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-accent"
          checked={write}
          onChange={(e) => setWrite(e.target.checked)}
        />{" "}
        May send jobs, not only read them
      </label>
      <Button type="submit" tone="primary" className="w-full" busy={add.isPending}>
        Make key
      </Button>
    </form>
  );
}

const LOOK = {
  delivered: "bg-ok/15 text-ok-ink",
  waiting: "bg-warn/15 text-warn-ink",
  failed: "bg-bad/15 text-bad-ink",
};
function Webhooks({ hooks, deliveries }: { hooks: Hook[]; deliveries: Delivery[] }) {
  const { localWebhooks } = useMe();
  const [url, setUrl] = useState("");
  const [open, setOpen] = useState<Delivery | null>(null);
  const base = "/business/webhooks";
  const add = useAction(
    () => api(base, { method: "POST", body: { url } }).then(() => setUrl("")),
    "Webhook added",
  );
  const test = useAction(
    (h: number) => api(`${base}/${h}/test`, { method: "POST" }),
    "Test sent. See the messages below.",
  );
  const secret = useAction(
    (h: number) => api(`${base}/${h}/new-secret`, { method: "POST" }),
    "New secret made",
  );
  const remove = useAction((h: number) => api(`${base}/${h}`, { method: "DELETE" }), "Webhook removed");
  const resend = useAction(
    (d: number) => api(`/business/deliveries/${d}/resend`, { method: "POST" }),
    "Sending again",
  );
  return (
    <Card>
      <CardTitle
        title="Webhooks"
        note="Lognity tells these addresses when a job is created, done, cancelled or stuck."
      />
      <ul>
        {hooks.map((h) => (
          <li key={h.id} className="border-t border-line px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Mono className="min-w-0 font-medium break-all">{h.url}</Mono>
              <span className="flex gap-1">
                <Button tone="ghost" icon={Send} onClick={() => test.mutate(h.id)}>
                  Test
                </Button>
                <Confirm
                  title="Make a new secret?"
                  action="Make new secret"
                  onConfirm={() => secret.mutate(h.id)}
                  trigger={
                    <Button tone="ghost" icon={RotateCw}>
                      New secret
                    </Button>
                  }
                >
                  Messages are signed with the new secret at once, so your server must learn it too. Messages
                  it refuses until then are sent again.
                </Confirm>
                <Confirm
                  title="Remove this webhook?"
                  action="Remove"
                  danger
                  onConfirm={() => remove.mutate(h.id)}
                  trigger={<Button tone="ghost" icon={Trash2} aria-label="Remove webhook" />}
                >
                  Messages still waiting for {h.url} are dropped.
                </Confirm>
              </span>
            </div>
            <details className="mt-1 text-sm">
              <summary className="w-fit text-muted hover:text-ink">Signing secret</summary>
              <span className="mt-1 flex items-center gap-1">
                <Mono className="break-all">{h.secret}</Mono>
                <CopyButton text={h.secret} label="Copy secret" className="text-muted hover:bg-raised" />
              </span>
            </details>
          </li>
        ))}
      </ul>
      <form
        className="flex flex-wrap gap-2 border-t border-line px-5 py-4"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <input
          required
          type="url"
          aria-label="Address for a new webhook"
          placeholder={localWebhooks ? "http://localhost:4000/lognity" : "https://shop.example/lognity"}
          className={`${inputClass} min-w-0 flex-1 basis-60`}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <Button type="submit" icon={Plus} busy={add.isPending}>
          Add webhook
        </Button>
      </form>
      {deliveries.length > 0 && (
        <div
          className="max-h-96 overflow-auto border-t border-line"
          tabIndex={0}
          role="region"
          aria-label="Webhook messages"
        >
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <Th>Message</Th>
                <Th>Result</Th>
                <Th>Tries</Th>
                <Th>Created</Th>
                <Th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {deliveries.map((d) => (
                <tr key={d.id} className="border-t border-line">
                  <Td>
                    <button type="button" className="hover:underline" onClick={() => setOpen(d)}>
                      <Mono>{d.type}</Mono>
                    </button>
                  </Td>
                  <Td>
                    <span className={`rounded-sm px-2 py-0.5 text-xs font-semibold ${LOOK[d.state]}`}>
                      {d.state}
                    </span>
                    {d.last_error && (
                      <span className="ml-2 text-soft" title={d.last_error}>
                        {webhookProblem(d.last_error)!.what} {webhookProblem(d.last_error)!.next}
                        {d.state === "waiting" && ` Next try ${dateTime(d.next_at)}.`}
                      </span>
                    )}
                  </Td>
                  <Td className="tabular-nums">{d.attempts}</Td>
                  <Td className="whitespace-nowrap tabular-nums">{dateTime(d.created_at)}</Td>
                  <Td className="text-right">
                    <Button tone="ghost" onClick={() => resend.mutate(d.id)}>
                      Send again
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Modal
        title={open?.type ?? ""}
        note={open?.url}
        open={open !== null}
        onOpenChange={(o) => !o && setOpen(null)}
      >
        {open && <Code title="Body" code={JSON.stringify(JSON.parse(open.body), null, 2)} />}
      </Modal>
    </Card>
  );
}

function TryLink() {
  const [order, setOrder] = useState(() => `TEST-${Math.floor(1000 + Math.random() * 9000)}`);
  const [amount, setAmount] = useState("499.00");
  const [payment, setPayment] = useState("");
  const razorpay = useGet<Behaviour>("/provider").data?.kind === "razorpay";
  const make = useAction(() => {
    const cents = parseAmount(amount);
    if (cents === null) throw new Error("Enter an amount such as 499.00");
    return api<{ url: string }>("/business/links", {
      method: "POST",
      body: {
        order_id: order,
        amount_cents: cents,
        currency: "INR",
        ...(razorpay && { payment_reference: payment }),
      },
    });
  });
  return (
    <Card>
      <CardTitle
        title="Make a refund link"
        note="A page where one customer claims one refund. Send it by email or put it in the widget."
      />
      <form
        className="px-5 pb-5"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          make.mutate();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Order">
            <input
              required
              maxLength={64}
              className={inputClass}
              value={order}
              onChange={(e) => setOrder(e.target.value)}
            />
          </Field>
          <Field label="Amount (INR)">
            <input
              required
              inputMode="decimal"
              className={inputClass}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          {razorpay && (
            <Field label="Razorpay payment ID">
              <input
                required
                placeholder="pay_..."
                pattern="pay_[A-Za-z0-9]{6,40}"
                title="It starts with pay_"
                className={inputClass}
                value={payment}
                onChange={(e) => setPayment(e.target.value.trim())}
              />
            </Field>
          )}
        </div>
        <Button type="submit" className="mt-4" busy={make.isPending}>
          Make link
        </Button>
        {make.data && (
          <div className="mt-4 flex items-center gap-2 rounded-md bg-raised p-2 pl-3 text-sm">
            <a
              href={make.data.url}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 flex-1 truncate font-medium text-accent-ink underline"
            >
              {make.data.url}
            </a>
            <CopyButton text={make.data.url} label="Copy link" className="hover:bg-card" />
          </div>
        )}
      </form>
    </Card>
  );
}

const NewKey = ({ secret }: { secret: string }) => (
  <>
    <div className="flex items-center gap-1 rounded-md bg-pine-deep p-1.5 pl-3 text-birch">
      <code className="min-w-0 flex-1 font-mono text-sm break-all">{secret}</code>
      <CopyButton text={secret} label="Copy key" className="hover:bg-birch/10" />
    </div>
    <p className="mt-2 text-sm text-soft">
      Save it now, because it is shown only once. Keep it on your server and never in a web page.
    </p>
  </>
);

function Details({ p }: { p: BusinessInfo }) {
  const [name, setName] = useState(p.name);
  const [color, setColor] = useState(p.brand_color);
  const [sites, setSites] = useState(p.allowed_origins.join("\n"));
  const [limit, setLimit] = useState(p.daily_limit_cents ? String(p.daily_limit_cents / 100) : "");
  const [error, setError] = useState("");
  const save = useAction((body: object) => api("/business", { method: "PUT", body }), "Saved");
  useEffect(() => {
    setError("");
  }, [limit]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const cents = limit.trim() === "" ? null : Math.round(Number(limit) * 100);
    if (cents !== null && !(cents > 0)) return setError("Enter the limit as a number, or leave it empty.");
    save.mutate({
      name,
      brand_color: color,
      daily_limit_cents: cents,
      allowed_origins: sites
        .split(/\s+/)
        .map((s) => s.replace(/\/$/, "").toLowerCase())
        .filter(Boolean),
    });
  };
  return (
    <Card>
      <CardTitle title="Settings" />
      <form onSubmit={submit} className="space-y-4 px-5 pb-5">
        <div className="grid grid-cols-[1fr_auto] gap-3">
          <Field label="Name">
            <input
              required
              maxLength={60}
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Colour">
            <input
              type="color"
              className="h-9 w-16 cursor-pointer rounded-md border border-line bg-card p-1"
              value={color}
              onChange={(e) => setColor(e.target.value)}
            />
          </Field>
        </div>
        <Field
          label="Daily limit"
          hint="Refunds and payments in 24 hours, for each currency. Empty means no limit."
        >
          <input
            inputMode="decimal"
            placeholder="50000"
            className={inputClass}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
          />
        </Field>
        <Field label="Sites that may show the widget" hint="One per line, such as https://shop.example">
          <textarea
            rows={3}
            className={`${inputClass} h-auto py-2 font-mono text-xs`}
            value={sites}
            onChange={(e) => setSites(e.target.value)}
          />
        </Field>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" tone="primary" busy={save.isPending}>
          Save
        </Button>
      </form>
    </Card>
  );
}
