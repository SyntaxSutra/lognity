import { CircleAlert, CircleCheck, Clock, Landmark, SearchX, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Card, Empty, ErrorText, inputClass, Mono, PageTitle, RowsSkeleton, Td, Th } from "../components/ui";
import type { Ledger } from "../lib/api";
import { dateTime, money, shortKey, whole } from "../lib/format";
import { useGet, useOpenJob } from "../lib/hooks";
import { KINDS } from "../lib/plain";

const MATCH = {
  matched: { icon: CircleCheck, text: "Matches our log", className: "text-ok-ink" },
  pending: { icon: Clock, text: "Not confirmed yet", className: "text-warn-ink" },
  failed: { icon: CircleAlert, text: "Failed later, not delivered", className: "text-bad-ink" },
  different: { icon: CircleAlert, text: "Different payment", className: "text-bad-ink" },
};

// Our log says done, and the payment service does not know it. Never tell people to send it
// again: that could pay twice.
function Missing({ missing, open }: { missing: Ledger["missing"]; open: (id: string) => void }) {
  const { total, jobs } = missing;
  const one = total === 1;
  return (
    <section aria-labelledby="missing" className="mb-6 border-l-2 border-warn pl-4">
      <h2 id="missing" className="flex items-center gap-2 font-sans! font-semibold text-warn-ink">
        <CircleAlert className="size-4 shrink-0" aria-hidden />
        {one ? "1 finished job is" : `${whole(total)} finished jobs are`} not in these records
      </h2>
      <p className="mt-1 text-soft">
        Our log says {one ? "it was" : "they were"} done, but the payment service does not list{" "}
        {one ? "it" : "them"}. Do not send {one ? "it" : "them"} again before you have asked the payment
        service. The simulator forgets its payments if its storage is replaced.
      </p>
      <ul className="mt-2 space-y-1 text-sm">
        {jobs.map((j) => (
          <li key={j.id}>
            <button
              type="button"
              onClick={() => open(j.id)}
              className="font-medium text-accent-ink underline"
            >
              {j.order_id}
            </button>{" "}
            <span className="text-soft">
              {KINDS[j.type].name}
              {j.amount_cents !== null && `, ${money(j.amount_cents, j.currency)}`}, {dateTime(j.created_at)}
            </span>
          </li>
        ))}
      </ul>
      {total > jobs.length && <p className="mt-1 text-sm text-muted">These are the newest {jobs.length}.</p>}
    </section>
  );
}

export function Payments() {
  const [q, setQ] = useState("");
  const [, openJob] = useOpenJob();
  const { data, error } = useGet<Ledger>(`/ledger?q=${encodeURIComponent(q)}`);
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
      {data && data.missing.total > 0 && <Missing missing={data.missing} open={openJob} />}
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
