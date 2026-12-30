import { CircleCheck, CircleX, Pause, Play, RefreshCw, Skull, UserPlus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Navigate, NavLink, useParams, useSearchParams } from "react-router";
import { CopyButton } from "../components/Code";
import { SecondStep } from "../components/SecondStep";
import { Slide } from "../components/Slide";
import { leaveFor, Mark, signInProblem, type SignIn } from "../components/SignInWith";
import { Confirm, Modal } from "../components/Dialog";
import {
  Button,
  Card,
  CardTitle,
  ErrorText,
  Field,
  inputClass,
  Mono,
  PageTitle,
  RowsSkeleton,
  Td,
  Th,
} from "../components/ui";
import { api, type EngineSettings, type Role, type System } from "../lib/api";
import { dateTime, whole } from "../lib/format";
import { useAction, useCan, useGet, useMe, useStatus } from "../lib/hooks";
import { auditText, patience, type AuditEntry } from "../lib/plain";

const TABS = [
  ["", "Account", "viewer"],
  ["people", "People", "admin"],
  ["server", "Server", "owner"],
  ["audit", "Audit log", "admin"],
] as const;

export function Settings() {
  const { tab = "" } = useParams();
  const admin = useCan("admin");
  const { business, owner } = useMe();
  const mine = TABS.filter(([, , who]) => who === "viewer" || (who === "owner" ? owner : admin));
  if (!mine.some(([id]) => id === tab)) return <Navigate to="/app/settings" replace />;
  return (
    <>
      <PageTitle
        title="Settings"
        note={
          {
            "": "How you log in.",
            people: `Who works for ${business!.name}, and what they may do.`,
            server:
              "All businesses share this server, so only you, the owner, see this part. Changes apply at once and survive a restart.",
            audit: `Who did what in ${business!.name}, newest first.`,
          }[tab]!
        }
      />
      <nav aria-label="Settings" className="relative mb-6 flex gap-1 overflow-x-auto border-b border-line">
        {mine.map(([id, name]) => (
          <NavLink
            key={id}
            end
            to={`/app/settings${id && `/${id}`}`}
            className={({ isActive }) =>
              `px-3 py-2.5 font-medium whitespace-nowrap -outline-offset-2 transition-colors ${isActive ? "text-ink" : "text-soft hover:text-ink"}`
            }
          >
            {name}
          </NavLink>
        ))}
        <Slide className="bottom-0 h-0.5 bg-ink" />
      </nav>
      {tab === "" && (
        <div className="page">
          <Account />
        </div>
      )}
      {tab === "people" && (
        <div className="page">
          <Users />
        </div>
      )}
      {tab === "server" && (
        <div className="page">
          <Server />
        </div>
      )}
      {tab === "audit" && (
        <div className="page">
          <AuditLog />
        </div>
      )}
    </>
  );
}

const Server = () => (
  <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
    <EngineForm />
    <div className="space-y-6">
      <Controls />
      <Doors />
    </div>
  </div>
);

// How people can get in. It is set where the server is started, so this only tells.
function Doors() {
  const { signup, signupPassword, signIn, canEmail } = useMe();
  const names = signIn.map((p) => p.name);
  return (
    <Card>
      <CardTitle title="How people get in" note="Set where Lognity is started. See docs/guides/sign-in.md." />
      <dl className="divide-y divide-line px-5 pb-2 text-sm">
        <div className="flex justify-between gap-6 py-3">
          <dt className="font-medium">Create account</dt>
          <dd className="text-right text-soft">
            {!signup
              ? "Only with an invitation"
              : signupPassword
                ? "Anybody can, with a business of their own"
                : `Anybody with ${names.join(" or ")}, with a business of their own`}
          </dd>
        </div>
        <div className="flex justify-between gap-6 py-3">
          <dt className="font-medium">Log in with</dt>
          <dd className="text-right text-soft">
            {["Password", ...names].join(", ")}
            {!signIn.length && ". Google and GitHub are not set up"}
          </dd>
        </div>
        <div className="flex justify-between gap-6 py-3">
          <dt className="font-medium">Emails</dt>
          <dd className="text-right text-soft">
            {canEmail ? "Invitations and password links are sent" : "Not set up, so links are copied by hand"}
          </dd>
        </div>
      </dl>
    </Card>
  );
}

