import { expect, it } from "vitest";
import { readConfig } from "../src/config.js";

const good = "4f9c1d7e8a3b5260c4d8e1f7a9b2c3d5";
const server = { PUBLIC_URL: "https://lognity.example.com", LOGNITY_DEMO: "0", LOGNITY_SECRET: good, LOGNITY_SETUP_CODE: good, DATABASE_URL: `postgres://lognity:${good}@postgres:5432/lognity` };

it("starts without any settings on your own computer, in demo mode", () => {
  expect(readConfig({ LOGNITY_DEMO: "1" })).toMatchObject({ publicUrl: "http://localhost:8080", cookieSecure: false, secret: "", samples: true });
  expect(readConfig(server)).toMatchObject({ cookieSecure: true, demoMode: false, samples: false });
});

it("refuses to start with weak secrets", () => {
  for (const LOGNITY_SECRET of [undefined, "", "change-me", good.slice(1), "a".repeat(64), "abc".repeat(20)]) {
    expect(() => readConfig({ ...server, LOGNITY_SECRET }), String(LOGNITY_SECRET)).toThrow("LOGNITY_SECRET");
    expect(() => readConfig({ ...server, LOGNITY_SECRET, LOGNITY_DEMO: "1" }), "a demo on the internet").toThrow("LOGNITY_SECRET");
  }
  expect(() => readConfig({ LOGNITY_DEMO: "1", LOGNITY_SECRET: "change-me" })).toThrow("LOGNITY_SECRET");
  for (const url of ["postgres://lognity@postgres/lognity", "postgres://lognity:lognity@postgres/lognity", "postgres://lognity:change-me@postgres/lognity", undefined])
    expect(() => readConfig({ ...server, DATABASE_URL: url })).toThrow("database password");
});

it("wants a code for the first account on a public site", () => {
  for (const LOGNITY_SETUP_CODE of [undefined, "1234"]) expect(() => readConfig({ ...server, LOGNITY_SETUP_CODE })).toThrow("LOGNITY_SETUP_CODE");
});

it("refuses webhooks into the private network on a public site", () => {
  expect(() => readConfig({ ...server, LOGNITY_LOCAL_WEBHOOKS: "1" })).toThrow("LOGNITY_LOCAL_WEBHOOKS");
});

it("never puts a secret into the error, because errors end up in logs", () => {
  for (const bad of [{ LOGNITY_SECRET: "hunter2hunter2" }, { DATABASE_URL: "postgres://lognity:hunter2@postgres/lognity" }])
    try { readConfig({ ...server, ...bad }); expect.unreachable(); } catch (e: any) { expect(e.message).not.toContain("hunter2"); }
});
