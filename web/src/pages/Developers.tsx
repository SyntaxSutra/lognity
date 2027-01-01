import { ChevronRight, Download } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Code, CodeTabs } from "../components/Code";
import { samples } from "../lib/samples";
import { API_AT, DASHBOARD, SHOWCASE } from "../lib/site";
import { SiteFooter, SiteHeader } from "./Landing";

const C = ({ children }: { children: ReactNode }) => (
  <code className="rounded-sm bg-raised px-1.5 py-0.5 font-mono text-[0.85em]">{children}</code>
);
const FILES = [
  ["lognity.hpp", "C++11"],
  ["lognity.mjs", "Node 20"],
  ["lognity.py", "Python 3.9"],
];

// The whole way to connect an app, on one page.
export function Developers() {
  const code = samples(API_AT);
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-3xl px-5 pt-8 pb-24 sm:px-8">
        <h1 className="text-5xl font-semibold tracking-[-0.03em] sm:text-6xl">Quick start</h1>
        <p className="mt-5 text-lg text-soft">
          Your app sends a job. Lognity does it once, also when somebody clicks twice, a reply gets lost or a
          server stops.
        </p>

        <Step n={1} title="Get a key">
          <p>
            {DASHBOARD ? (
              <>
                <a href={`${DASHBOARD}/signup`} className="font-medium text-accent-ink underline">
                  Create an account
                </a>{" "}
                with GitHub. It is a free test server, so use made-up orders. Then open{" "}
                <a href={`${DASHBOARD}/app/connect`} className="font-medium text-accent-ink underline">
                  Connect
                </a>
              </>
            ) : (
              <>
                An admin opens{" "}
                <Link to="/app/connect" className="font-medium text-accent-ink underline">
                  Connect
                </Link>
              </>
            )}{" "}
            and {DASHBOARD ? "press" : "presses"} <b className="text-ink">Make my key</b>. Keep the key on
            your server, never in a web page or an app on a phone.
          </p>
        </Step>

        <Step n={2} title="Send a job">
          <CodeTabs tabs={code.create} />
          <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {FILES.map(([file, needs]) => (
              <a
                key={file}
                href={`/sdk/${file}`}
                download
                className="inline-flex items-center gap-1.5 font-medium text-accent-ink hover:underline"
              >
                <Download className="size-4" aria-hidden /> {file}{" "}
                <span className="font-normal text-muted">({needs})</span>
              </a>
            ))}
          </p>
          <p>
            <b className="text-ink">
              The <C>Idempotency-Key</C> names the job.
            </b>{" "}
            Take it from your database, such as the return's number. No answer? Send the same request again.
            The same name never happens twice.
          </p>
          <Table
            head={["type", "What it does", "Needs"]}
            rows={[
              [
                <C>refund</C>,
                "Gives money back",
                <>
                  <C>order_id</C> <C>amount_minor</C> <C>currency</C>
                </>,
              ],
              [
                <C>payment</C>,
                "Collects a fee or a price",
                <>
                  <C>order_id</C> <C>amount_minor</C> <C>currency</C>
                </>,
              ],
              [<C>order</C>, "Places an order with a supplier", <C>order_id</C>],
              [
                <C>message</C>,
                "Sends an email or a text",
                <>
                  <C>order_id</C>, and the text in <C>note</C>
                </>,
              ],
            ]}
          />
        </Step>

        <Step n={3} title="Read the result">
          <p>
            <C>GET /v1/jobs/job-17</C> gives the status and every step so far.{" "}
            <C>GET /v1/jobs?order_id=ORD-1042</C> searches.
          </p>
          <Table
            head={["status", "Meaning"]}
            rows={[
              [<C>waiting</C>, "Saved. It is done soon, or tried again after a pause."],
              [<C>processing</C>, "Lognity is doing it, or asking if it was already done."],
              [<C>done</C>, "It happened, once."],
              [
                <C>needs_attention</C>,
                <>
                  Lognity stopped trying. A person should look, then <C>POST /v1/jobs/job-17/retry</C>.
                </>,
              ],
              [
                <C>cancelled</C>,
                <>
                  Stopped before it started, with <C>POST /v1/jobs/job-17/cancel</C>.
                </>,
              ],
            ]}
          />
        </Step>

        <Step n={4} title="Hear about it">
          <p>
            Add your address on Connect. Lognity sends <C>job.created</C>, <C>job.done</C>,{" "}
            <C>job.needs_attention</C> and <C>job.cancelled</C>. Check the signature, because anybody could
            call your address.
          </p>
          <CodeTabs tabs={code.webhook} />
          <p>
            Answer with 2xx within 10 seconds, or it comes again, nine times over a day and a half. A message
            can come twice or late: remember its <C>id</C>, and let the highest <C>sequence</C> win.
          </p>
        </Step>

        <Step n={5} title="When it says no">
          <p>
            Every error has a fixed <C>code</C>, an <C>error</C> to read, and <C>next</C>, which says what to
            do. The three files above try again by themselves when that is right.
          </p>
          <Table
            head={["code", "What to do"]}
            rows={[
              [<C>try_again</C>, "Send the same request with the same key."],
              [
                <C>key_reused</C>,
                "This key belongs to a job with other data. Choose a new key for a new job.",
              ],
              [<C>over_order_total</C>, "The order would be refunded, or paid, more than it cost."],
              [<C>daily_limit</C>, "The daily limit of your business is used up. An admin can raise it."],
              [<C>rate_limited</C>, "More than 600 requests in a minute with one key. Wait a little."],
            ]}
          />
          <p>
            For every other language there is{" "}
            {SHOWCASE && !DASHBOARD ? (
              <>
                an OpenAPI file, which your own Lognity serves at <C>/v1/openapi.json</C>
              </>
            ) : (
              <a
                href={`${DASHBOARD ?? ""}/v1/openapi.json`}
                className="font-medium text-accent-ink underline"
              >
                openapi.json
              </a>
            )}
            .
          </p>
        </Step>

        <div className="mt-14 border-t border-line">
          <More title="Let customers claim a refund themselves">
            <p>
              Your server makes a link for one order and one amount. It works once and expires after a week.
              Show it on your page, or send it by email.
            </p>
            <CodeTabs tabs={code.link} />
            <Code title="On your page" code={code.widget} />
            <p>
              List your site under the allowed sites of your business, or the browser will not show the widget
              there.
            </p>
          </More>
          <More title="Connect a real payment, order or message service">
            <p>
              This copy works with a simulated service. A real one needs a small program of yours that answers
              two requests from the engine:
            </p>
            <Code
              title="The adapter"
              code={`POST /payments           Idempotency-Key: <key>   body: the job, with its type
  200 {"payment_id": "..."}   done
  503                         surely not done, try later
  4xx                         refused for good
  anything else               unclear, Lognity will ask

GET /payments/lookup     Idempotency-Key: <key>
                         X-Payment-Reference: <payment_reference>
  200 {"payment_id": "..."}   yes, it was done
  404 {"status": "NOT_FOUND"} no, it was not`}
            />
            <p>
              Point <C>PROVIDER_HOST</C> at it. Answer 503 only when you are certain that nothing happened.
            </p>
          </More>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}

const Step = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => (
  <section className="mt-12 space-y-5 border-t border-line pt-5 leading-relaxed text-soft">
    <h2 className="text-3xl font-semibold tracking-[-0.02em] text-ink">
      {n}. {title}
    </h2>
    {children}
  </section>
);
const Table = ({ head, rows }: { head: string[]; rows: ReactNode[][] }) => (
  <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={`Table: ${head.join(", ")}`}>
    <table className="w-full text-left text-[0.95rem]">
      <thead className="text-sm text-muted">
        <tr>
          {head.map((h) => (
            <th key={h} className="py-2 pr-4 font-medium">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-t border-line align-top">
            {r.map((c, j) => (
              <td key={j} className="py-2.5 pr-4">
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
const More = ({ title, children }: { title: string; children: ReactNode }) => (
  <details className="group border-b border-line">
    <summary className="flex cursor-pointer items-center gap-2 py-4 text-lg font-medium">
      <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden /> {title}
    </summary>
    <div className="space-y-5 pb-8 leading-relaxed text-soft">{children}</div>
  </details>
);
