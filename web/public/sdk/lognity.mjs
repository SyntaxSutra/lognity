// Lognity for Node 20 or newer. One file, no dependencies. Use it on your
// server only: an API key must never reach a browser.
import { createHmac, timingSafeEqual } from "node:crypto";

export class LognityError extends Error {
  constructor(status, code, message, next) {
    super(next ? `${message}. ${next}` : message);
    this.name = "LognityError";
    this.status = status; // 0 = no answer
    this.code = code; // e.g. "over_order_total"
  }
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Lognity {
  #key;
  #base;
  #tries;
  #timeout;
  constructor({ apiKey, baseUrl, tries = 6, timeoutMs = 10_000 }) {
    if (!apiKey || !baseUrl) throw new Error("Lognity needs apiKey and baseUrl");
    this.#key = apiKey;
    this.#base = `${baseUrl.replace(/\/$/, "")}/v1`;
    this.#tries = tries;
    this.#timeout = timeoutMs;
  }

  // Creates one job. `type` is refund, payment, order or message. `key` names the
  // job: use something from your own database, such as the return's ID, so that a
  // restart of your server asks with the same key.
  // It is always safe to call this again with the same key and data.
  create({ key, ...job }) {
    if (!key) throw new Error("create() needs a key that stays the same when you try again");
    return this.#call("POST", "/jobs", job, { "idempotency-key": key });
  }
  refund(job) {
    return this.create({ ...job, type: "refund" });
  }
  // The job and its timeline.
  get(id) {
    return this.#call("GET", `/jobs/${encodeURIComponent(id)}`);
  }
  // { type, order_id, status, from, to, limit, before }
  list(filter = {}) {
    return this.#call("GET", `/jobs?${new URLSearchParams(filter)}`);
  }
  cancel(id) {
    return this.#call("POST", `/jobs/${encodeURIComponent(id)}/cancel`);
  }
  // Only after needs_attention. It stays the same job.
  retry(id) {
    return this.#call("POST", `/jobs/${encodeURIComponent(id)}/retry`);
  }
  // Makes a page where one customer claims one refund. Store the link: calling
  // this twice makes two links. Give order_total_cents to rule out a double claim.
  createLink(link) {
    return this.#call("POST", "/refund_links", link, {}, 1);
  }
  me() {
    return this.#call("GET", "/me");
  }

  async #call(method, path, body, headers = {}, tries = this.#tries) {
    for (let attempt = 1; ; ++attempt) {
      let failure;
      try {
        const res = await fetch(this.#base + path, {
          method,
          headers: { authorization: `Bearer ${this.#key}`, ...(body && { "content-type": "application/json" }), ...headers },
          body: body && JSON.stringify(body),
          signal: AbortSignal.timeout(this.#timeout),
        });
        const answer = await res.json().catch(() => ({}));
        if (res.ok) return answer;
        failure = new LognityError(res.status, answer.code ?? "error", answer.error ?? `HTTP ${res.status}`, answer.next);
        if (![429, 502, 503, 504].includes(res.status)) throw failure;
      } catch (err) {
        if (err === failure) throw err;
        failure = new LognityError(0, "no_answer", "Lognity did not answer");
      }
      if (attempt >= tries) throw failure;
      await pause(Math.min(8000, 250 * 2 ** attempt) * (0.5 + Math.random() / 2));
    }
  }
}

// Checks that a webhook really came from Lognity and is recent, then returns it.
// `rawBody` must be the text exactly as it arrived, before any JSON parsing.
export function readWebhook(rawBody, signatureHeader, secret, { toleranceSeconds = 300 } = {}) {
  const found = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(signatureHeader ?? "");
  if (!found) throw new LognityError(400, "bad_signature", "missing or malformed signature");
  const expected = createHmac("sha256", secret).update(`${found[1]}.`).update(rawBody).digest();
  if (!timingSafeEqual(expected, Buffer.from(found[2], "hex"))) throw new LognityError(400, "bad_signature", "wrong signature");
  if (Math.abs(Date.now() / 1000 - Number(found[1])) > toleranceSeconds) throw new LognityError(400, "too_old", "this message is too old");
  return JSON.parse(rawBody.toString());
}
