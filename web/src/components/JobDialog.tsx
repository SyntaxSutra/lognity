import { Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { newKey, sendJob, type Behaviour, type JobType } from "../lib/api";
import { parseAmount } from "../lib/format";
import { useGet, useMe, useOpenJob } from "../lib/hooks";
import { KINDS, TYPES } from "../lib/plain";
import { Modal } from "./Dialog";
import { Button, ErrorText, Field, inputClass } from "./ui";

const SIMULATIONS = [
  ["", "Nothing, work normally"],
  ["lose_reply", "Do it, but lose the reply"],
  ["slow", "Answer too late"],
  ["fail_twice", "Fail twice, then work"],
  ["always_fail", "Always fail"],
] as const;
const randomOrder = () => `ORD-${Math.floor(10_000 + Math.random() * 90_000)}`;

export function JobDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Modal
      title="New job"
      note="It is saved to disk before you get an answer."
      open={open}
      onOpenChange={onOpenChange}
    >
      <JobForm onDone={() => onOpenChange(false)} />
    </Modal>
  );
}

function JobForm({ onDone }: { onDone: () => void }) {
  const { demoMode } = useMe();
  const [, openJob] = useOpenJob();
  const client = useQueryClient();
  // A real company pays back an earlier payment, so it has to know which one.
  const razorpay = useGet<Behaviour>("/provider").data?.kind === "razorpay";
  const [type, setType] = useState<JobType>("refund");
  const kind = KINDS[type];
  const [order, setOrder] = useState(demoMode ? randomOrder : "");
  const [amount, setAmount] = useState(demoMode ? "499.00" : "");
  const [payment, setPayment] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [note, setNote] = useState("");
  const [simulate, setSimulate] = useState("");
  const [sending, setSending] = useState(false);
  const [retries, setRetries] = useState(0);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    const cents = kind.money ? parseAmount(amount) : null;
    if (kind.money && cents === null) return setError("Enter an amount from 0.01 to 100000, such as 499.00");
    setSending(true);
    setRetries(0);
    setError("");
    try {
      const job = await sendJob(
        {
          type,
          order_id: order,
          ...(cents !== null && { amount_cents: cents, currency }),
          note,
          ...(kind.money && payment && { payment_reference: payment }),
          ...(simulate && { simulate }),
        },
        newKey(),
        setRetries,
      );
      void client.invalidateQueries();
      onDone();
      openJob(job.id);
    } catch (err) {
      setError((err as Error).message);
      setSending(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Kind" hint={kind.what}>
        <select className={inputClass} value={type} onChange={(e) => setType(e.target.value as JobType)}>
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {KINDS[t].name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Order">
        <input
          className={inputClass}
          required
          maxLength={64}
          pattern="[A-Za-z0-9_.#\-]+"
          title="Letters, digits and - _ . #"
          value={order}
          onChange={(e) => setOrder(e.target.value)}
        />
      </Field>
      {!demoMode && type === "refund" && (
        <Field label={razorpay ? "Razorpay payment ID" : "Original payment's ID"}>
          <input
            className={inputClass}
            required={razorpay}
            maxLength={100}
            placeholder={razorpay ? "pay_..." : ""}
            pattern={razorpay ? "pay_[A-Za-z0-9]{6,40}" : "[A-Za-z0-9_\\-]+"}
            title={
              razorpay
                ? "It starts with pay_. Razorpay's dashboard shows it under Transactions."
                : "Letters, digits, - and _"
            }
            value={payment}
            onChange={(e) => setPayment(e.target.value.trim())}
          />
        </Field>
      )}
      {kind.money && (
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <Field label="Amount">
            <input
              className={inputClass}
              required
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field label="Currency">
            <select className={inputClass} value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {["INR", "USD", "EUR", "GBP", "AED", "SGD", "AUD", "CAD"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
      )}
      <Field label={type === "message" ? "Text of the message" : "Note (optional)"}>
        <input
          className={inputClass}
          maxLength={200}
          required={type === "message"}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      {demoMode && (
        <Field label="What should go wrong?">
          <select className={inputClass} value={simulate} onChange={(e) => setSimulate(e.target.value)}>
            {SIMULATIONS.map(([v, text]) => (
              <option key={v} value={v}>
                {text}
              </option>
            ))}
          </select>
        </Field>
      )}
      <ErrorText>{error}</ErrorText>
      {sending && retries > 0 && (
        <p role="status" className="text-sm text-warn-ink">
          No answer yet. Sending the same request again with the same key (try {retries + 1}).
        </p>
      )}
      <Button type="submit" tone="primary" icon={Send} busy={sending} className="w-full">
        {sending ? "Sending" : `Send ${kind.name.toLowerCase()}`}
      </Button>
    </form>
  );
}
