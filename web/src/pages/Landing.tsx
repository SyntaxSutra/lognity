import { ArrowRight, ArrowUpRight } from "lucide-react";
import { useCallback, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { Logo } from "../components/Brand";
import { CodeTabs } from "../components/Code";
import { Log3D, type LogHandle } from "../components/Log3D";
import { Replay, type Phase } from "../components/Replay";
import { Walk } from "../components/Walk";
import type { Mood } from "../lib/log3d";
import { samples } from "../lib/samples";
import { API_AT, DASHBOARD, SHOWCASE } from "../lib/site";

const wrap = "mx-auto w-full max-w-6xl px-5 sm:px-8";

export function SiteHeader({ dark = false }: { dark?: boolean }) {
  const link = `rounded-md px-3 py-2 text-sm font-medium ${dark ? "text-birch/85 hover:text-birch" : "text-soft hover:text-ink"}`;
  return (
    <header className={`${wrap} relative z-10 flex h-20 items-center justify-between`}>
      <Link to="/"><Logo light={dark} /></Link>
      <nav aria-label="Site" className="flex items-center gap-1">
        {dark && <a href="#how" className={`${link} max-sm:hidden`}>How it works</a>}
        <Link to="/developers" className={`${link} max-sm:hidden`}>Developers</Link>
        {DASHBOARD && <a href={`${DASHBOARD}/app`} className={`${link} whitespace-nowrap`}>Log in</a>}
        <Link to="/app" className={`ml-1 rounded-md px-4 py-2 text-sm font-semibold whitespace-nowrap ${dark ? "bg-birch text-pine hover:bg-white" : "bg-accent-fill text-white hover:brightness-110"}`}>{SHOWCASE ? "See it work" : "Open dashboard"}</Link>
      </nav>
    </header>
  );
}
export const SiteFooter = () => (
  <footer className="bg-pine-deep py-10 text-sm text-birch/75">
    <div className={`${wrap} flex flex-wrap items-center justify-between gap-6`}>
      <Logo light />
      <nav aria-label="Footer" className="flex flex-wrap gap-6">
        <Link to="/developers" className="hover:text-birch">Developers</Link>
        {SHOWCASE ? <Link to="/app" className="hover:text-birch">See it work</Link> : <>
        <a href="/v1/openapi.json" className="hover:text-birch">OpenAPI file</a>
        <Link to="/app" className="hover:text-birch">Dashboard</Link></>}
      </nav>
    </div>
  </footer>
);

const MOODS: Record<Phase, Mood> = { run: "calm", down: "down", back: "back", done: "good" };
export function Landing() {
  const log = useRef<LogHandle>(null);
  const follow = useCallback((phase: Phase) => log.current?.mood(MOODS[phase]), []);
  return (
    <>
      <div className="relative overflow-hidden bg-pine text-birch">
        <div aria-hidden className="absolute inset-0 bg-[radial-gradient(circle_at_74%_36%,#1b5a44,transparent_46%)]" />
        <SiteHeader dark />
        <section className={`${wrap} relative grid gap-x-12 pt-6 pb-20 lg:grid-cols-[1fr_30rem] lg:items-center lg:pb-24`}>
          <div className="stagger">
            <h1 className="text-[clamp(3.2rem,8.5vw,6.2rem)] leading-[0.95] font-semibold tracking-[-0.035em]">Pay it back. Once.</h1>
            <p className="mt-7 max-w-[34rem] text-lg leading-relaxed text-birch/85 sm:text-xl">Lognity sends refunds for your shop or app. If a server dies while the money is moving, it finds out what happened before it does anything else. Your customer is paid, and not twice.</p>
            <div className="mt-9 flex flex-wrap gap-3">
              <Link to="/app" className="group flex h-12 items-center gap-2 rounded-md bg-birch px-6 font-semibold text-pine hover:bg-white">{SHOWCASE ? "Watch it work" : "Try it"} <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" aria-hidden /></Link>
              <Link to="/developers" className="flex h-12 items-center rounded-md border border-birch/35 px-6 font-semibold hover:border-birch">Add it to your platform</Link>
            </div>
          </div>
          <div className="min-w-0">
            <Log3D ref={log} className="relative -mx-5 h-72 sm:h-96 lg:-mx-20" flat="absolute top-1/2 left-1/2 w-96 -translate-1/2" />
            <div className="relative -mt-8 sm:-mt-14"><Replay onPhase={follow} /></div>
          </div>
        </section>
      </div>

      <section className={`reveal ${wrap} grid gap-10 py-20 lg:grid-cols-[1.1fr_1fr] lg:py-28`}>
        <h2 className="text-4xl leading-[1.02] font-bold tracking-[-0.035em] text-balance sm:text-5xl">The expensive bug is the one where nobody knows</h2>
        <div className="space-y-4 text-lg leading-relaxed text-soft">
          <p>Your server asks the bank to refund ₹499. The bank does it. Then the connection drops, or a deploy restarts the server, before the answer arrives.</p>
          <p>Try again, and you may pay twice. Don't, and the customer may get nothing. Most code guesses. <span className="font-semibold text-ink">Lognity writes the question down first, so after a crash it can ask the bank instead of guessing.</span></p>
        </div>
      </section>

      <section id="how" className={`${wrap} scroll-mt-6 pb-20 lg:pb-28`}>
        <h2 className="text-4xl leading-[1.02] font-bold tracking-[-0.035em] sm:text-5xl">Follow one refund</h2>
        <p className="mt-4 mb-10 max-w-[52ch] text-lg leading-relaxed text-soft">Asha sends back a ₹499 lamp. Choose what goes wrong, and watch what happens to the money.</p>
        <Walk />
      </section>

      <section className="border-y border-line bg-card">
        <dl className={`${wrap} grid sm:grid-cols-3`}>
          <Proof number="10,000" text="times we killed the server at a random moment" />
          <Proof number="22,845" text="jobs were accepted along the way" />
          <Proof number="0" text="were done twice, and 0 were lost" />
        </dl>
        <p className={`${wrap} pb-8 text-sm text-muted`}>Measured on 25 December 2026 on a laptop, against a simulated payment company that also refused calls and lost replies. The test comes with the code.</p>
      </section>

      <section className={`reveal ${wrap} py-20 lg:py-28`}>
        <h2 className="max-w-[16ch] text-4xl leading-[1.02] font-bold tracking-[-0.035em] sm:text-5xl">Two ways to add it</h2>
        <div className="mt-12 grid gap-14 lg:grid-cols-[1.25fr_1fr] lg:gap-16">
          <div className="min-w-0">
            <h3 className="display text-2xl font-bold tracking-tight">From your server</h3>
            <p className="mt-2 mb-6 max-w-[52ch] text-soft">One call per job. Name it with something you already have, such as the return's ID. Call again as often as you like: the name decides, not the number of calls.</p>
            <CodeTabs tabs={samples(API_AT).create} />
          </div>
          <div>
            <h3 className="display text-2xl font-bold tracking-tight">On your page</h3>
            <p className="mt-2 mb-6 text-soft">Make a link for one order and drop in the widget. The customer picks a reason and watches the money arrive. They cannot change the amount.</p>
            <WidgetPicture />
          </div>
        </div>
        <Link to="/developers" className="mt-12 inline-flex items-center gap-1.5 border-b-2 border-accent pb-0.5 text-lg font-semibold hover:border-ink">Read the five minute guide <ArrowUpRight className="size-5" aria-hidden /></Link>
      </section>

      <section className="bg-raised">
        <div className={`${wrap} grid gap-12 py-20 lg:grid-cols-[1fr_1.6fr] lg:py-28`}>
          <h2 className="text-4xl leading-[1.02] font-bold tracking-[-0.035em] sm:text-5xl">What it looks after for you</h2>
          <dl className="divide-y divide-line border-y border-line">
            <Feature name="A leaked key">Give your business a daily limit. Ten requests racing for the last rupee still cannot pass it.</Feature>
            <Feature name="Refunding too much">Say what the order cost, and all its refunds together can never be more than that.</Feature>
            <Feature name="Missed news">Every change is sent to your server, signed, and sent again for a day and a half if you are down.</Feature>
            <Feature name="Refunds that get stuck">They wait in one list with their full story, and one button tries again with the same name.</Feature>
            <Feature name="Proving it">Each step is a numbered line in the log. Nobody has to remember what happened last Tuesday.</Feature>
          </dl>
        </div>
      </section>

      <section className={`reveal ${wrap} py-20 lg:py-28`}>
        <h2 className="text-4xl font-bold tracking-[-0.035em] sm:text-5xl">Fair questions</h2>
        <div className="mt-10 max-w-3xl divide-y divide-line border-y border-line">
          <Question q="Does it move real money?">Not out of the box. It comes with a simulated payment company, so you can break things safely. To pay for real, you connect your payment company through a small adapter with two calls: pay, and "did you pay this?".</Question>
          <Question q="Can it promise that no refund is ever paid twice?">It promises that every try carries the same name, and that it asks before it tries again after an unclear answer. The payment company has to honour that name. Most large ones support this.</Question>
          <Question q="Where does my data live?">On your own server. Lognity runs there, and nothing is sent anywhere except the webhooks you set up.</Question>
          <Question q="Does it store card numbers?">No. It knows the order, the amount, the reason and your payment company's reference.</Question>
        </div>
      </section>
      <SiteFooter />
    </>
  );
}

const Proof = ({ number, text }: { number: string; text: string }) => (
  <div className="flex flex-col-reverse justify-end border-line py-10 max-sm:not-first:border-t sm:px-8 sm:first:pl-0 sm:not-first:border-l">
    <dt className="mt-2 max-w-[22ch] text-soft">{text}</dt>
    <dd className="display text-6xl font-extrabold tracking-[-0.05em] tabular-nums">{number}</dd>
  </div>
);
const Feature = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid gap-x-8 gap-y-1 py-5 sm:grid-cols-[13rem_1fr]"><dt className="display text-lg font-bold">{name}</dt><dd className="text-soft">{children}</dd></div>
);
const Question = ({ q, children }: { q: string; children: ReactNode }) => (
  <details className="group py-5">
    <summary className="display flex list-none items-center justify-between gap-4 text-lg font-bold">{q}<span aria-hidden className="text-2xl leading-none font-normal text-muted transition-transform group-open:rotate-45">+</span></summary>
    <p className="mt-3 max-w-[62ch] text-soft">{children}</p>
  </details>
);