function Account() {
  const { email, hasPassword } = useMe();
  const [params] = useSearchParams();
  const connected = params.get("connected");
  return (
    <div className="space-y-6">
      {params.has("problem") && <ErrorText>{signInProblem(params)}</ErrorText>}
      {connected && (
        <p role="status" className="flex items-center gap-2 text-sm font-medium text-ok-ink">
          <CircleCheck className="size-4" aria-hidden /> {connected === "google" ? "Google" : "GitHub"} is
          connected. You can log in with it from now on.
        </p>
      )}
      <Card>
        <CardTitle title="Your email" note={email} />
      </Card>
      {hasPassword ? (
        <Password />
      ) : (
        <Card>
          <CardTitle
            title="Your password"
            note="You have none, because you log in with another account. If you want one, ask an admin for a password link."
          />
        </Card>
      )}
      <SecondStep />
      <Connected />
    </div>
  );
}

function Connected() {
  const { signIn, connected, hasPassword } = useMe();
  const [asking, setAsking] = useState<SignIn | null>(null);
  const [password, setPassword] = useState("");
  const connect = useAction((p: SignIn) => leaveFor(p.id, "connect", { password }));
  const remove = useAction((id: string) => api(`/auth/with/${id}`, { method: "DELETE" }), "Disconnected");
  if (!signIn.length && !connected.length) return null;
  return (
    <Card>
      <CardTitle title="Other ways to log in" />
      <ul className="divide-y divide-line px-5 pb-2">
        {signIn.map((p) => {
          const on = connected.includes(p.id);
          return (
            <li key={p.id} className="flex items-center gap-3 py-3">
              <Mark id={p.id} />
              <span className="flex-1 text-sm">
                <span className="block font-medium">{p.name}</span>
                <span className="text-muted">{on ? "Connected" : "Not connected"}</span>
              </span>
              {on ? (
                <Confirm
                  title={`Disconnect ${p.name}?`}
                  action="Disconnect"
                  danger
                  onConfirm={() => remove.mutate(p.id)}
                  trigger={
                    <Button aria-label={`Disconnect ${p.name}`} busy={remove.isPending}>
                      Disconnect
                    </Button>
                  }
                >
                  You can no longer log in with it. You can connect it again later.
                </Confirm>
              ) : (
                <Button
                  aria-label={`Connect ${p.name}`}
                  busy={connect.isPending}
                  onClick={() => {
                    setPassword("");
                    if (hasPassword) setAsking(p);
                    else connect.mutate(p);
                  }}
                >
                  Connect
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <Modal title={`Connect ${asking?.name ?? ""}`} open={!!asking} onOpenChange={() => setAsking(null)}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            connect.mutate(asking!);
          }}
        >
          <Field
            label="Your Lognity password"
            hint="A new way in needs it, so nobody can add one on a computer you left open."
          >
            <input
              type="password"
              required
              autoComplete="current-password"
              className={inputClass}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Button type="submit" tone="primary" className="w-full" busy={connect.isPending}>
            Go to {asking?.name}
          </Button>
        </form>
      </Modal>
    </Card>
  );
}

const FIELDS = [
  { key: "workers", label: "Workers", hint: "Jobs done at the same time", max: 64 },
  { key: "max_failures", label: "Attempts before giving up", hint: "Then it needs attention", max: 100 },
  { key: "backoff_base_ms", label: "First wait (ms)", hint: "It doubles after each failure", max: 3_600_000 },
  {
    key: "backoff_cap_ms",
    label: "Longest wait (ms)",
    hint: "It never waits longer than this",
    max: 86_400_000,
  },
] as const;
type Numbers = Record<(typeof FIELDS)[number]["key"], number>;

function EngineForm() {
  const settings = useGet<System>("/system").data?.stats?.settings;
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const saved = JSON.stringify(settings);
  useEffect(() => {
    setDraft(null);
  }, [saved]);
  const save = useAction(
    (n: Numbers) => api("/admin/settings", { method: "PUT", body: n }),
    "Settings saved",
  );
  const numbers = () =>
    Object.fromEntries(FIELDS.map((f) => [f.key, Number(draft?.[f.key] ?? settings![f.key])])) as Numbers;
  const waits = settings && patience(numbers());
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(numbers());
  };
  return (
    <Card>
      <CardTitle title="Workers and retries" />
      {!settings ? (
        <RowsSkeleton rows={4} />
      ) : (
        <form onSubmit={submit} className="px-5 pb-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {FIELDS.map((f) => (
              <Field key={f.key} label={f.label} hint={f.hint}>
                <input
                  type="number"
                  required
                  min={1}
                  max={f.max}
                  className={inputClass}
                  value={draft?.[f.key] ?? settings[f.key as keyof EngineSettings].toString()}
                  onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
                />
              </Field>
            ))}
          </div>
          {waits && (
            <p className="mt-4 text-sm text-soft">
              If every attempt fails at once, a job is tried for about {waits}. Then it needs attention.
            </p>
          )}
          <Button type="submit" tone="primary" className="mt-5" disabled={!draft} busy={save.isPending}>
            Save settings
          </Button>
        </form>
      )}
    </Card>
  );
}

