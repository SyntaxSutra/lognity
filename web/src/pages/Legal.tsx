import type { ReactNode } from "react";
import { Link } from "react-router";
import { useGet } from "../lib/hooks";
import { DASHBOARD, SHOWCASE } from "../lib/site";
import { SiteFooter, SiteHeader } from "./Landing";
import type { Setup } from "./Login";

// What these pages say must be true of the code. Change both together: see docs/design/security.md.
const Page = ({ title, lead, children }: { title: string; lead: string; children: ReactNode }) => (
  <>
    <SiteHeader />
    <main className="mx-auto w-full max-w-3xl px-5 pt-8 pb-24 sm:px-8">
      <h1 className="text-5xl font-semibold tracking-[-0.03em] sm:text-6xl">{title}</h1>
      <p className="mt-5 text-lg text-soft">{lead}</p>
      {children}
      <p className="mt-12 border-t border-line pt-5 text-sm text-muted">
        Last changed on 30 December 2026. Written in plain words by the maker of Lognity, not by a lawyer.
      </p>
    </main>
    <SiteFooter />
  </>
);
const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mt-12">
    <h2 className="text-2xl font-semibold">{title}</h2>
    <div className="mt-3 max-w-[65ch] space-y-3 text-soft">{children}</div>
  </section>
);
const Rows = ({ head, rows }: { head: [string, string]; rows: [string, string][] }) => (
  <table className="w-full text-left text-sm">
    <thead>
      <tr className="border-b border-line">
        {head.map((h) => (
          <th key={h} className="py-2 pr-4 font-medium text-ink">
            {h}
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      {rows.map(([a, b]) => (
        <tr key={a} className="border-b border-line align-top">
          <td className="py-2.5 pr-4 font-medium text-ink">{a}</td>
          <td className="py-2.5">{b}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

// The address is a setting of the server, so it is not in the code and everybody can use their own.
function WhomToAsk() {
  const contact = useGet<Setup>(SHOWCASE ? null : "/setup").data?.contact;
  const link = "font-medium text-accent-ink underline";
  if (contact)
    return (
      <>
        write to{" "}
        <a href={`mailto:${contact}`} className={`${link} break-words`}>
          {contact}
        </a>{" "}
        from the email of your account. An admin of your business can help too.
      </>
    );
  if (DASHBOARD)
    return (
      <>
        see{" "}
        <a href={`${DASHBOARD}/privacy`} className={link}>
          this page on the dashboard
        </a>
        , where accounts are kept. It says whom to ask.
      </>
    );
  return (
    <>
      ask an admin of your business or the person who invited you. They can pass it on to whoever runs the
      server.
    </>
  );
}

export const Privacy = () => (
  <Page
    title="Privacy"
    lead="Lognity keeps what it needs to do a job once, and to let the right people in. There are no ads and no tracking."
  >
    <Part title="Visiting the website">
      <p>
        You need no account to look around or to kill the demo server. The demo uses made-up refunds and asks
        you for nothing. Your network address is counted in memory, so that nobody can overload it, and is not
        saved by Lognity.
      </p>
      <p>
        The website is hosted by Vercel and the dashboard by Microsoft Azure in East Asia. Like every host,
        they see the network address of each visitor and may keep logs of their own.
      </p>
    </Part>
    <Part title="With an account">
      <Rows
        head={["What is kept", "Why, and for how long"]}
        rows={[
          [
            "Your email",
            "To log in, and so that your team sees who did what. As long as the account exists.",
          ],
          ["Your password", "Only a hash, from which the password cannot be read back."],
          [
            "Google or GitHub",
            "If you log in with them: your ID there and your email. No access to anything else there.",
          ],
          [
            "Second step",
            "If you turn it on: a random value for your app, and hashes of your recovery codes.",
          ],
          [
            "Jobs",
            "Order number, amount, currency, the note and every step. They are not deleted, because this record is what stops a second payment.",
          ],
          ["Refund links", "Removed 90 days after they were used or ran out. The refund they started stays."],
          [
            "Audit log",
            "Who changed what, and when. Nobody can edit it. When an account is deleted, a number takes the place of the email.",
          ],
        ]}
      />
      <p>
        Lognity never asks for card or bank details. Please do not type them, or other private details, into a
        note.
      </p>
    </Part>
    <Part title="Who can see it">
      <p>
        The people in your business, and whoever runs the server. Other businesses cannot. Nothing is sold.
        Your app gets messages only at the addresses that your admins entered. If emails are switched on, the
        mail service sees your address and the text of the email.
      </p>
    </Part>
    <Part title="Cookies">
      <Rows
        head={["Cookie", "What it does"]}
        rows={[
          ["lognity_session", "Keeps you logged in, for 7 days"],
          [
            "lognity_device",
            "Remembers that you logged in on this browser, so strangers who guess cannot lock you out. One year",
          ],
          ["lognity_step, lognity_signin", "Hold your place while you log in, for 10 minutes"],
        ]}
      />
      <p>
        Your browser also remembers small choices, such as light or dark. None of this follows you to other
        sites, and the website alone sets no cookies.
      </p>
    </Part>
    <Part title="Your data">
      <p>
        To see, correct or remove what is kept about you, <WhomToAsk />
      </p>
      <p>
        Deleting your account removes your email, password, logins and connected Google or GitHub. A business
        in which nobody else works is closed, with its keys and links. Two things stay: the jobs, and your
        email in the story of a job that you retried or cancelled by hand, because that log cannot change.
        Backups keep the old data until they are replaced.
      </p>
    </Part>
  </Page>
);

export const Terms = () => (
  <Page
    title="Terms"
    lead="Lognity is a student project in test mode. You may try it for free, with made-up data."
  >
    <Part title="No real money">
      <p>
        Lognity holds no money and moves none. Payments go to a simulator, or to the test mode of a payment
        service. Do not use it for real refunds, fees or orders, and do not rely on it for anything important.
      </p>
    </Part>
    <Part title="Please">
      <ul className="list-disc space-y-2 pl-5">
        <li>Use made-up names, orders and amounts. Never enter card or bank details.</li>
        <li>Keep your password and your API keys to yourself.</li>
        <li>
          Kill the demo server as often as the page allows. Do not attack anything else, overload it, or try
          to read other people's data.
        </li>
        <li>If you find a security problem, tell the person who runs the server before you tell others.</li>
      </ul>
    </Part>
    <Part title="No promises">
      <p>
        It may be slow, change, stop or lose data at any time. Nobody outside the project has checked its
        security. As far as the law allows, you use it at your own risk.
      </p>
    </Part>
    <Part title="Accounts">
      <p>
        An account that breaks these rules can be closed. You can stop using Lognity at any time.{" "}
        <Link to="/privacy" className="font-medium text-accent-ink underline">
          Privacy
        </Link>{" "}
        says what is kept.
      </p>
    </Part>
  </Page>
);
