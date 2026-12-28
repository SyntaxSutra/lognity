// Code for copying. The dashboard fills in the real address.
const cpp = (
  base: string,
  key: string,
  name: string,
  order: string,
  cents: number,
  written: string,
  extra: string,
) => `// Save as refund.cpp next to lognity.hpp, then:
//   Windows:       g++ -std=c++11 refund.cpp -o refund -lwininet
//   Linux, macOS:  g++ -std=c++11 refund.cpp -o refund -lcurl
#include <cstdlib>
#include <iostream>
#include "lognity.hpp"

int main() try {
  lognity::Client client("${base}", ${key});

  lognity::NewJob refund;
  refund.type = "refund";
  refund.order_id = "${order}";
  refund.amount_minor = ${cents};  // ${written}${extra}

  // The same name never pays twice.
  lognity::Job job = client.create("${name}", refund);
  std::cout << job.id << " " << client.wait(job.id).status << "\\n";
} catch (const std::exception& e) {
  std::cerr << e.what() << "\\n";
  return 1;
}`;
export const samples = (base: string) => ({
  create: [
    {
      name: "curl",
      code: `curl ${base}/v1/jobs \\
  -H "Authorization: Bearer $LOGNITY_KEY" \\
  -H "Idempotency-Key: return-8812" \\
  -H "Content-Type: application/json" \\
  -d '{"type":"refund","order_id":"ORD-1042","amount_minor":129900,"currency":"INR"}'`,
    },
    {
      name: "C++",
      code: cpp(base, 'std::getenv("LOGNITY_KEY")', "return-8812", "ORD-1042", 129900, "1299.00", ""),
    },
    {
      name: "Node",
      code: `import { Lognity } from "./lognity.mjs";

const lognity = new Lognity({ apiKey: process.env.LOGNITY_KEY, baseUrl: "${base}" });

const job = await lognity.create({
  key: "return-8812",        // from your database
  type: "refund",
  order_id: "ORD-1042",
  amount_minor: 129900,      // 1299.00
  currency: "INR",
  order_total_minor: 129900, // never refund more
});
console.log(job.id, job.status);`,
    },
    {
      name: "Python",
      code: `import os
from lognity import Lognity

lognity = Lognity(os.environ["LOGNITY_KEY"], "${base}")

job = lognity.create(
    "return-8812",           # from your database
    "refund",
    order_id="ORD-1042",
    amount_minor=129900,     # 1299.00
    currency="INR",
    order_total_minor=129900,
)
print(job["id"], job["status"])`,
    },
  ],
  link: [
    {
      name: "Node",
      code: `// On your server
const { url } = await lognity.createLink({
  order_id: "ORD-1042",
  amount_minor: 129900,
  currency: "INR",
  order_total_minor: 129900,
});
// Store url with the order, then give it to your page`,
    },
    {
      name: "Python",
      code: `# On your server
link = lognity.create_link(
    order_id="ORD-1042",
    amount_minor=129900,
    currency="INR",
    order_total_minor=129900,
)
# Store link["url"] with the order, then give it to your page`,
    },
  ],
  widget: `<script src="${base}/embed.js" defer></script>

<lognity-refund link="${base}/r/..."></lognity-refund>

<script>
  document.addEventListener("lognity:status", (e) => {
    if (e.detail.status === "paid") console.log("Refund paid");
  });
</script>`,
  webhook: [
    {
      name: "Node",
      code: `import express from "express";
import { readWebhook } from "./lognity.mjs";

const app = express();
// raw(): the signature covers the exact bytes
app.post("/lognity", express.raw({ type: "*/*" }), (req, res) => {
  let event;
  try {
    event = readWebhook(req.body, req.get("Lognity-Signature"), process.env.LOGNITY_WEBHOOK_SECRET);
  } catch {
    return res.sendStatus(400);
  }
  if (event.type === "job.done") markDone(event.data.job.order_id);
  res.sendStatus(200);
});`,
    },
    {
      name: "Python",
      code: `from flask import Flask, request
from lognity import LognityError, read_webhook

app = Flask(__name__)

@app.post("/lognity")
def lognity_webhook():
    try:
        event = read_webhook(request.get_data(), request.headers.get("Lognity-Signature"), SECRET)
    except LognityError:
        return "", 400
    if event["type"] == "job.done":
        mark_done(event["data"]["job"]["order_id"])
    return "", 200`,
    },
  ],
});

// The shortest thing that works, with the person's own key in it.
export const quickSamples = (base: string, key: string, order: string, demo: boolean) => {
  // A real payment company has to know which payment to pay back.
  const extra = demo ? "" : "pay_...";
  return [
    {
      name: "PowerShell",
      code: `Invoke-RestMethod ${base}/v1/jobs -Method Post -ContentType application/json \`
  -Headers @{ Authorization = "Bearer ${key}"; "Idempotency-Key" = "refund-${order}" } \`
  -Body '{"type":"refund","order_id":"${order}","amount_minor":49900,"currency":"INR"${extra && `,"payment_reference":"${extra}"`}}'`,
    },
    {
      name: "curl",
      code: `curl ${base}/v1/jobs \\
  -H "Authorization: Bearer ${key}" \\
  -H "Idempotency-Key: refund-${order}" \\
  -H "Content-Type: application/json" \\
  -d '{"type":"refund","order_id":"${order}","amount_minor":49900,"currency":"INR"${extra && `,"payment_reference":"${extra}"`}}'`,
    },
    {
      name: "C++",
      code: cpp(
        base,
        `"${key}"`,
        `refund-${order}`,
        order,
        49900,
        "499.00",
        extra && `\n  refund.payment_reference = "${extra}";`,
      ),
    },
    {
      name: "Node",
      code: `// Save as refund.mjs next to lognity.mjs, then: node refund.mjs
import { Lognity } from "./lognity.mjs";

const lognity = new Lognity({ apiKey: "${key}", baseUrl: "${base}" });

const job = await lognity.create({
  key: "refund-${order}", // the same key never pays twice
  type: "refund",
  order_id: "${order}",
  amount_minor: 49900, // 499.00
  currency: "INR",${extra && `\n  payment_reference: "${extra}",`}
});
console.log(job.id, job.status);`,
    },
    {
      name: "Python",
      code: `# Save as refund.py next to lognity.py, then: python refund.py
from lognity import Lognity

lognity = Lognity("${key}", "${base}")

job = lognity.create(
    "refund-${order}",  # the same key never pays twice
    "refund",
    order_id="${order}",
    amount_minor=49900,  # 499.00
    currency="INR",${extra && `\n    payment_reference="${extra}",`}
)
print(job["id"], job["status"])`,
    },
  ];
};
