import { afterEach, expect, it, vi } from "vitest";
import { ApiError, businessHeader, openBusiness, sendJob, showBusiness } from "./api";
import { bytes, duration, explain, parseAmount, shortKey, startOfDay, lastDays } from "./format";
import { sender } from "./plain";

const input = { type: "refund" as const, order_id: "A", amount_cents: 1, currency: "INR" };
const reply = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
afterEach(() => vi.unstubAllGlobals());

it("repeats an unanswered refund with the same key", async () => {
  const keys: string[] = [];
  const answers = [
    () => Promise.reject(new Error("offline")),
    () => reply(503, {}),
    () => reply(200, { id: "job-1" }),
  ];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    keys.push((init.headers as Record<string, string>)["idempotency-key"]!);
    return answers.shift()!();
  });
  expect(await sendJob(input, "key-1", () => {}, { waitMs: 1 })).toEqual({ id: "job-1" });
  expect(keys).toEqual(["key-1", "key-1", "key-1"]);
});

it.each([409, 507])("does not repeat a refund that was refused (%i)", async (status) => {
  const fetch = vi.fn(async () => reply(status, { error: "no" }));
  vi.stubGlobal("fetch", fetch);
  await expect(sendJob(input, "key-1", () => {}, { waitMs: 1 })).rejects.toThrow(ApiError);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("parses amounts exactly", () => {
  expect(parseAmount("1.15")).toBe(115);
  expect(parseAmount("8.2")).toBe(820);
  expect(parseAmount(" 100 ")).toBe(10000);
  for (const bad of ["", "0", "-1", "1.234", "1e3", "abc", "999999"]) expect(parseAmount(bad)).toBeNull();
});

it("formats durations", () => {
  expect([duration(12), duration(2500), duration(125_000), duration(3_720_000)]).toEqual([
    "12 ms",
    "2.5 s",
    "2 min",
    "1 h 2 min",
  ]);
});

it("formats sizes", () => {
  expect([bytes(0), bytes(1023), bytes(1536), bytes(200 * 1024 ** 3)]).toEqual([
    "0 B",
    "1023 B",
    "1.5 KB",
    "200 GB",
  ]);
});

it("says so when a payment was found instead of sent again", () => {
  const done = (by_lookup: boolean) =>
    explain({ type: "DONE", data: { payment_id: "pay-1", by_lookup } }).detail;
  expect(done(true)).toContain("nothing was done twice");
  expect(done(false)).toBeUndefined();
});

it("turns a chosen day into its first and last moment, in local time", () => {
  const from = new Date(startOfDay("2026-12-25")!),
    to = new Date(startOfDay("2026-12-25", 1)!);
  expect([from.getDate(), from.getHours(), to.getDate(), to.getHours()]).toEqual([25, 0, 26, 0]);
  expect(new Date(startOfDay("2026-12-31", 1)!).getFullYear()).toBe(2027);
  for (const bad of ["", "yesterday", "2026-12"]) expect(startOfDay(bad)).toBeNull();
});

it("reads who sent a refund from its key", () => {
  expect(["u0:sample-ORD-1", "u1:abc", "b2u7:abc", "p2:return-9", "p2:link-4"].map(sender)).toEqual([
    "Sample",
    "Dashboard",
    "Dashboard",
    "Your app",
    "Refund link",
  ]);
  expect(["u1:abc", "b2u7:abc", "p2:return-9"].map(shortKey)).toEqual(["abc", "abc", "return-9"]);
});

it("lists the last days over the end of a month and a year", () => {
  expect(lastDays(3, new Date(2027, 0, 1, 23, 59))).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
  expect(lastDays(2, new Date(2028, 2, 1, 0, 0))).toEqual(["2028-02-29", "2028-03-01"]);
});

it("saves the business that somebody chose, not the one that a tab happens to show", () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => saved.set(k, v),
  });
  vi.stubGlobal("window", { location: { assign: vi.fn() } });
  openBusiness(7); // chosen in one tab
  showBusiness(3); // drawn again in another
  expect(saved.get("business")).toBe("7");
  expect(businessHeader()).toEqual({ "lognity-business": "3" });
});
