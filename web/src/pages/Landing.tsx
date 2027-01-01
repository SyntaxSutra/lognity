import { ArrowUpRight } from "lucide-react";
import { type ReactNode } from "react";
import { Link } from "react-router";
import { Logo } from "../components/Brand";
import { CodeTabs } from "../components/Code";
import { CrashShow } from "../components/CrashShow";
import { Protection } from "../components/Protection";
import { Walk } from "../components/Walk";
import { publicCrash } from "../lib/crash";
import { samples } from "../lib/samples";
import { API_AT, CODE_AT, DASHBOARD, SHOWCASE } from "../lib/site";
import { usePublicCrashIsLive } from "../lib/use-crash";

const wrap = "mx-auto w-full max-w-6xl px-5 sm:px-8";

export function SiteHeader({ dark = false }: { dark?: boolean }) {
  const link = `rounded-md px-3 py-2 text-sm font-medium ${dark ? "text-birch/85 hover:text-birch" : "text-soft hover:text-ink"}`;
  const main = `ml-1 rounded-md px-4 py-2 text-sm font-semibold whitespace-nowrap ${dark ? "bg-birch text-pine hover:bg-white" : "bg-accent-fill text-white hover:brightness-110"}`;
  return (
    <header className={`${wrap} relative z-10 flex h-20 items-center justify-between`}>
      <Link to="/">
        <Logo light={dark} />
      </Link>
      <nav aria-label="Site" className="flex items-center gap-1">
        {dark && (
          <a href="#how" className={`${link} max-sm:hidden`}>
            How it works
          </a>
        )}
        <Link to="/shop" className={`${link} max-sm:hidden`}>
          In a shop
        </Link>
        <Link to="/developers" className={`${link} max-sm:hidden`}>
          Developers
        </Link>
        {DASHBOARD && (
          <Link to="/app" className={`${link} max-lg:hidden`}>
            See it work
          </Link>
        )}
        <a href={CODE_AT} className={`${link} max-md:hidden`}>
          Code
        </a>
        {DASHBOARD ? (
          <>
            <a href={`${DASHBOARD}/app`} className={`${link} whitespace-nowrap max-[22rem]:hidden`}>
              Log in
            </a>
            <a href={`${DASHBOARD}/signup`} className={main}>
              Create account
            </a>
          </>
        ) : (
          <Link to="/app" className={main}>
            {SHOWCASE ? "See it work" : "Open dashboard"}
          </Link>
        )}
      </nav>
    </header>
  );
}
export const SiteFooter = () => (
  <footer className="bg-pine-deep py-10 text-sm text-birch/75">
    <div className={`${wrap} flex flex-wrap items-center justify-between gap-6`}>
      <Logo light />
      <nav aria-label="Footer" className="-my-2 flex flex-wrap gap-x-6 *:py-2">
        <Link to="/shop" className="hover:text-birch">
          In a shop
        </Link>
        <Link to="/developers" className="hover:text-birch">
          Developers
        </Link>
        {SHOWCASE ? (
          <Link to="/app" className="hover:text-birch">
            See it work
          </Link>
        ) : (
          <>
            <a href="/v1/openapi.json" className="hover:text-birch">
              OpenAPI file
            </a>
            <Link to="/app" className="hover:text-birch">
              Dashboard
            </Link>
          </>
        )}
        <a href={CODE_AT} className="hover:text-birch">
          Code on GitHub
        </a>
        <Link to="/privacy" className="hover:text-birch">
          Privacy
        </Link>
        <Link to="/terms" className="hover:text-birch">
          Terms
        </Link>
      </nav>
    </div>
  </footer>
);

