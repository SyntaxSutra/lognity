import { CircleCheck, CircleX, Pause, Play, RefreshCw, Skull, UserPlus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { CopyButton } from "../components/Code";
import { Button, Card, CardTitle, Confirm, ErrorText, Field, inputClass, Modal, Mono, PageTitle, RowsSkeleton, Td, Th } from "../components/ui";
import { api, type EngineSettings, type Role, type System } from "../lib/api";
import { dateTime, whole } from "../lib/format";
import { useAction, useCan, useGet, useMe, useStatus } from "../lib/hooks";

export function Settings() {
  const admin = useCan("admin");
  const { business, owner } = useMe();
  return (
    <>
      <PageTitle title="Settings" note={`Your account and the people of ${business!.name}.`} />
      <div className="space-y-6">
        {admin && <Users />}
        <Password />
        {admin && <AuditLog />}
        {owner && (
          <section aria-labelledby="server">
            <h2 id="server" className="text-2xl font-semibold">The server</h2>
            <p className="mt-1 mb-4 max-w-[65ch] text-soft">All businesses share it, so only you, the owner, see this part. Changes apply at once and survive a restart.</p>
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <EngineForm />
              <Controls />
            </div>
          </section>
        )}
      </div>
    </>
  );
}

const FIELDS = [
  { key: "workers", label: "Workers", hint: "Jobs done at the same time", max: 64 },
  { key: "max_failures", label: "Attempts before giving up", hint: "Then it needs attention", max: 100 },
  { key: "backoff_base_ms", label: "First wait (ms)", hint: "It doubles after each failure", max: 3_600_000 },
  { key: "backoff_cap_ms", label: "Longest wait (ms)", hint: "It never waits longer than this", max: 86_400_000 },
] as const;
type Numbers = Record<(typeof FIELDS)[number]["key"], number>;

function EngineForm() {
  const settings = useGet<System>("/system").data?.stats?.settings;
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const saved = JSON.stringify(settings);
  useEffect(() => { setDraft(null); }, [saved]);
  const save = useAction((n: Numbers) => api("/admin/settings", { method: "PUT", body: n }), "Settings saved");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(Object.fromEntries(FIELDS.map((f) => [f.key, Number(draft?.[f.key] ?? settings![f.key])])) as Numbers);
  };
  return (
    <Card>
      <CardTitle title="Workers and retries" />
      {!settings ? <RowsSkeleton rows={4} /> : (
        <form onSubmit={submit} className="px-5 pb-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {FIELDS.map((f) => (
              <Field key={f.key} label={f.label} hint={f.hint}>
                <input type="number" required min={1} max={f.max} className={inputClass} value={draft?.[f.key] ?? settings[f.key as keyof EngineSettings].toString()} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
              </Field>
            ))}
          </div>
          <Button type="submit" tone="primary" className="mt-5" disabled={!draft} busy={save.isPending}>Save settings</Button>
        </form>
      )}
    </Card>
  );
}

interface Rebuilt { before: { events: number; jobs: number; md5: string }; after: { events: number; jobs: number; md5: string }; identical: boolean; ms: number }

