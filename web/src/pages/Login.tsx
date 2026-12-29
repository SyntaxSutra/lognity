import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import {
  createContext,
  use,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { Logo } from "../components/Brand";
import { Log3D, type LogHandle } from "../components/Log3D";
import { Slide } from "../components/Slide";
import { CodeInput } from "../components/CodeInput";
import { signInProblem, SignInWith, type SignIn } from "../components/SignInWith";
import { Button, ErrorText, Field, inputClass } from "../components/ui";
import { api, openBusiness, type Me } from "../lib/api";
import { useGet } from "../lib/hooks";

// The form tells the log beside it what happens: a key press, a refusal, a login.
const Log = createContext<RefObject<LogHandle | null>>({ current: null });

function Frame({ title, children }: { title: string; children: ReactNode }) {
  const log = useRef<LogHandle>(null);
  return (
    <Log value={log}>
      <main className="grid min-h-dvh max-lg:grid-rows-[auto_1fr] lg:grid-cols-[1fr_1.15fr]">
        <section className="stagger flex flex-col px-6 py-8 sm:px-12">
          <Link to="/" className="self-start max-lg:hidden">
            <Logo />
          </Link>
          <div className="stagger mx-auto my-auto w-full max-w-sm py-4 lg:py-12">
            <h1 className="text-4xl font-bold tracking-[-0.03em]">{title}</h1>
            {children}
          </div>
        </section>
        <section className="relative overflow-hidden bg-pine text-birch max-lg:order-first max-lg:h-56">
          <div
            aria-hidden
            className="absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,#1b5a44,transparent_62%)]"
          />
          <Log3D
            ref={log}
            className="absolute inset-0 max-lg:left-[38%]"
            flat="absolute top-1/2 left-1/2 w-[130%] -translate-x-1/2 -translate-y-1/2"
          />
          <Link to="/" className="absolute top-6 left-6 lg:hidden">
            <Logo light />
          </Link>
          <p className="display pointer-events-none absolute bottom-10 left-10 max-w-[20ch] text-3xl leading-tight font-semibold max-lg:hidden">
            Every job is written down, and done once.
          </p>
        </section>
      </main>
    </Log>
  );
}

interface Entered {
  email: string;
  password: string;
  business: string;
}
function AccountForm({
  askEmail,
  askBusiness = false,
  newPassword,
  action,
  send,
  then,
}: {
  askEmail: boolean;
  askBusiness?: boolean;
  newPassword: boolean;
  action: string;
  send: (v: Entered) => Promise<unknown>;
  then?: () => Promise<unknown>;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [business, setBusiness] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [needsCode, setNeedsCode] = useState(false);
  const log = use(Log);
  const client = useQueryClient();
  const navigate = useNavigate();
  const typed = (set: (value: string) => void) => (value: string) => {
    set(value);
    log.current?.ripple(0.35);
  };
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const answer = await send({ email, password, business });
      if ((answer as { second?: boolean } | null)?.second) return setNeedsCode(true);
      await then?.();
      log.current?.mood("good");
      await new Promise((r) => setTimeout(r, 450)); // long enough to see the wave
      client.clear();
      void navigate("/app", { replace: true });
    } catch (err) {
      log.current?.refuse();
      setError((err as Error).message);
      setBusy(false);
    }
  }
  if (needsCode) return <CodeForm then={then} />;
  return (
    <form onSubmit={submit} className="stagger mt-7 space-y-4">
      {askBusiness && (
        <Field
          label="Name of your business"
          hint="Customers see it on refund pages. You can change it later."
        >
          <input
            required
            maxLength={60}
            autoComplete="organization"
            placeholder="Kettle & Co"
            className={input}
            value={business}
            onChange={(e) => typed(setBusiness)(e.target.value)}
          />
        </Field>
      )}
      {askEmail && (
        <Field label="Email">
          <input
            type="email"
            autoComplete="username"
            required
            autoCapitalize="none"
            spellCheck={false}
            className={input}
            value={email}
            onChange={(e) => typed(setEmail)(e.target.value)}
          />
        </Field>
      )}
      <PasswordField isNew={newPassword} value={password} onChange={typed(setPassword)} />
      <ErrorText>{error}</ErrorText>
      <Button type="submit" tone="primary" busy={busy} className="group h-12 w-full text-base">
        {action}
        {!busy && (
          <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" aria-hidden />
        )}
      </Button>
    </form>
  );
}
const input = `${inputClass} h-12`;