// A still of the real widget on somebody's shop page.
const WidgetPicture = () => (
  <div role="img" aria-label="The widget on a shop's page: the amount, the order and a button to get the money back" className="rounded-md border border-line bg-card p-3 pb-0">
    <div className="mb-3 flex items-center gap-1.5"><span className="size-2 rounded-full bg-line" /><span className="size-2 rounded-full bg-line" /><span className="ml-2 h-5 flex-1 rounded-sm bg-raised px-2 text-xs leading-5 text-muted">kettleandco.example/orders/1042</span></div>
    <div className="mx-auto max-w-72 overflow-hidden rounded-t-md border border-b-0 border-line">
      <div className="bg-[#b4432f] px-5 py-4 text-white"><p className="text-xs">Kettle &amp; Co</p><p className="display mt-3 text-3xl font-bold tracking-tight">₹1,299.00</p><p className="text-sm">Refund for order 1042</p></div>
      <div className="bg-white px-5 pt-3 pb-5 text-sm text-[#14201a]">
        {["It arrived damaged", "It is not what I ordered"].map((r, i) => <p key={r} className="flex items-center gap-2 border-b border-[#d3dacf] py-2"><span className={`size-3 rounded-full border ${i ? "border-[#5b6860]" : "border-[4px] border-[#b4432f]"}`} />{r}</p>)}
        <p className="mt-4 rounded-md bg-[#b4432f] py-2 text-center font-semibold text-white">Get my money back</p>
      </div>
    </div>
  </div>
);