function Controls() {
  const status = useStatus();
  const { demoMode } = useMe();
  const paused = status?.paused ?? false;
  const up = status?.engine.up ?? false;
  const toggle = useAction(() => api(`/admin/${paused ? "resume" : "pause"}`, { method: "POST" }), paused ? "Engine resumed" : "Engine paused");
  const kill = useAction(() => api("/demo/kill", { method: "POST" }), "The engine was killed. Watch it come back.");
  const rebuild = useAction(() => api<Rebuilt>("/admin/rebuild", { method: "POST" }));
  const proof = rebuild.data;
  return (
    <Card>
      <CardTitle title="Controls" />
      <div className="divide-y divide-line px-5 pb-2">
        <Control title={paused ? "Resume all jobs" : "Pause all jobs"} text="While paused, jobs are accepted and saved but not done.">
          <Button icon={paused ? Play : Pause} disabled={!up} busy={toggle.isPending} onClick={() => toggle.mutate()}>{paused ? "Resume" : "Pause"}</Button>
        </Control>
        <Control title="Rebuild the database copy" text="Empties the PostgreSQL copy and fills it again from the engine's log. This shows that the log alone is enough.">
          <Confirm title="Rebuild the copy?" action="Rebuild copy" onConfirm={() => rebuild.mutate()} trigger={<Button icon={RefreshCw} disabled={!up} busy={rebuild.isPending}>Rebuild</Button>}>
            Lists will be empty for a moment. The engine keeps paying, and accounts and the audit log are not touched.
          </Confirm>
        </Control>
        {proof && (
          <div className="py-4 text-sm">
            <p className={`flex items-center gap-2 font-medium ${proof.identical ? "text-ok-ink" : "text-bad-ink"}`}>
              {proof.identical ? <CircleCheck className="size-4" aria-hidden /> : <CircleX className="size-4" aria-hidden />}
              {proof.identical ? "The new copy is identical" : "The new copy is different"}
            </p>
            <p className="mt-1 text-soft">{whole(proof.after.events)} events and {whole(proof.after.jobs)} jobs in {whole(proof.ms)} ms</p>
            <p className="mt-1 break-all text-muted">Before <Mono>{proof.before.md5}</Mono></p>
            <p className="break-all text-muted">After <Mono>{proof.after.md5}</Mono></p>
          </div>
        )}
        {demoMode && (
          <Control title="Kill the engine" text="Ends the process at a random moment. Docker or the run script starts it again.">
            <Confirm title="Kill the engine now?" action="Kill engine" danger onConfirm={() => kill.mutate()} trigger={<Button tone="danger" icon={Skull} disabled={!up} busy={kill.isPending}>Kill</Button>}>
              Payments in progress are interrupted. After the restart the engine asks the provider about each one before it pays.
            </Confirm>
          </Control>
        )}
      </div>
    </Card>
  );
}

const Control = ({ title, text, children }: { title: string; text: string; children: React.ReactNode }) => (
  <div className="flex items-center justify-between gap-6 py-4">
    <div className="text-sm"><p className="font-medium">{title}</p><p className="mt-0.5 text-muted">{text}</p></div>
    <div className="shrink-0">{children}</div>
  </div>
);

const ROLE_TEXT: Record<Role, string> = { viewer: "Viewer: can look", operator: "Operator: can send and retry", admin: "Admin: can do everything" };

