import { expect, it } from "vitest";
import { databaseReady } from "../src/db.js";

const db = (...codes: string[]) => {
  let asked = 0;
  return {
    asked: () => asked,
    query: (async () => {
      const code = codes[asked++];
      if (code) throw Object.assign(new Error(code), { code });
    }) as any,
  };
};

it("waits for a database that is still starting or repairing itself", async () => {
  const d = db("ECONNREFUSED", "57P03", "57P03");
  await databaseReady(d, 5000, 1);
  expect(d.asked()).toBe(4);
});

it("gives up at once on a wrong password, and in the end on silence", async () => {
  const wrong = db("28P01");
  await expect(databaseReady(wrong, 5000, 1)).rejects.toThrow("28P01");
  expect(wrong.asked()).toBe(1);
  await expect(databaseReady(db(...Array(1000).fill("ECONNREFUSED")), 30, 1)).rejects.toThrow("ECONNREFUSED");
});