export function Landing() {
  const live = usePublicCrashIsLive();
  return (
    <>
      <div className="relative overflow-hidden bg-pine text-birch">
        <div
          aria-hidden
          className="absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_52%,#1d6149,transparent_75%)]"
        />
        <SiteHeader dark />
        <section className={`${wrap} relative pt-4 pb-14 sm:pt-6 lg:pb-20`}>
          <div className="grid items-end gap-x-12 gap-y-4 lg:grid-cols-[1.35fr_1fr]">
            <h1 className="text-[clamp(2.4rem,min(6.4vw,10svh),5rem)] leading-[0.98] font-semibold tracking-[-0.035em]">
              Kill the server. <span className="whitespace-nowrap">It still pays once.</span>
            </h1>
            <p className="max-w-[36rem] text-lg leading-relaxed text-birch/85 lg:pb-1.5">
              Lognity runs refunds and payments for your app. If a server dies while the money is moving, it
              finds out what happened before it does anything else.
            </p>
          </div>
          <div className="mt-2">
            <CrashShow source={live ? publicCrash : null}>
              <Link
                to="/developers"
                className="flex h-13 items-center rounded-lg border border-birch/35 px-6 font-semibold hover:border-birch max-sm:w-full max-sm:justify-center"
              >
                Add it to your app
              </Link>
            </CrashShow>
          </div>
        </section>
      </div>

      <section className={`later ${wrap} py-20 lg:py-28`}>
        <h2 className="mb-10 max-w-[22ch] text-4xl leading-[1.02] font-bold tracking-[-0.035em] text-balance sm:text-5xl">
          Switch the protection off, and money goes out twice
        </h2>
        <Protection />
        <p className="mt-12 border-t border-line pt-6 text-lg text-soft">
          The longest run with the protection on:{" "}
          <b className="font-semibold text-ink">10,000 kills, 22,845 jobs, 0 done twice and 0 lost.</b> The
          test comes with the code.
        </p>
      </section>

      <section className={`later reveal ${wrap} grid gap-10 py-20 lg:grid-cols-[1.1fr_1fr] lg:py-28`}>
        <h2 className="text-4xl leading-[1.02] font-bold tracking-[-0.035em] text-balance sm:text-5xl">
          The expensive bug is the one where nobody knows
        </h2>
        <div className="space-y-4 text-lg leading-relaxed text-soft">
          <p>
            Your server asks the bank to refund ₹499. The bank does it. Then the connection drops, or a deploy
            restarts the server, before the answer arrives.
          </p>
          <p>
            Try again, and you may pay twice. Don't, and the customer may get nothing. Most code guesses.{" "}
            <span className="font-semibold text-ink">
              Lognity writes the question down first, so after a crash it can ask the bank instead of
              guessing.
            </span>
          </p>
        </div>
      </section>

      <section className="later bg-raised">
        <div className={`${wrap} grid gap-12 py-20 lg:grid-cols-[1fr_1.6fr] lg:py-28`}>
          <div>
            <h2 className="text-4xl leading-[1.02] font-bold tracking-[-0.035em] sm:text-5xl">
              Who needs this
            </h2>
            <p className="mt-5 max-w-[40ch] text-lg leading-relaxed text-soft">
              Developers whose app does something that must not happen twice. The app gives each action a
              name, such as the number of the return, and Lognity does one name once.{" "}
            </p>
          </div>
          <dl className="divide-y divide-line border-y border-line">
            <Feature name="Online shops">
              A customer presses <i>Refund</i> three times on a slow phone. One refund leaves the bank.
            </Feature>
            <Feature name="Schools and clubs">
              The fee page freezes, and a parent pays again. It is the same fee, so it is taken once.
            </Feature>
            <Feature name="Food and delivery">
              The kitchen's system does not answer. The order is sent again, and cooked once.
            </Feature>
            <Feature name="Booking and support">
              A reminder is retried after a fault. The customer gets one message, not five.
            </Feature>
            <Feature name="People who learn this">
              Crash it at nine exact moments and read each step. All the code is open.
            </Feature>
          </dl>
        </div>
      </section>

      <section id="how" className={`later ${wrap} scroll-mt-6 pb-20 lg:pb-28`}>
        <h2 className="text-4xl leading-[1.02] font-bold tracking-[-0.035em] sm:text-5xl">
          Follow one refund
        </h2>
        <p className="mt-4 mb-10 max-w-[52ch] text-lg leading-relaxed text-soft">
          Asha sends back a ₹499 lamp. Choose what goes wrong, and watch what happens to the money.
        </p>
        <Walk />
        <Link
          to="/shop"
          className="mt-10 inline-flex items-center gap-1.5 border-b-2 border-accent pb-0.5 text-lg font-semibold hover:border-ink"
        >
          See what it does to a shop's bank account <ArrowUpRight className="size-5" aria-hidden />
        </Link>
      </section>

      <section className={`later reveal ${wrap} py-20 lg:py-28`}>
        <h2 className="max-w-[16ch] text-4xl leading-[1.02] font-bold tracking-[-0.035em] sm:text-5xl">
          Two ways to add it
        </h2>
        <div className="mt-12 grid gap-14 lg:grid-cols-[1.25fr_1fr] lg:gap-16">
          <div className="min-w-0">
            <h3 className="display text-2xl font-bold tracking-tight">From your server</h3>
            <p className="mt-2 mb-6 max-w-[52ch] text-soft">
              One call per job. Name it with something you already have, such as the return's ID. Call again
              as often as you like: the name decides, not the number of calls.
            </p>
            <CodeTabs tabs={samples(API_AT).create} />
          </div>
          <div>
            <h3 className="display text-2xl font-bold tracking-tight">On your page</h3>
            <p className="mt-2 mb-6 text-soft">
              Make a link for one order and drop in the widget. The customer picks a reason and watches the
              money arrive. They cannot change the amount.
            </p>
            <WidgetPicture />
          </div>
        </div>
        <Link
          to="/developers"
          className="mt-12 inline-flex items-center gap-1.5 border-b-2 border-accent pb-0.5 text-lg font-semibold hover:border-ink"
        >
          Read the five minute guide <ArrowUpRight className="size-5" aria-hidden />
        </Link>
      </section>

      <section className="later bg-raised">
        <div className={`${wrap} grid gap-12 py-20 lg:grid-cols-[1fr_1.6fr] lg:py-28`}>
          <h2 className="text-4xl leading-[1.02] font-bold tracking-[-0.035em] sm:text-5xl">
            What it looks after for you
          </h2>
          <dl className="divide-y divide-line border-y border-line">
            <Feature name="A leaked key">
              Give your business a daily limit. Ten requests racing for the last rupee still cannot pass it.
            </Feature>
            <Feature name="Refunding too much">
              Say what the order cost, and all its refunds together can never be more than that.
            </Feature>
            <Feature name="Missed news">
              Every change is sent to your server, signed, and sent again for a day and a half if you are
              down.
            </Feature>
            <Feature name="Refunds that get stuck">
              They wait in one list with their full story, and one button tries again with the same name.
            </Feature>
            <Feature name="Proving it">
              Each step is a numbered line in the log. Nobody has to remember what happened last Tuesday.
            </Feature>
          </dl>
        </div>
      </section>

      <section className={`later reveal ${wrap} grid gap-10 pt-20 lg:grid-cols-[1fr_1.6fr] lg:pt-28`}>
        <h2 className="text-4xl leading-[1.02] font-bold tracking-[-0.035em] sm:text-5xl">How it is built</h2>
        <div className="space-y-4 text-lg leading-relaxed text-soft">
          <p>
            An engine in C++17 writes each step to its own log on disk before it acts. A Node and TypeScript
            API keeps a copy in PostgreSQL for searching, and React shows it.
          </p>
          <p>
            Every change runs unit, API, browser and crash tests, with two checkers for memory and thread
            mistakes. One test takes the protection away and must fail.
          </p>
          <p className="flex flex-wrap gap-x-8 gap-y-3 pt-2">
            {[
              ["Read the code", ""],
              ["How the log works", "/blob/main/docs/design/design.md"],
              ["What it cannot do", "#limits"],
            ].map(([name, path]) => (
              <a
                key={name}
                href={CODE_AT + path}
                className="inline-flex items-center gap-1.5 border-b-2 border-accent pb-0.5 font-semibold text-ink hover:border-ink"
              >
                {name} <ArrowUpRight className="size-5" aria-hidden />
              </a>
            ))}
          </p>
        </div>
      </section>

      <section className={`later reveal ${wrap} py-20 lg:py-28`}>
        <h2 className="text-4xl font-bold tracking-[-0.035em] sm:text-5xl">Fair questions</h2>
        <div className="mt-10 max-w-3xl divide-y divide-line border-y border-line">
          <Question q="Does it move real money?">
            Not out of the box. It comes with a simulated payment company, so you can break things safely. To
            pay for real, you connect your payment company through a small adapter with two calls: pay, and
            "did you pay this?".
          </Question>
          <Question q="Can it promise that no refund is ever paid twice?">
            It promises that every try carries the same name, and that it asks before it tries again after an
            unclear answer. The payment company has to honour that name. Most large ones support this.
          </Question>
          <Question q="Where does my data live?">
            On the server where your account is. You can try it on ours with made-up orders, or run it on your
            own. Nothing is sent anywhere except the webhooks you set up.
          </Question>
          <Question q="Does it store card numbers?">
            No. It knows the order, the amount, the reason and your payment company's reference.
          </Question>
        </div>
      </section>
      <SiteFooter />
    </>
  );
}

