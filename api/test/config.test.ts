import { expect, it } from "vitest";
import { readConfig } from "../src/config.js";

const good = "4f9c1d7e8a3b5260c4d8e1f7a9b2c3d5";
const server = {
  PUBLIC_URL: "https://lognity.example.com",
  LOGNITY_DEMO: "0",
  LOGNITY_SECRET: good,
  LOGNITY_SETUP_CODE: good,
  DATABASE_URL: `postgres://lognity:${good}@postgres:5432/lognity`,
};

it("starts without any settings on your own computer, in demo mode", () => {
  expect(readConfig({ LOGNITY_DEMO: "1" })).toMatchObject({
    publicUrl: "http://localhost:8080",
    cookieSecure: false,
    secret: "",
    samples: true,
  });
  expect(readConfig(server)).toMatchObject({ cookieSecure: true, demoMode: false, samples: false });
});

it("refuses to start with weak secrets", () => {
  for (const LOGNITY_SECRET of [
    undefined,
    "",
    "change-me",
    good.slice(1),
    "a".repeat(64),
    "abc".repeat(20),
  ]) {
    expect(() => readConfig({ ...server, LOGNITY_SECRET }), String(LOGNITY_SECRET)).toThrow("LOGNITY_SECRET");
    expect(
      () => readConfig({ ...server, LOGNITY_SECRET, LOGNITY_DEMO: "1" }),
      "a demo on the internet",
    ).toThrow("LOGNITY_SECRET");
  }
  expect(() => readConfig({ LOGNITY_DEMO: "1", LOGNITY_SECRET: "change-me" })).toThrow("LOGNITY_SECRET");
  for (const url of [
    "postgres://lognity@postgres/lognity",
    "postgres://lognity:lognity@postgres/lognity",
    "postgres://lognity:change-me@postgres/lognity",
    undefined,
  ])
    expect(() => readConfig({ ...server, DATABASE_URL: url })).toThrow("database password");
});

it("wants a code for the first account on a public site", () => {
  for (const LOGNITY_SETUP_CODE of [undefined, "1234"])
    expect(() => readConfig({ ...server, LOGNITY_SETUP_CODE })).toThrow("LOGNITY_SETUP_CODE");
});

it("refuses webhooks into the private network on a public site", () => {
  for (const PUBLIC_URL of [
    "https://lognity.example.com",
    "http://lognity.example.com",
    "http://203.0.113.7:8080",
    "http://localhost.example.com",
  ])
    expect(() => readConfig({ ...server, PUBLIC_URL, LOGNITY_LOCAL_WEBHOOKS: "1" }), PUBLIC_URL).toThrow(
      "LOGNITY_LOCAL_WEBHOOKS",
    );
  for (const PUBLIC_URL of [undefined, "http://localhost:8081", "http://127.0.0.1:8080"])
    expect(readConfig({ PUBLIC_URL, LOGNITY_DEMO: "1", LOGNITY_LOCAL_WEBHOOKS: "1" }).localWebhooks).toBe(
      true,
    );
});

it("lets strangers sign up only where that is safe or asked for", () => {
  const signup = (env: object) => readConfig(env as any).signup;
  expect(signup({ LOGNITY_DEMO: "1" })).toBe(true);
  expect(signup({ LOGNITY_DEMO: "1", LOGNITY_SIGNUP: "0" })).toBe(false);
  expect(signup(server)).toBe(false);
  expect(signup({ ...server, LOGNITY_DEMO: "1" })).toBe(false);
  expect(signup({ ...server, LOGNITY_SIGNUP: "1" })).toBe(true);
  for (const LOGNITY_SIGNUP of ["1", "verified"])
    expect(() => signup({ ...server, LOGNITY_DEMO: "1", LOGNITY_SIGNUP })).toThrow("strangers");
});

it("opens a server to checked emails only, and always with limits", () => {
  const read = (env: object) => readConfig({ ...server, ...env });
  const github = { GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "secret" };
  expect(read({ LOGNITY_SIGNUP: "verified", ...github })).toMatchObject({
    signup: true,
    signupPassword: false,
    strangers: { jobsPerDay: 200, accountsPerDay: 50 },
  });
  expect(() => read({ LOGNITY_SIGNUP: "verified" })).toThrow("GITHUB_CLIENT_ID");
  expect(() => read({ LOGNITY_SIGNUP: "yes" })).toThrow("0, 1 or verified");
  expect(read({ LOGNITY_SIGNUP: "1" })).toMatchObject({
    signupPassword: true,
    strangers: { jobsPerDay: 200 },
  });
  expect(read(github)).toMatchObject({ signup: false, signupPassword: false, strangers: null });
  expect(readConfig({ LOGNITY_DEMO: "1" }).strangers).toBe(null); // your own computer
});

it("takes only a plain address for questions about personal data", () => {
  const contact = (LOGNITY_CONTACT?: string) => readConfig({ ...server, LOGNITY_CONTACT }).contact;
  expect(contact()).toBe("");
  expect(contact(" hello@example.com ")).toBe("hello@example.com");
  for (const bad of ["hello", "https://example.com", "a@example.com, b@example.com", "a@example.com?bcc=b"])
    expect(() => contact(bad)).toThrow("LOGNITY_CONTACT");
});

it("offers Google and GitHub only with an ID and a secret", () => {
  const ids = (env: object) => readConfig({ ...server, ...env }).signIn.map((p) => p.id);
  expect(ids({})).toEqual([]);
  expect(ids({ GITHUB_CLIENT_ID: "a", GITHUB_CLIENT_SECRET: "hunter2" })).toEqual(["github"]);
  expect(() => ids({ GOOGLE_CLIENT_ID: "a" })).toThrow("GOOGLE_CLIENT_SECRET");
  expect(() => ids({ LOGNITY_TEST_SIGN_IN_URL: "http://localhost:1" })).toThrow("LOGNITY_TEST_SIGN_IN_URL"); // would let anybody be anybody
});

it("never puts a secret into the error, because errors end up in logs", () => {
  for (const bad of [
    { LOGNITY_SECRET: "hunter2hunter2" },
    { DATABASE_URL: "postgres://lognity:hunter2@postgres/lognity" },
  ])
    try {
      readConfig({ ...server, ...bad });
      expect.unreachable();
    } catch (e: any) {
      expect(e.message).not.toContain("hunter2");
    }
});
