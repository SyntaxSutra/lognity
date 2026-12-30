import type { MailSettings } from "./mail.js";
import { providers } from "./signin.js";

export type Env = Record<string, string | undefined>;

function int(env: Env, name: string, fallback: number): number {
  const raw = env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number`);
  return n;
}

const MAKE_ONE = "Make one with: openssl rand -hex 32";
// Not a proof of strength, but it stops "change-me", the examples and 32 times the letter a.
const looksRandom = (secret: string) => secret.length >= 32 && new Set(secret).size >= 10;

// smtps://name:password@host:465, or smtp:// for port 587, which must switch to TLS.
function mailSettings(raw: string, from: string): MailSettings {
  // The address holds a password, so no message repeats it.
  const url = URL.canParse(raw) ? new URL(raw) : null;
  if (!url || !["smtp:", "smtps:"].includes(url.protocol) || !url.hostname)
    throw new Error(
      "SMTP_URL must look like smtps://name:password@mail.example.com:465. Write special characters in the password as %40 for @, and so on",
    );
  const secure = url.protocol === "smtps:";
  const plain = /^(localhost|127\.0\.0\.1|host\.docker\.internal)$/.test(url.hostname);
  if (/[\r\n]/.test(from) || !/@/.test(from))
    throw new Error("MAIL_FROM must be an address, such as Lognity <hello@example.com>");
  return {
    host: url.hostname,
    port: Number(url.port) || (secure ? 465 : 587),
    secure,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    from,
    plain,
  };
}

// What people whom nobody invited may do on a server. It keeps a small one from filling up.
export interface Strangers {
  accountsPerDay: number; // all of them together
  jobsPerDay: number; // each business
  changesPerMinute: number; // each address
  setupsPerHour: number; // each business: its keys, webhooks, test messages, links and invitations
}
const STRANGERS: Strangers = {
  accountsPerDay: 50,
  jobsPerDay: 200,
  changesPerMinute: 240,
  setupsPerHour: 200,
};

// Refuses to start when the settings are not safe for where the site is reached.
export function readConfig(env: Env) {
  const port = int(env, "PORT", 8080);
  const demoMode = env.LOGNITY_DEMO === "1";
  const publicUrl = new URL(env.PUBLIC_URL || `http://localhost:${port}`).origin;
  const https = publicUrl.startsWith("https:");
  const secret = env.LOGNITY_SECRET ?? "";
  const databaseUrl = env.DATABASE_URL ?? "postgres://lognity:lognity@127.0.0.1:5432/lognity";
  const localWebhooks = env.LOGNITY_LOCAL_WEBHOOKS === "1";

  if ((!demoMode || https || secret) && !looksRandom(secret))
    throw new Error(`LOGNITY_SECRET must be random and have at least 32 characters. ${MAKE_ONE}`);
  if (https && decodeURIComponent(new URL(databaseUrl).password).length < 16)
    throw new Error(`the database password is too short for a site on the internet. ${MAKE_ONE}`);
  // The certificate makes a new address public within seconds, and the first account owns the server.
  const setupCode = env.LOGNITY_SETUP_CODE ?? "";
  if (https && !looksRandom(setupCode))
    throw new Error(`LOGNITY_SETUP_CODE must be random and have at least 32 characters. ${MAKE_ONE}`);
  const here = /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/.test(new URL(publicUrl).hostname);
  if (!here && localWebhooks)
    throw new Error(
      "LOGNITY_LOCAL_WEBHOOKS=1 lets webhooks reach your private network. It is only for trying things out, so set it to 0",
    );

  // Anybody may kill the engine behind the public demo. It must not be the one with the real jobs.
  const engineUrl = env.ENGINE_URL ?? "http://127.0.0.1:7001";
  const providerUrl = env.PROVIDER_URL ?? "http://127.0.0.1:7002";
  const [tryEngine, tryProvider] = [env.TRY_ENGINE_URL ?? "", env.TRY_PROVIDER_URL ?? ""];
  if (!tryEngine !== !tryProvider)
    throw new Error("set both TRY_ENGINE_URL and TRY_PROVIDER_URL, or none of them");
  if (
    tryEngine &&
    (new URL(tryEngine).host === new URL(engineUrl).host ||
      new URL(tryProvider).host === new URL(providerUrl).host)
  )
    throw new Error(
      "TRY_ENGINE_URL and TRY_PROVIDER_URL need an engine and a simulator of their own, because strangers can stop them",
    );

  // On your own computer everybody who can reach the site is you. On a server, say so.
  const wish = env.LOGNITY_SIGNUP || (demoMode && here ? "1" : "0");
  if (!["0", "1", "verified"].includes(wish)) throw new Error("LOGNITY_SIGNUP must be 0, 1 or verified");
  const signup = wish !== "0";
  if (signup && demoMode && !here)
    throw new Error(
      "an open LOGNITY_SIGNUP with LOGNITY_DEMO=1 lets strangers stop the engine. Set one of them to 0",
    );
  const pair = (name: string) => {
    const [id, secret] = [env[`${name}_CLIENT_ID`]?.trim(), env[`${name}_CLIENT_SECRET`]?.trim()];
    if (!id !== !secret)
      throw new Error(`set both ${name}_CLIENT_ID and ${name}_CLIENT_SECRET, or none of them`);
    return id && secret ? { id, secret } : null;
  };
  const google = pair("GOOGLE");
  const github = pair("GITHUB");
  if (wish === "verified" && !google && !github)
    throw new Error(
      "LOGNITY_SIGNUP=verified needs GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or the two for Google",
    );
  const testSignIn = env.LOGNITY_TEST_SIGN_IN_URL ?? "";
  if (testSignIn && !(here && demoMode))
    throw new Error("LOGNITY_TEST_SIGN_IN_URL is only for tests on your own computer");

  const mailUrl = env.SMTP_URL ?? "";
  const mailFrom = env.MAIL_FROM ?? "";
  if (!mailUrl !== !mailFrom) throw new Error("set both SMTP_URL and MAIL_FROM, or none of them");

  // Shown to everybody on the privacy page, as a link to write to.
  const contact = env.LOGNITY_CONTACT?.trim() ?? "";
  if (contact && !/^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/.test(contact))
    throw new Error("LOGNITY_CONTACT must be one plain email address, such as hello@example.com");

  return {
    port,
    contact,
    mail: mailUrl ? mailSettings(mailUrl, mailFrom) : null,
    signup,
    signupPassword: wish === "1", // or only with Google and GitHub, which have checked the email
    strangers: signup && !here ? STRANGERS : null,
    signIn: providers({ google, github }, testSignIn),
    demoMode,
    samples: demoMode && env.LOGNITY_SAMPLES !== "0", // example refunds on the first start
    publicUrl, // where people reach the site; used in invitations and refund links
    secret, // webhook signing secrets are derived from this one
    setupCode, // whoever makes the first account has to know it, if it is set
    databaseUrl,
    engineUrl,
    providerUrl,
    tryIt: tryEngine ? { engineUrl: tryEngine, providerUrl: tryProvider } : null,
    // Cookies travel only over HTTPS as soon as the site has an https address.
    cookieSecure: env.COOKIE_SECURE === "1" || https,
    // Number of reverse proxies in front of the API. Rate limits need the real address.
    trustProxy: int(env, "TRUST_PROXY", 0),
    // Lets webhooks go to this computer and to plain http. For trying things out.
    localWebhooks,
    webDir: env.WEB_DIR ?? "",
  };
}