function Users() {
  const me = useMe();
  const { data, error } = useGet<{ users: { id: number; email: string; role: Role; created_at: string }[] }>("/admin/users");
  const change = useAction((v: { id: number; role: Role }) => api(`/admin/users/${v.id}/role`, { method: "PUT", body: { role: v.role } }), "Role changed");
  return (
    <Card>
      <CardTitle title="People" note="Invite somebody with a link. It works once, for three days, and only for this business."><Invite /></CardTitle>
      {error ? <div className="p-5"><ErrorText>{error.message}</ErrorText></div> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr><Th>Email</Th><Th>Role</Th><Th>Joined</Th><Th aria-label="Actions" /></tr></thead>
            <tbody>
              {data?.users.map((u) => (
                <tr key={u.id} className="border-t border-line">
                  <Td>{u.email}{u.email === me.email && <span className="text-muted"> (you)</span>}</Td>
                  <Td>
                    <select aria-label={`Role of ${u.email}`} className={`${inputClass} min-w-56`} value={u.role} disabled={u.email === me.email || change.isPending} onChange={(e) => change.mutate({ id: u.id, role: e.target.value as Role })}>
                      {(Object.keys(ROLE_TEXT) as Role[]).map((r) => <option key={r} value={r}>{ROLE_TEXT[r]}</option>)}
                    </select>
                  </Td>
                  <Td className="whitespace-nowrap text-soft tabular-nums">{dateTime(u.created_at)}</Td>
                  <Td className="text-right whitespace-nowrap">{u.email !== me.email && <UserActions id={u.id} email={u.email} />}</Td>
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
      <div className="flex items-center gap-1 rounded-md bg-raised p-1.5 pl-3"><Mono className="min-w-0 flex-1 break-all">{url}</Mono><CopyButton text={url} label="Copy link" className="hover:bg-card" /></div>
    </div>
  );
}
function Invite() {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<Role>("operator");
  const make = useAction(() => api<{ url: string }>("/admin/invites", { method: "POST", body: { role } }));
  return (
    <>
      <Button icon={UserPlus} onClick={() => { make.reset(); setOpen(true); }}>Invite</Button>
      <Modal title="Invite someone" open={open} onOpenChange={setOpen}>
        {make.data ? <LinkBox url={make.data.url} note="Send this link to one person. It is not shown again." /> : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); make.mutate(); }}>
            <Field label="Role"><select className={inputClass} value={role} onChange={(e) => setRole(e.target.value as Role)}>{(Object.keys(ROLE_TEXT) as Role[]).map((r) => <option key={r} value={r}>{ROLE_TEXT[r]}</option>)}</select></Field>
            <Button type="submit" tone="primary" className="w-full" busy={make.isPending}>Make the link</Button>
          </form>
        )}
      </Modal>
    </>
  );
}
function UserActions({ id, email }: { id: number; email: string }) {
  const reset = useAction(() => api<{ url: string }>(`/admin/users/${id}/reset`, { method: "POST" }));
  const remove = useAction(() => api(`/admin/users/${id}`, { method: "DELETE" }), "Removed from this business");
  return (
    <>
      <Button tone="ghost" busy={reset.isPending} onClick={() => reset.mutate()}>Reset password</Button>
      <Confirm title={`Remove ${email}?`} action="Remove" danger onConfirm={() => remove.mutate()} trigger={<Button tone="ghost">Remove</Button>}>They lose access to this business at once. Their account, and any other business they work for, stay as they are.</Confirm>
      <Modal title="New password link" open={!!reset.data} onOpenChange={() => reset.reset()}>{reset.data && <LinkBox url={reset.data.url} note={`Send this to ${email}. Whoever opens it can set the password.`} />}</Modal>
    </>
  );
}
function Password() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const save = useAction(() => api("/auth/password", { method: "POST", body: { current, next } }).then(() => { setCurrent(""); setNext(""); }), "Password changed. Other devices are logged out.");
  return (
    <Card>
      <CardTitle title="Your password" />
      <form className="grid items-end gap-4 px-5 pb-5 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Current password"><input type="password" required autoComplete="current-password" className={inputClass} value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
        <Field label="New password (10 characters or more)"><input type="password" required minLength={10} autoComplete="new-password" className={inputClass} value={next} onChange={(e) => setNext(e.target.value)} /></Field>
        <Button type="submit" busy={save.isPending}>Change</Button>
      </form>
    </Card>
  );
}

const ACTIONS: Record<string, string> = {
  "business.create": "Added a business", "business.change": "Changed the business", "business.enable": "Switched the business on", "business.disable": "Switched the business off",
  "key.create": "Made an API key", "key.revoke": "Revoked an API key", "webhook.create": "Added a webhook", "webhook.remove": "Removed a webhook", "webhook.new_secret": "Changed a webhook secret",
  "user.password": "Changed their password", "user.invite": "Invited someone", "user.reset": "Made a password link", "user.remove": "Removed a person",
  "job.retry": "Retried a job", "job.cancel": "Cancelled a job", "engine.kill": "Killed the engine", "engine.pause": "Paused the engine",
  "engine.resume": "Resumed the engine", "engine.settings": "Changed engine settings", "provider.change": "Changed the provider simulator",
  "copy.rebuild": "Rebuilt the copy", "user.role": "Changed a role", "lab.run": "Ran an experiment",
};

function AuditLog() {
  const { data } = useGet<{ entries: { id: number; at: string; email: string; action: string; target: string | null; detail: object | null }[] }>("/admin/audit");
  return (
    <Card>
      <CardTitle title="Audit log" note="Who did what, newest first" />
      {data?.entries.length === 0 && <p className="px-5 pb-5 text-sm text-muted">Nothing yet. Retries, crashes and changes to settings are recorded here.</p>}
      <div className="max-h-96 overflow-auto" tabIndex={0} role="region" aria-label="Audit log">
        <table className="w-full text-left text-sm">
          <tbody>
            {data?.entries.map((e) => (
              <tr key={e.id} className="border-t border-line align-top">
                <Td className="whitespace-nowrap text-soft tabular-nums">{dateTime(e.at)}</Td>
                <Td>{e.email}</Td>
                <Td className="min-w-52">{ACTIONS[e.action] ?? e.action}{e.target && <Mono className="ml-2 text-soft">{e.target}</Mono>}
                  {e.detail && <Mono className="block text-xs break-all text-muted">{JSON.stringify(e.detail)}</Mono>}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
