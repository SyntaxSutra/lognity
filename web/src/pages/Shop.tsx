// What Lognity changes for a shop: one customer, one tap, and the shop's bank account with
// and without it. The shop is made up. The refund, the crash and the payment numbers are not.
import { BatteryMedium, Check, CircleCheck, CircleX, LampDesk, RotateCcw, Signal } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router";
import { publicCrash, type CrashRun } from "../lib/crash";
import { money, whole } from "../lib/format";
import { DASHBOARD } from "../lib/site";
import { DONE, useCrash, usePublicCrashIsLive } from "../lib/use-crash";
import { SiteFooter, SiteHeader } from "./Landing";

const PRICE = 49_900;
const OPENING = 1_000_000;
const rupees = (cents: number) => money(cents, "INR");
const minus = (cents: number) => `−${rupees(cents)}`;

const WITHOUT = [
  "Waiting for a customer",
  "Asks the bank to refund Asha",
  "Writes nothing down",
  "The bank paid",
  "Server killed. It never saw the bank's answer",
  "Server back. It remembers nothing",
  "Tries again, and the bank pays again",
  "Asha was paid twice, and nobody noticed",
];
const WITH = [
  "Waiting for a customer",
  "Hands the refund to Lognity",
  "Lognity writes it down first",
  "The bank paid",
  "Server killed. It never saw the bank's answer",
  "Server back. Its log says: not finished",
  "Asks the bank first. It was paid already",
  "Asha was paid once",
];

export function Shop() {
  const isLive = usePublicCrashIsLive();
  const crash = useCrash(isLive ? publicCrash : null);
  const { beat, run, drawn, queued, live, over, failed, paid } = crash;
  const books = useRef<HTMLDivElement>(null);
  // On a phone the shop's money is below the button, and that is what there is to see.
  const showBooks = () => {
    const box = books.current;
    if (!box || box.getBoundingClientRect().top < window.innerHeight / 2) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
  };
  const measured = over && live && !failed ? run : null;
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-6xl px-5 pt-4 pb-24 sm:px-8">
        <h1 className="text-4xl leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:text-5xl">
          One tap in a shop's app. Watch the shop's money.
        </h1>
        <p className="mt-4 max-w-[70ch] text-lg text-soft">
          You are Asha, and you sent back a lamp. Ask for your money. The shop's server is killed right after
          the bank paid.
        </p>

        <div
          data-shop={live ? "live" : "drawing"}
          data-beat={beat}
          className="mt-8 grid items-start gap-10 lg:grid-cols-[19rem_minmax(0,1fr)] lg:gap-14"
        >
          <Phone crash={crash} onStart={showBooks} />
          <div ref={books} className="min-w-0 scroll-mt-4">
            <div className="grid gap-4 md:grid-cols-2 md:gap-5">
              <Book
                name="The shop without Lognity"
                beat={beat}
                text={WITHOUT[beat]!}
                paid={paid[0]}
                ids={measured && [...measured.careless].reverse()}
                failed={failed}
              />
              <Book
                name="The shop with Lognity"
                beat={beat}
                text={WITH[beat]!}
                paid={paid[1]}
                ids={measured && measured.ledger}
                failed={failed}
              />
            </div>
            <p role="status" className="sr-only">
              {failed
                ? "The test did not finish"
                : over
                  ? `Without Lognity the shop paid ${rupees(paid[0] * PRICE)}. With Lognity it paid ${rupees(paid[1] * PRICE)}.`
                  : beat === 4
                    ? "The server was killed."
                    : ""}
            </p>
            <p className="mt-5 max-w-[70ch] text-soft">
              {failed
                ? "The test did not finish, so there is no result to show. Nothing is wrong with your browser. Try it again."
                : drawn
                  ? `This time it is a drawing in your browser: ${drawn}.`
                  : queued
                    ? "Somebody else is using the test server. You are next."
                    : live
                      ? "The shop and its balance are made up. The refund, the crash and the payment numbers come from a real test server. Play money only."
                      : "A drawing in your browser. No server is killed and no money moves."}
            </p>
            {live && run && !failed && <Times run={run} beat={beat} />}
          </div>
        </div>

        <Month />

        <section className="mt-20 border-t border-line pt-10">
          <h2 className="text-3xl font-semibold tracking-tight">What the shop had to change</h2>
          <p className="mt-3 max-w-[62ch] text-lg text-soft">
            One call. Instead of asking the bank itself, the shop's server gives the refund to Lognity with a
            name it already has, such as the number of the return.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              to="/developers"
              className="flex h-12 items-center rounded-lg bg-accent-fill px-6 font-semibold text-white hover:brightness-110 max-sm:w-full max-sm:justify-center"
            >
              Add it to your app
            </Link>
            <a
              href={`${DASHBOARD ?? ""}/app`}
              className="flex h-12 items-center rounded-lg border border-line bg-card px-6 font-semibold hover:border-accent max-sm:w-full max-sm:justify-center"
            >
              Open the dashboard
            </a>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}