interface Rebuilt {
  before: { events: number; jobs: number; md5: string };
  after: { events: number; jobs: number; md5: string };
  identical: boolean;
  ms: number;
}

function Controls() {
  const status = useStatus();
  const { demoMode } = useMe();
  const paused = status?.paused ?? false;
  const up = status?.engine.up ?? false;
  const toggle = useAction(
    () => api(`/admin/${paused ? "resume" : "pause"}`, { method: "POST" }),
    paused ? "Engine resumed" : "Engine paused",
  );
  const kill = useAction(
    () => api("/demo/kill", { method: "POST" }),
    "The engine was killed. Watch it come back.",
  );
  const rebuild = useAction(() => api<Rebuilt>("/admin/rebuild", { method: "POST" }));
  const proof = rebuild.data;
  return (
    <Card>
      <CardTitle title="Controls" />
      <div className="divide-y divide-line px-5 pb-2">
        <Control
          title={paused ? "Resume all jobs" : "Pause all jobs"}
          text="While paused, jobs are accepted and saved but not done."
        >
          <Button
            icon={paused ? Play : Pause}
            disabled={!up}
            busy={toggle.isPending}
            onClick={() => toggle.mutate()}
          >
            {paused ? "Resume" : "Pause"}
          </Button>
        </Control>
        <Control
          title="Rebuild the database copy"
          text="Empties the PostgreSQL copy and fills it again from the engine's log. This shows that the log alone is enough."
        >
          <Confirm
            title="Rebuild the copy?"
            action="Rebuild copy"
            onConfirm={() => rebuild.mutate()}
            trigger={
              <Button icon={RefreshCw} disabled={!up} busy={rebuild.isPending}>
                Rebuild
              </Button>
            }
          >
            Lists will be empty for a moment. The engine keeps paying, and accounts and the audit log are not
            touched.
          </Confirm>
        </Control>
        {proof && (
          <div className="py-4 text-sm">
            <p
              className={`flex items-center gap-2 font-medium ${proof.identical ? "text-ok-ink" : "text-bad-ink"}`}
            >
              {proof.identical ? (
                <CircleCheck className="size-4" aria-hidden />
              ) : (
                <CircleX className="size-4" aria-hidden />
              )}
              {proof.identical ? "The new copy is identical" : "The new copy is different"}
            </p>
            <p className="mt-1 text-soft">
              {whole(proof.after.events)} events and {whole(proof.after.jobs)} jobs in {whole(proof.ms)} ms
            </p>
            <p className="mt-1 break-all text-muted">
              Before <Mono>{proof.before.md5}</Mono>
            </p>
            <p className="break-all text-muted">
              After <Mono>{proof.after.md5}</Mono>
            </p>
          </div>
        )}
        {demoMode && (
          <Control
            title="Kill the engine"
            text="Ends the process at a random moment. Docker or the run script starts it again."
          >
            <Confirm
              title="Kill the engine now?"
              action="Kill engine"
              danger
              onConfirm={() => kill.mutate()}
              trigger={
                <Button tone="danger" icon={Skull} disabled={!up} busy={kill.isPending}>
                  Kill
                </Button>
              }
            >
              Payments in progress are interrupted. After the restart the engine asks the simulator about each
              one before it pays.
            </Confirm>
          </Control>
        )}
      </div>
    </Card>
  );
}

