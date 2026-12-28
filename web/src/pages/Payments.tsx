import { CircleAlert, CircleCheck, Clock, Landmark, SearchX, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Card, Empty, ErrorText, inputClass, Mono, PageTitle, RowsSkeleton, Td, Th } from "../components/ui";
import type { Payment } from "../lib/api";
import { dateTime, money, shortKey, whole } from "../lib/format";
import { useGet, useOpenJob } from "../lib/hooks";
import { KINDS } from "../lib/plain";

const MATCH = {
  matched: { icon: CircleCheck, text: "Matches our log", className: "text-ok-ink" },
  pending: { icon: Clock, text: "Not confirmed yet", className: "text-warn-ink" },
  failed: { icon: CircleAlert, text: "Failed later, not delivered", className: "text-bad-ink" },
  different: { icon: CircleAlert, text: "Different payment", className: "text-bad-ink" },
};

export function Payments() {
  const [q, setQ] = useState("");
  const [, openJob] = useOpenJob();
  const { data, error } = useGet<{ payments: Payment[]; total: number; repeated_calls: number }>(
    `/ledger?q=${encodeURIComponent(q)}`,
  );
  return (
    <>
      <PageTitle
        title="Payment records"
        note="What the payment service itself wrote down, not our copy. Each line is compared with the engine's log."
      >
        <input
          type="search"
          aria-label="Search payment records"
          placeholder="Payment, job, key or reference"
          className={`${inputClass} sm:w-72`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </PageTitle>
      {data && data.repeated_calls > 0 && (
        <p className="mb-4 flex items-start gap-2 text-sm text-soft">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ok-ink" aria-hidden />
          <span>
            The provider was asked again {whole(data.repeated_calls)} time
            {data.repeated_calls === 1 ? "" : "s"} with a key it knew. It returned the first payment and moved
            no money.
          </span>
        </p>
      )}
      <Card>
        {error ? (
          <Empty icon={Landmark} title="The provider's ledger is not available">
            {error.message}
          </Empty>
        ) : !data ? (
          <RowsSkeleton />
        ) : data.payments.length === 0 ? (
          <Empty icon={q ? SearchX : Landmark} title={q ? "No payments match" : "No payments yet"}>
            {q ? "Try a shorter search." : "They appear here when the provider moves money."}
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <Th>Payment</Th>
                  <Th>Kind</Th>
                  <Th className="text-right">Amount</Th>
                  <Th>Compared</Th>
                  <Th>Key</Th>
                  <Th>Times asked</Th>
                  <Th>Paid at</Th>
                </tr>
              </thead>
              <tbody>
                {data.payments.map((p) => {
                  const m = MATCH[p.match];
                  return (
                    <tr
                      key={p.payment_id}
                      onClick={() => openJob(p.job_id)}
                      className="cursor-pointer border-t border-line hover:bg-raised/50"
                    >
                      <Td>
                        <button type="button" className="text-left hover:underline">
                          <Mono className="font-medium">{p.payment_id}</Mono>
                        </button>
                        <Mono className="block text-xs text-muted">{p.reference}</Mono>
                      </Td>
                      <Td>{KINDS[p.type]?.name ?? "Refund"}</Td>
                      <Td className="text-right font-medium tabular-nums">
                        {money(p.amount_cents, p.currency)}
                      </Td>
                      <Td>
                        <span className={`flex items-center gap-1.5 whitespace-nowrap ${m.className}`}>
                          <m.icon className="size-4" aria-hidden />
                          {m.text}
                        </span>
                      </Td>
                      <Td>
                        <Mono className="block max-w-44 truncate text-soft" title={shortKey(p.key)}>
                          {shortKey(p.key)}
                        </Mono>
                      </Td>
                      <Td className="tabular-nums">{p.calls ?? "–"}</Td>
                      <Td className="whitespace-nowrap text-soft tabular-nums">{dateTime(p.at)}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {data && data.total > data.payments.length && (
        <p className="mt-3 text-sm text-muted">
          Showing the newest {data.payments.length} of {whole(data.total)}. Search to find older ones.
        </p>
      )}
    </>
  );
}
