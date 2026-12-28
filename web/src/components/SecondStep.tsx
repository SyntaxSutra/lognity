import { ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { encode } from "uqr";
import { api } from "../lib/api";
import { useAction, useMe } from "../lib/hooks";
import { CopyButton } from "./Code";
import { CodeInput } from "./CodeInput";
import { Modal } from "./Dialog";
import { Button, Card, CardTitle, ErrorText, Field, inputClass, Mono } from "./ui";

// Black on white in both themes, because some cameras cannot read the reverse.
function Picture({ text }: { text: string }) {
  const { data, size } = encode(text, { border: 2 });
  const path = data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join("");
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="Picture to scan with your app"
      shapeRendering="crispEdges"
      className="mx-auto w-48 rounded-md bg-white"
    >
      <path d={path} fill="#000" />
    </svg>
  );
}

type Doing = "on" | "off" | "codes" | null;
export function SecondStep() {
  const { secondStep, hasPassword } = useMe();
  const [doing, setDoing] = useState<Doing>(null);
  return (
    <Card>
      <CardTitle
        title="Second step at login"
        note={
          secondStep
            ? "On. After your password, Lognity asks for a code from your phone."
            : "Off. With it on, a stolen password alone does not open your account."
        }
      >
        {secondStep ? (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setDoing("codes")}>New recovery codes</Button>
            <Button onClick={() => setDoing("off")}>Turn off</Button>
          </div>
        ) : (
          <Button icon={ShieldCheck} onClick={() => setDoing("on")}>
            Turn on
          </Button>
        )}
      </CardTitle>
      {doing === "on" && <TurnOn hasPassword={hasPassword} close={() => setDoing(null)} />}
      {(doing === "off" || doing === "codes") && <WithCode kind={doing} close={() => setDoing(null)} />}
    </Card>
  );
}

function TurnOn({ hasPassword, close }: { hasPassword: boolean; close: () => void }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [app, setApp] = useState<{ key: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useAction(async () => {});
  const step = (work: () => Promise<void>) => (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    work()
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };
  const done = () => {
    if (codes) refresh.mutate();
    close();
  };
  if (codes) return <Codes codes={codes} close={done} />;
  if (!app)
    return (
      <Modal title="Turn on the second step" open onOpenChange={close}>
        <form
          className="space-y-4"
          onSubmit={step(async () =>
            setApp(await api("/auth/second/start", { method: "POST", body: { password } })),
          )}
        >
          <p className="text-sm text-soft">
            You need an app that makes codes on your phone, such as Google Authenticator, Microsoft
            Authenticator or Aegis.
          </p>
          {hasPassword && (
            <Field label="Your Lognity password">
              <input
                type="password"
                required
                autoComplete="current-password"
                className={inputClass}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
          )}
          <ErrorText>{error}</ErrorText>
          <Button type="submit" tone="primary" className="w-full" busy={busy}>
            I have an app
          </Button>
        </form>
      </Modal>
    );
  return (
    <Modal title="Add Lognity to your app" open onOpenChange={close}>
      <form
        className="space-y-4"
        onSubmit={step(async () =>
          setCodes(
            (await api<{ codes: string[] }>("/auth/second/confirm", { method: "POST", body: { code } }))
              .codes,
          ),
        )}
      >
        <p className="text-sm text-soft">Scan this with the app. On the same phone, type the key instead.</p>
        <Picture text={app.uri} />
        <div className="flex items-center gap-1 rounded-md bg-raised p-1.5 pl-3">
          <Mono className="min-w-0 flex-1 break-all">{app.key}</Mono>
          <CopyButton text={app.key} label="Copy key" className="hover:bg-card" />
        </div>
        <Field label="Code" hint="The six digits that the app shows now.">
          <input
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={8}
            className={`${inputClass} font-mono tracking-[0.12em]`}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </Field>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" tone="primary" className="w-full" busy={busy}>
          Turn on
        </Button>
      </form>
    </Modal>
  );
}

function Codes({ codes, close }: { codes: string[]; close: () => void }) {
  return (
    <Modal title="Keep your recovery codes" open onOpenChange={close}>
      <div className="space-y-4">
        <p className="text-sm text-soft">
          If you lose your phone, each of these opens your account once. Write them down or put them in a
          password manager. They are not shown again.
        </p>
        <ul className="grid grid-cols-1 gap-x-4 gap-y-1.5 rounded-md bg-raised p-3 sm:grid-cols-2">
          {codes.map((c) => (
            <li key={c}>
              <Mono>{c}</Mono>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center text-sm text-soft">
            <CopyButton text={codes.join("\n")} label="Copy all codes" /> Copy all
          </span>
          <Button tone="primary" onClick={close}>
            I have saved them
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function WithCode({ kind, close }: { kind: "off" | "codes"; close: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const run = useAction(async () => {
    setError("");
    try {
      return await api<{ codes?: string[] }>(`/auth/second/${kind}`, { method: "POST", body: { code } });
    } catch (err) {
      setError((err as Error).message);
      return null;
    }
  });
  if (run.data?.codes) return <Codes codes={run.data.codes} close={close} />;
  const off = kind === "off";
  return (
    <Modal title={off ? "Turn off the second step?" : "New recovery codes"} open onOpenChange={close}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void run.mutateAsync().then((r) => r && off && close());
        }}
      >
        <p className="text-sm text-soft">
          {off
            ? "Your password alone will open your account again."
            : "Your old recovery codes stop working."}
        </p>
        <CodeInput value={code} onChange={setCode} />
        <ErrorText>{error}</ErrorText>
        <Button type="submit" tone={off ? "danger" : "primary"} className="w-full" busy={run.isPending}>
          {off ? "Turn off" : "Make new codes"}
        </Button>
      </form>
    </Modal>
  );
}