const Control = ({ title, text, children }: { title: string; text: string; children: React.ReactNode }) => (
  <div className="flex items-center justify-between gap-6 py-4">
    <div className="text-sm">
      <p className="font-medium">{title}</p>
      <p className="mt-0.5 text-muted">{text}</p>
    </div>
    <div className="shrink-0">{children}</div>
  </div>
);

const ROLE_TEXT: Record<Role, string> = {
  viewer: "Viewer: can look",
  operator: "Operator: can send and retry",
  admin: "Admin: can do everything",
};

function Users() {
  const me = useMe();
  const { data, error } = useGet<{ users: { id: number; email: string; role: Role; created_at: string }[] }>(
    "/admin/users",
  );
  const change = useAction(
    (v: { id: number; role: Role }) =>
      api(`/admin/users/${v.id}/role`, { method: "PUT", body: { role: v.role } }),
    "Role changed",
  );
  return (
    <Card>
      <CardTitle
        title="People"
        note="Invite somebody with a link. It works once, for three days, and only for this business."
      >
        <Invite />
      </CardTitle>
      {error ? (
        <div className="p-5">
          <ErrorText>{error.message}</ErrorText>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <Th>Email</Th>
                <Th>Role</Th>
                <Th>Joined</Th>
                <Th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {data?.users.map((u) => (
                <tr key={u.id} className="border-t border-line">
                  <Td>
                    {u.email}
                    {u.email === me.email && <span className="text-muted"> (you)</span>}
                  </Td>
                  <Td>
                    <select
                      aria-label={`Role of ${u.email}`}
                      className={`${inputClass} min-w-56`}
                      value={u.role}
                      disabled={u.email === me.email || change.isPending}
                      onChange={(e) => change.mutate({ id: u.id, role: e.target.value as Role })}
                    >
                      {(Object.keys(ROLE_TEXT) as Role[]).map((r) => (
                        <option key={r} value={r}>
                          {ROLE_TEXT[r]}
                        </option>
                      ))}
                    </select>
                  </Td>
                  <Td className="whitespace-nowrap text-soft tabular-nums">{dateTime(u.created_at)}</Td>
                  <Td className="text-right whitespace-nowrap">
                    {u.email !== me.email && <UserActions id={u.id} email={u.email} />}
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function LinkBox({ url, note }: { url: string; note: string }) {
  return (
    <div>
      <p className="mb-2 text-sm text-soft">{note}</p>
      <div className="flex items-center gap-1 rounded-md bg-raised p-1.5 pl-3">
        <Mono className="min-w-0 flex-1 break-all">{url}</Mono>
        <CopyButton text={url} label="Copy link" className="hover:bg-card" />
      </div>
    </div>
  );
}
function Invite() {
  const [open, setOpen] = useState(false);
  const { canEmail } = useMe();
  const [role, setRole] = useState<Role>("operator");
  const [email, setEmail] = useState("");
  const make = useAction(() =>
    api<{ url: string; sent: boolean }>("/admin/invites", {
      method: "POST",
      body: { role, ...(email && { email }) },
    }),
  );
  return (
    <>
      <Button
        icon={UserPlus}
        onClick={() => {
          make.reset();
          setEmail("");
          setOpen(true);
        }}
      >
        Invite
      </Button>
      <Modal title="Invite someone" open={open} onOpenChange={setOpen}>
        {make.data ? (
          <LinkBox
            url={make.data.url}
            note={
              make.data.sent
                ? `Sent to ${email}. You can also pass the link on yourself.`
                : `${email ? "The email could not be sent. " : ""}Send this link to one person. It is not shown again.`
            }
          />
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              make.mutate();
            }}
          >
            <Field label="Role">
              <select className={inputClass} value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {(Object.keys(ROLE_TEXT) as Role[]).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_TEXT[r]}
                  </option>
                ))}
              </select>
            </Field>
            {canEmail && (
              <Field
                label="Email (optional)"
                hint="Lognity sends the link there. Leave it empty to send it yourself."
              >
                <input
                  type="email"
                  autoCapitalize="none"
                  className={inputClass}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </Field>
            )}
            <Button type="submit" tone="primary" className="w-full" busy={make.isPending}>
              {email ? "Send the invitation" : "Make the link"}
            </Button>
          </form>
        )}
      </Modal>
    </>
  );
}
function UserActions({ id, email }: { id: number; email: string }) {
  const reset = useAction(() => api<{ url: string }>(`/admin/users/${id}/reset`, { method: "POST" }));
  const remove = useAction(
    () => api(`/admin/users/${id}`, { method: "DELETE" }),
    "Removed from this business",
  );
  return (
    <>
      <Button tone="ghost" busy={reset.isPending} onClick={() => reset.mutate()}>
        Reset password
      </Button>
      <Confirm
        title={`Remove ${email}?`}
        action="Remove"
        danger
        onConfirm={() => remove.mutate()}
        trigger={<Button tone="ghost">Remove</Button>}
      >
        They lose access to this business at once. Their account, and any other business they work for, stay
        as they are.
      </Confirm>
      <Modal title="New password link" open={!!reset.data} onOpenChange={() => reset.reset()}>
        {reset.data && (
          <LinkBox
            url={reset.data.url}
            note={`Send this to ${email}. Whoever opens it can set the password. It also turns off their second step, in case they lost their phone.`}
          />
        )}
      </Modal>
    </>
  );
}
function Password() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const save = useAction(
    () =>
      api("/auth/password", { method: "POST", body: { current, next } }).then(() => {
        setCurrent("");
        setNext("");
      }),
    "Password changed. Other devices are logged out.",
  );
  return (
    <Card>
      <CardTitle title="Your password" />
      <form
        className="grid items-end gap-4 px-5 pb-5 sm:grid-cols-[1fr_1fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Current password">
          <input
            type="password"
            required
            autoComplete="current-password"
            className={inputClass}
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </Field>
        <Field label="New password (10 characters or more)">
          <input
            type="password"
            required
            minLength={10}
            autoComplete="new-password"
            className={inputClass}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </Field>
        <Button type="submit" busy={save.isPending}>
          Change
        </Button>
      </form>
    </Card>
  );
}

function AuditLog() {
  const { data } = useGet<{ entries: (AuditEntry & { id: number; at: string; email: string })[] }>(
    "/admin/audit",
  );
  if (!data) return <RowsSkeleton />;
  return (
    <Card>
      {data.entries.length === 0 && (
        <p className="p-5 text-sm text-muted">
          Nothing yet. Retries, crashes and changes to settings are recorded here.
        </p>
      )}
      <div className="max-h-[70dvh] overflow-auto" tabIndex={0} role="region" aria-label="Audit log">
        <table className="w-full text-left text-sm">
          <thead className="sr-only">
            <tr>
              <Th>When</Th>
              <Th>Who</Th>
              <Th>What</Th>
            </tr>
          </thead>
          <tbody>
            {data.entries.map((e) => (
              <tr key={e.id} className="border-t border-line align-top first:border-t-0">
                <Td className="whitespace-nowrap text-soft tabular-nums">{dateTime(e.at)}</Td>
                <Td>{e.email}</Td>
                <Td className="min-w-64 break-words">{auditText(e)}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
