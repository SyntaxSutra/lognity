import { useState } from "react";
import { api } from "../lib/api";
import { Button, ErrorText } from "./ui";

export interface SignIn {
  id: string;
  name: string;
}

export function Mark({ id }: { id: string }) {
  if (id === "google")
    return (
      <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
        <path
          fill="#4285F4"
          d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z"
        />
        <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8z" />
        <path
          fill="#EA4335"
          d="M12 4.8c1.8 0 3.3.6 4.6 1.8L20 3.2A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z"
        />
      </svg>
    );
  return (
    <svg viewBox="0 0 16 16" className="size-5" fill="currentColor" aria-hidden>
      <path d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38l-.01-1.49c-2.01.370-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.630-.01 1.08.580 1.23.820.72 1.21 1.87.870 2.33.660.07-.52.280-.87.510-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.310-1.59.820-2.15-.08-.2-.36-1.02.080-2.12 0 0 .67-.21 2.2.820a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.440 1.1.160 1.92.080 2.12.510.56.820 1.27.820 2.15 0 3.07-1.87 3.75-3.65 3.95.290.25.540.73.540 1.48l-.01 2.2c0 .21.150.46.550.38A8 8 0 0 0 8 0z" />
    </svg>
  );
}

// Leaves for Google or GitHub. They send the browser back to the server, which logs it in.
export async function leaveFor(id: string, kind: "start" | "connect", body: object = {}) {
  const { url } = await api<{ url: string }>(`/auth/with/${id}/${kind}`, { method: "POST", body });
  window.location.assign(url);
}

export function SignInWith({ list, invite, alone }: { list: SignIn[]; invite?: string; alone?: boolean }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (!list.length) return null;
  const go = (id: string) => {
    setBusy(id);
    setError("");
    leaveFor(id, "start", invite ? { invite } : {}).catch((e: Error) => {
      setError(e.message);
      setBusy("");
    });
  };
  return (
    <div className="mt-6">
      {!alone && (
        <p className="flex items-center gap-3 text-sm text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
          or
        </p>
      )}
      <div className="mt-4 space-y-2.5">
        {list.map((p) => (
          <Button
            key={p.id}
            busy={busy === p.id}
            disabled={!!busy}
            onClick={() => go(p.id)}
            className="h-12 w-full text-base"
          >
            {busy !== p.id && <Mark id={p.id} />} Continue with {p.name}
          </Button>
        ))}
        <ErrorText>{error}</ErrorText>
      </div>
    </div>
  );
}

const NAMES: Record<string, string> = { google: "Google", github: "GitHub" };
// What the server put into the address when the trip did not work out.
export function signInProblem(params: URLSearchParams): string {
  const problem = params.get("problem");
  if (!problem) return "";
  const who = NAMES[params.get("with") ?? ""] ?? "The other site";
  switch (problem) {
    case "cancelled":
      return `You cancelled at ${who}. Nothing was changed.`;
    case "expired":
      return "That took too long, or was started in another browser. Please try again.";
    case "email_taken":
      return `This email already has an account here. Log in with your password first. Then connect ${who} in Settings.`;
    case "no_email":
      return `${who} did not confirm your email address. Confirm it there, then try again.`;
    case "invite_needed":
      return `No account here belongs to this ${who} account, and new ones need an invitation. Ask an admin for a link.`;
    case "full_today":
      return "Many people joined today, so no account was made. Please try again tomorrow.";
    case "first_account":
      return "The first account owns this server, so it needs a password. You can connect the other one later.";
    case "bad_invite":
      return "This invitation was used already or has expired. Ask an admin for a new one.";
    case "already_member":
      return "You are a member of this business already. Log in without the invitation.";
    case "used_elsewhere":
      return `This ${who} account is already connected to another account here.`;
    case "has_another":
      return `Another ${who} account is connected. Disconnect it first.`;
    default:
      return `${who} did not answer as expected. Please try again, or use your password.`;
  }
}