const Feature = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid gap-x-8 gap-y-1 py-5 sm:grid-cols-[13rem_1fr]">
    <dt className="display text-lg font-bold">{name}</dt>
    <dd className="text-soft">{children}</dd>
  </div>
);
const Question = ({ q, children }: { q: string; children: ReactNode }) => (
  <details className="group py-5">
    <summary className="display flex list-none items-center justify-between gap-4 text-lg font-bold">
      {q}
      <span
        aria-hidden
        className="text-2xl leading-none font-normal text-muted transition-transform group-open:rotate-45"
      >
        +
      </span>
    </summary>
    <p className="mt-3 max-w-[62ch] text-soft">{children}</p>
  </details>
);

// A still of the real widget on somebody's shop page.
const WidgetPicture = () => (
  <div
    role="img"
    aria-label="The widget on a shop's page: the amount, the order and a button to get the money back"
    className="rounded-md border border-line bg-card p-3 pb-0"
  >
    <div className="mb-3 flex items-center gap-1.5">
      <span className="size-2 rounded-full bg-line" />
      <span className="size-2 rounded-full bg-line" />
      <span className="ml-2 h-5 flex-1 rounded-sm bg-raised px-2 text-xs leading-5 text-muted">
        kettleandco.example/orders/1042
      </span>
    </div>
    <div className="mx-auto max-w-72 overflow-hidden rounded-t-md border border-b-0 border-line">
      <div className="bg-[#b4432f] px-5 py-4 text-white">
        <p className="text-xs">Kettle &amp; Co</p>
        <p className="display mt-3 text-3xl font-bold tracking-tight">₹1,299.00</p>
        <p className="text-sm">Refund for order 1042</p>
      </div>
      <div className="bg-white px-5 pt-3 pb-5 text-sm text-[#14201a]">
        {["It arrived damaged", "It is not what I ordered"].map((r, i) => (
          <p key={r} className="flex items-center gap-2 border-b border-[#d3dacf] py-2">
            <span
              className={`size-3 rounded-full border ${i ? "border-[#5b6860]" : "border-[4px] border-[#b4432f]"}`}
            />
            {r}
          </p>
        ))}
        <p className="mt-4 rounded-md bg-[#b4432f] py-2 text-center font-semibold text-white">
          Get my money back
        </p>
      </div>
    </div>
  </div>
);
