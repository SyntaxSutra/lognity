import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { Logo } from "../components/Brand";
import { Rings, type Slot } from "../components/Rings";
import { Button, ErrorText, Field, inputClass } from "../components/ui";
import { api, openBusiness, type Me } from "../lib/api";
import { useGet } from "../lib/hooks";

// A made-up trunk for the picture only.
export const SAMPLE: Slot[] = Array.from({ length: 30 }, (_, i) => ({
  paid: Math.round(9 + 8 * Math.sin(i * 0.9) + 6 * Math.sin(i * 2.3 + 1)) + 5,
  trouble: [6, 7, 15, 23].includes(i) ? 2 : 0,
}));

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="grid min-h-dvh lg:grid-cols-[1fr_1.1fr]">
      <section className="flex flex-col px-6 py-8 sm:px-12">
        <Link to="/" className="self-start"><Logo /></Link>
        <div className="mx-auto my-auto w-full max-w-sm py-12">
          <h1 className="text-4xl font-bold tracking-[-0.03em]">{title}</h1>
          {children}
        </div>
      </section>
      <section aria-hidden className="relative hidden overflow-hidden bg-pine lg:block">
        <Rings slots={SAMPLE} label="" tone="birch" animate className="absolute top-1/2 left-1/2 w-[130%] -translate-x-[42%] -translate-y-1/2" />
      </section>
    </main>
  );
}

interface Entered { email: string; password: string; business: string }
function AccountForm({ askEmail, askBusiness = false, newPassword, action, send }: { askEmail: boolean; askBusiness?: boolean; newPassword: boolean; action: string; send: (v: Entered) => Promise<unknown> }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [business, setBusiness] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const client = useQueryClient();
  const navigate = useNavigate();
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await send({ email, password, business });
      client.clear();
      void navigate("/app", { replace: true });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="mt-7 space-y-4">
      {askBusiness && <Field label="Name of your business" hint="Customers see it on refund pages. You can change it later."><input required maxLength={60} autoComplete="organization" placeholder="Kettle & Co" className={`${inputClass} h-11`} value={business} onChange={(e) => setBusiness(e.target.value)} /></Field>}
      {askEmail && <Field label="Email"><input type="email" autoComplete="username" required className={`${inputClass} h-11`} value={email} onChange={(e) => setEmail(e.target.value)} /></Field>}
      <Field label="Password" hint={newPassword ? "At least 10 characters. A few words are easier to remember." : undefined}>
        <input type="password" autoComplete={newPassword ? "new-password" : "current-password"} required minLength={newPassword ? 10 : undefined} className={`${inputClass} h-11`} value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <ErrorText>{error}</ErrorText>
      <Button type="submit" tone="primary" busy={busy} className="h-11 w-full">{action}</Button>
    </form>
  );
}
const post = (path: string, body: object) => api(path, { method: "POST", body });

export function Login() {
  const { data } = useGet<{ needsFirstAccount: boolean }>("/setup");
  if (!data) return <Frame title="Log in"><p className="mt-7 text-soft">One moment</p></Frame>;
  if (data.needsFirstAccount)
    return (
      <Frame title="Set up Lognity">
        <p className="mt-3 text-soft">This is the first account, so you become the owner. Everyone after you needs an invitation.</p>
        <AccountForm askEmail askBusiness newPassword action="Create my account" send={(v) => post("/auth/register", { ...v, setup_code: window.location.hash.slice(1) })} />
      </Frame>
    );
  return (
    <Frame title="Log in">
      <AccountForm askEmail newPassword={false} action="Log in" send={({ email, password }) => post("/auth/login", { email, password })} />
      <p className="mt-6 text-sm text-muted">No account, or lost your password? Ask an admin for a link.</p>
    </Frame>
  );
}

// The secret sits after the # in the address, which browsers never send along.
function useSecret() {
  const [secret] = useState(() => window.location.hash.slice(1));
  return { secret, invite: useGet<{ role: string | null; email: string | null; business: string | null }>(`/invites/${encodeURIComponent(secret || "none")}`) };
}
export function Join() {
  const { secret, invite } = useSecret();
  const me = useGet<Me>("/me").data;
  const [old, setOld] = useState(false);
  const [error, setError] = useState("");
  const accept = async () => {
    const { business } = await api<{ business: number }>("/auth/accept", { method: "POST", body: { invite: secret } });
    openBusiness(business);
  };
  if (invite.error) return <Frame title="Join"><div className="mt-7"><ErrorText>{invite.error.message}</ErrorText></div></Frame>;
  if (!invite.data) return <Frame title="Join"><p className="mt-7 text-soft">One moment</p></Frame>;
  const { business, role } = invite.data;
  return (
    <Frame title={`Join ${business}`}>
      <p className="mt-3 text-soft">You are invited as {role}.</p>
      {me ? (
        <div className="mt-7 space-y-4">
          <ErrorText>{error}</ErrorText>
          <Button tone="primary" className="h-11 w-full" onClick={() => void accept().catch((e: Error) => setError(e.message))}>Join as {me.email}</Button>
        </div>
      ) : (
        <>
          <AccountForm key={String(old)} askEmail newPassword={!old} action={old ? "Log in and join" : "Create account"}
            send={({ email, password }) => old ? post("/auth/login", { email, password }).then(accept) : post("/auth/register", { email, password, invite: secret })} />
          <button type="button" className="mt-5 text-sm font-medium text-accent-ink underline" onClick={() => setOld(!old)}>{old ? "I am new here" : "I already have an account"}</button>
        </>
      )}
    </Frame>
  );
}
export function Reset() {
  const { secret, invite } = useSecret();
  return (
    <Frame title="New password">
      {invite.error ? <div className="mt-7"><ErrorText>{invite.error.message}</ErrorText></div> : invite.data && (
        <>
          <p className="mt-3 text-soft">For {invite.data.email}. You will be logged out everywhere else.</p>
          <AccountForm askEmail={false} newPassword action="Save password" send={({ password }) => post("/auth/reset", { token: secret, password })} />
        </>
      )}
    </Frame>
  );
}