// The second half of a login, for people who turned it on.
function CodeForm({ then }: { then?: () => Promise<unknown> }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const log = use(Log);
  const client = useQueryClient();
  const navigate = useNavigate();
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await post("/auth/second", { code });
      await then?.();
      log.current?.mood("good");
      await new Promise((r) => setTimeout(r, 450));
      client.clear();
      void navigate("/app", { replace: true });
    } catch (err) {
      log.current?.refuse();
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="mt-7 space-y-4">
      <p className="text-soft" role="status">
        One more step. Open the app on your phone that makes your codes.
      </p>
      <CodeInput
        value={code}
        onChange={(v) => {
          setCode(v);
          log.current?.ripple(0.35);
        }}
        className="h-12 text-lg"
      />
      <ErrorText>{error}</ErrorText>
      <Button type="submit" tone="primary" busy={busy} className="h-12 w-full text-base">
        Log in
      </Button>
      <p className="text-sm text-muted">
        Lost your phone and your recovery codes? Ask an admin for a password link.{" "}
        <a href="/login" className="font-medium text-accent-ink underline">
          Start again
        </a>
      </p>
    </form>
  );
}

const LONG_ENOUGH = 10; // the server checks it too
function PasswordField({
  isNew,
  value,
  onChange,
}: {
  isNew: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const watchCaps = (e: KeyboardEvent) => setCaps(e.getModifierState("CapsLock"));
  const missing = LONG_ENOUGH - value.length;
  return (
    <div>
      <div className="relative">
        <Field label="Password">
          <input
            type={shown ? "text" : "password"}
            autoComplete={isNew ? "new-password" : "current-password"}
            required
            minLength={isNew ? LONG_ENOUGH : undefined}
            autoCapitalize="none"
            spellCheck={false}
            aria-describedby="password-help"
            className={`${input} pr-12`}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={watchCaps}
            onKeyUp={watchCaps}
            onBlur={() => setCaps(false)}
          />
        </Field>
        <button
          type="button"
          aria-label={shown ? "Hide what you typed" : "Show what you typed"}
          onClick={() => setShown(!shown)}
          className="absolute right-0 bottom-0 grid size-12 place-items-center rounded-md text-muted hover:text-ink"
        >
          {shown ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
        </button>
      </div>
      {isNew && (
        <div aria-hidden className="mt-2 h-0.5 bg-line">
          <div
            className="h-full origin-left bg-ok transition-transform duration-300"
            style={{ transform: `scaleX(${Math.min(1, value.length / LONG_ENOUGH)})` }}
          />
        </div>
      )}
      <p id="password-help" className="mt-1.5 text-xs text-muted">
        {isNew &&
          (!value
            ? "At least 10 characters. A few words are easier to remember."
            : missing > 0
              ? `${missing} more ${missing === 1 ? "character" : "characters"}`
              : "Long enough")}
        {caps && <span className="block font-medium text-bad-ink">Caps Lock is on.</span>}
      </p>
    </div>
  );
}
const post = (path: string, body: object) => api(path, { method: "POST", body });

export interface Setup {
  needsFirstAccount: boolean;
  signup: boolean;
  signupPassword: boolean;
  email: boolean;
  contact?: string; // whom to ask about personal data
  signIn: SignIn[];
}

// Log in and Create account are two pages, so that each has its own address.
function Switch({ isNew }: { isNew: boolean }) {
  const look = (on: boolean) =>
    `relative z-10 flex-1 rounded-sm py-2 text-center text-sm font-medium transition-colors ${on ? "text-ink" : "text-soft hover:text-ink"}`;
  return (
    <nav aria-label="Account" className="relative mt-6 flex gap-1 rounded-md bg-raised p-1">
      <Link to="/login" aria-current={isNew ? undefined : "page"} className={look(!isNew)}>
        Log in
      </Link>
      <Link to="/signup" aria-current={isNew ? "page" : undefined} className={look(isNew)}>
        Create account
      </Link>
      <Slide className="inset-y-1 rounded-sm bg-card shadow-sm" />
    </nav>
  );
}

export function Login({ isNew = false }: { isNew?: boolean }) {
  const { data } = useGet<Setup>("/setup");
  const [params] = useSearchParams();
  if (!data)
    return (
      <Frame title={isNew ? "Create account" : "Log in"}>
        <p className="mt-7 text-soft">One moment</p>
      </Frame>
    );
  if (data.needsFirstAccount)
    return (
      <Frame title="Set up Lognity">
        <p className="mt-3 text-soft">This is the first account, so you become the owner of this server.</p>
        <AccountForm
          key="first"
          askEmail
          askBusiness
          newPassword
          action="Create my account"
          send={(v) => post("/auth/register", { ...v, setup_code: window.location.hash.slice(1) })}
        />
      </Frame>
    );
  if (isNew && !data.signup) return <Navigate to="/login" replace />;
  if (isNew)
    return (
      <Frame title="Create account">
        <Switch isNew />
        <p className="mt-5 text-soft">
          You get a business of your own. Other businesses on this server cannot see it.
        </p>
        {data.signupPassword && (
          <AccountForm
            key="new"
            askEmail
            askBusiness
            newPassword
            action="Create account"
            send={(v) => post("/auth/register", v)}
          />
        )}
        <SignInWith list={data.signIn} alone={!data.signupPassword} />
        <Rules />
      </Frame>
    );
  // Google and GitHub send the browser back here when the code is still missing.
  if (params.get("step") === "code")
    return (
      <Frame title="Log in">
        <CodeForm />
      </Frame>
    );
  return (
    <Frame title="Log in">
      {data.signup && <Switch isNew={false} />}
      {params.has("problem") && (
        <div className="mt-5">
          <ErrorText>{signInProblem(params)}</ErrorText>
        </div>
      )}
      <AccountForm
        key="old"
        askEmail
        newPassword={false}
        action="Log in"
        send={({ email, password }) => post("/auth/login", { email, password })}
      />
      <SignInWith list={data.signIn} />
      <p className="mt-6 text-sm text-muted">
        {data.email ? (
          <>
            <Link to="/forgot" className="font-medium text-accent-ink underline">
              Lost your password?
            </Link>
            {!data.signup && " No account? Ask an admin for an invitation."}
          </>
        ) : (
          <>
            {data.signup ? "Lost your password?" : "No account, or lost your password?"} Ask an admin for a
            link. The owner makes one on the computer where Lognity runs.
          </>
        )}
      </p>
    </Frame>
  );
}

const Rules = () => (
  <p className="mt-6 text-sm text-muted">
    With an account you accept the{" "}
    <Link to="/terms" className="underline">
      terms
    </Link>
    .{" "}
    <Link to="/privacy" className="underline">
      Privacy
    </Link>{" "}
    says what is kept.
  </p>
);

export function Forgot() {
  const { data } = useGet<Setup>("/setup");
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    post("/auth/forgot", { email })
      .then(() => setSent(true))
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };
  const back = (
    <Link to="/login" className="font-medium text-accent-ink underline">
      Back to log in
    </Link>
  );
  if (data && !data.email)
    return (
      <Frame title="Lost your password?">
        <p className="mt-7 text-soft">
          This server sends no emails. Ask an admin for a password link. {back}
        </p>
      </Frame>
    );
  return (
    <Frame title="Lost your password?">
      {sent ? (
        <p role="status" className="mt-7 text-soft">
          If {email} has an account, a link is on its way. It works once, for one hour. Look in the spam
          folder too. {back}
        </p>
      ) : (
        <form onSubmit={submit} className="mt-7 space-y-4">
          <Field label="Email">
            <input
              type="email"
              autoComplete="username"
              required
              autoCapitalize="none"
              spellCheck={false}
              className={input}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <ErrorText>{error}</ErrorText>
          <Button type="submit" tone="primary" busy={busy} className="h-12 w-full text-base">
            Send me a link
          </Button>
          <p className="text-sm">{back}</p>
        </form>
      )}
    </Frame>
  );
}

// The secret sits after the # in the address, which browsers never send along.
function useSecret() {
  const [secret] = useState(() => window.location.hash.slice(1));
  return {
    secret,
    invite: useGet<{
      role: string | null;
      email: string | null;
      business: string | null;
      ends_second: boolean;
    }>(`/invites/${encodeURIComponent(secret || "none")}`),
  };
}
export function Join() {
  const { secret, invite } = useSecret();
  const me = useGet<Me>("/me").data;
  const signIn = useGet<Setup>("/setup").data?.signIn ?? [];
  const [old, setOld] = useState(false);
  const [error, setError] = useState("");
  const accept = async () => {
    const { business } = await api<{ business: number }>("/auth/accept", {
      method: "POST",
      body: { invite: secret },
    });
    openBusiness(business);
  };
  if (invite.error)
    return (
      <Frame title="Join">
        <div className="mt-7">
          <ErrorText>{invite.error.message}</ErrorText>
        </div>
      </Frame>
    );
  if (!invite.data)
    return (
      <Frame title="Join">
        <p className="mt-7 text-soft">One moment</p>
      </Frame>
    );
  const { business, role } = invite.data;
  return (
    <Frame title={`Join ${business}`}>
      <p className="mt-3 text-soft">You are invited as {role}.</p>
      {me ? (
        <div className="mt-7 space-y-4">
          <ErrorText>{error}</ErrorText>
          <Button
            tone="primary"
            className="h-11 w-full"
            onClick={() => void accept().catch((e: Error) => setError(e.message))}
          >
            Join as {me.email}
          </Button>
        </div>
      ) : (
        <>
          <AccountForm
            key={String(old)}
            askEmail
            newPassword={!old}
            action={old ? "Log in and join" : "Create account"}
            send={({ email, password }) =>
              old
                ? post("/auth/login", { email, password })
                : post("/auth/register", { email, password, invite: secret })
            }
            then={old ? accept : undefined}
          />
          <button
            type="button"
            className="mt-5 text-sm font-medium text-accent-ink underline"
            onClick={() => setOld(!old)}
          >
            {old ? "I am new here" : "I already have an account"}
          </button>
          {!old && <SignInWith list={signIn} invite={secret} />}
          {!old && <Rules />}
        </>
      )}
    </Frame>
  );
}
export function Reset() {
  const { secret, invite } = useSecret();
  return (
    <Frame title="New password">
      {invite.error ? (
        <div className="mt-7">
          <ErrorText>{invite.error.message}</ErrorText>
        </div>
      ) : (
        invite.data && (
          <>
            <p className="mt-3 text-soft">
              For {invite.data.email}. You will be logged out everywhere else, and a connected Google or
              GitHub account has to be connected again.
              {invite.data.ends_second &&
                " The second step at login is turned off, and you can turn it on again in Settings."}
            </p>
            <AccountForm
              askEmail={false}
              newPassword
              action="Save password"
              send={({ password }) => post("/auth/reset", { token: secret, password })}
            />
          </>
        )
      )}
    </Frame>
  );
}