// The customer's side. She sees the same thing whether or not the shop loses money.
function Phone({ crash, onStart }: { crash: ReturnType<typeof useCrash>; onStart: () => void }) {
  const { beat, running, over, failed, queued, start } = crash;
  const says = queued
    ? "You are next"
    : beat < 4
      ? "Asking the shop"
      : beat === 4
        ? "The shop is not answering"
        : "Still working on it";
  return (
    <section
      aria-label="Asha's phone"
      className="mx-auto w-full max-w-[19rem] rounded-[2rem] border-[7px] border-[#141a16] bg-white text-[#14201a] shadow-lift"
    >
      <div className="flex items-center justify-between px-5 pt-2.5 text-xs font-medium" aria-hidden>
        9:41
        <span className="flex gap-1">
          <Signal className="size-3.5" />
          <BatteryMedium className="size-3.5" />
        </span>
      </div>
      <p className="px-5 pt-4 text-sm font-semibold text-[#a33a27]">Kettle &amp; Co</p>
      <h2 className="px-5 text-2xl font-bold tracking-tight">Your order</h2>
      <div className="mx-5 mt-4 grid h-24 place-items-center rounded-lg bg-[#f3e3d6]">
        <LampDesk className="size-12 text-[#a33a27]" strokeWidth={1.25} aria-hidden />
      </div>
      <div className="mx-5 mt-4 flex items-baseline justify-between gap-3">
        <span className="font-semibold">Desk lamp</span>
        <span className="tabular-nums">{rupees(PRICE)}</span>
      </div>
      <p className="mx-5 mt-0.5 text-sm text-[#5b6860]">Order 2046. We have it back</p>
      <div className="mx-5 mt-4 flex min-h-14 items-center border-t border-[#d3dacf] pt-3 text-sm">
        {over ? (
          failed ? (
            "Something went wrong with this test."
          ) : (
            <span className="anim-rise flex items-start gap-2">
              <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-[#0f6b4a] text-white">
                <Check className="size-3.5" aria-hidden />
              </span>
              <span>
                <b className="font-semibold">Refund complete.</b> Asha sees this either way.
              </span>
            </span>
          )
        ) : running ? (
          <span key={says} className="anim-rise">
            {says}…
          </span>
        ) : (
          "Tap below to get your money back."
        )}
      </div>
      <div className="p-5 pt-3">
        <button
          type="button"
          disabled={running}
          onClick={() => {
            void start();
            onStart();
          }}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#a33a27] font-semibold text-white outline-offset-4 transition hover:bg-[#8a2f1f] active:scale-[0.98] disabled:cursor-default disabled:bg-[#7a6d66]"
        >
          {over && <RotateCcw className="size-4" aria-hidden />}
          {over ? "Try it again" : running ? "Please wait" : "Get my money back"}
        </button>
      </div>
    </section>
  );
}

// The shop's side: its bank account, line by line.
function Book({
  name,
  beat,
  text,
  paid,
  ids,
  failed,
}: {
  name: string;
  beat: number;
  text: string;
  paid: number;
  ids: string[] | null;
  failed: boolean;
}) {
  const over = beat === DONE && !failed;
  const good = paid === 1;
  const dead = beat === 4;
  const Icon = good ? CircleCheck : CircleX;
  return (
    <section
      aria-label={name}
      className={`flex flex-col rounded-lg border bg-card p-4 shadow-card transition-colors sm:p-5 duration-500 ${over ? (good ? "border-ok" : "border-bad") : dead ? "border-bad" : "border-line"}`}
    >
      <h2 className="font-sans! font-semibold">{name}</h2>
      <p
        key={text}
        className={`anim-rise mt-1 min-h-12 ${dead || (over && !good) ? "text-bad-ink" : "text-soft"}`}
      >
        {failed ? "The test did not finish" : text}
      </p>
      <table className="mt-2 w-full sm:mt-4 text-sm">
        <caption className="sr-only">Bank account of {name.toLowerCase()}</caption>
        <tbody className="tabular-nums">
          <tr className="border-y border-line">
            <th scope="row" className="py-2.5 text-left font-normal">
              Money before
            </th>
            <td className="text-right">{rupees(OPENING)}</td>
          </tr>
          {[0, 1].map((i) => (
            <tr
              key={i}
              className={`h-12 border-b border-line sm:h-14 ${i < paid && !failed ? "anim-new" : ""}`}
            >
              {i < paid && !failed ? (
                <>
                  <th scope="row" className={`text-left font-normal ${i ? "text-bad-ink" : ""}`}>
                    {i ? "The same refund again" : "Refund to Asha"}
                    <span className="block font-mono text-xs text-muted">
                      {ids?.[i] ?? "sent by the bank"}
                    </span>
                  </th>
                  <td className={`text-right ${i ? "font-semibold text-bad-ink" : ""}`}>{minus(PRICE)}</td>
                </>
              ) : (
                <td colSpan={2} />
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="pt-3 text-left font-semibold">
              Money now
            </th>
            <td className="display pt-3 text-right text-2xl font-semibold tabular-nums">
              {rupees(OPENING - (failed ? 0 : paid) * PRICE)}
            </td>
          </tr>
        </tfoot>
      </table>
      <p className="mt-2 min-h-7 text-lg sm:mt-4 font-semibold">
        {over && (
          <span
            className={`anim-pop flex origin-left items-center gap-2 ${good ? "text-ok-ink" : "text-bad-ink"}`}
          >
            <Icon className="size-5 shrink-0" aria-hidden />
            {good ? "Nothing lost" : `${rupees((paid - 1) * PRICE)} lost`}
          </span>
        )}
      </p>
    </section>
  );
}

// The steps are slowed down on the page, so the real times stand here.
const STEPS: [CrashRun["steps"][number]["code"], number, string][] = [
  ["sent", 1, "Refund sent"],
  ["saved", 2, "Written in Lognity's log"],
  ["crash", 4, "Server found dead"],
  ["recovered", 5, "Server back, log read"],
  ["checked", 6, "Bank asked: paid already"],
  ["result", 7, "Bank's record compared"],
];
function Times({ run, beat }: { run: CrashRun; beat: number }) {
  const first = run.steps[0]?.at ?? 0;
  const rows = STEPS.flatMap(([code, from, name]) => {
    const step = run.steps.find((s) => s.code === code);
    return step && beat >= from ? [{ code, name, ms: step.at - first }] : [];
  });
  return (
    <section className="mt-6 border-t border-line pt-5">
      <h2 className="text-xl font-semibold">What the test server really did</h2>
      <p className="mt-1 text-sm text-muted">
        Measured with Lognity, in thousandths of a second. The page shows it slower.
      </p>
      <ol className="mt-3 grid gap-x-10 text-sm sm:grid-cols-2">
        {rows.map((r) => (
          <li key={r.code} className="anim-rise flex justify-between gap-4 border-b border-line py-2">
            {r.name}
            <span className="font-mono tabular-nums">{whole(r.ms)} ms</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Month() {
  const [times, setTimes] = useState(20);
  return (
    <section className="mt-20 grid gap-x-14 gap-y-8 border-t border-line pt-10 lg:grid-cols-2">
      <div>
        <h2 className="text-3xl font-semibold tracking-tight">Over a month, it adds up</h2>
        <p className="mt-3 max-w-[52ch] text-lg text-soft">
          Nobody complains about being paid twice, so the shop finds out late or never. Choose how many
          refunds are cut off at this moment.
        </p>
        <p className="mt-3 text-sm text-muted">
          This is a calculation, not a measurement: the number you choose, times {rupees(PRICE)}. The zero
          needs a payment company that honours the name of a refund. Most large ones do.
        </p>
      </div>
      <div>
        <label htmlFor="times" className="flex items-baseline justify-between gap-4 font-medium">
          Refunds cut off in a month
          <output htmlFor="times" className="display text-2xl font-semibold tabular-nums">
            {times}
          </output>
        </label>
        <input
          id="times"
          type="range"
          min={1}
          max={200}
          value={times}
          onChange={(e) => setTimes(Number(e.target.value))}
          className="mt-3 h-6 w-full accent-accent-fill"
        />
        <dl className="mt-5 divide-y divide-line border-y border-line">
          <div className="flex items-baseline justify-between gap-4 py-3">
            <dt>Paid twice without Lognity</dt>
            <dd className="display text-2xl font-semibold text-bad-ink tabular-nums">
              {rupees(times * PRICE)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 py-3">
            <dt>Paid twice with Lognity</dt>
            <dd className="display text-2xl font-semibold text-ok-ink tabular-nums">{rupees(0)}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
