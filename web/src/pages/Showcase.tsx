import { Code } from "../components/Code";
import { CODE_AT, DASHBOARD } from "../lib/site";
import { SiteFooter, SiteHeader } from "./Landing";

// Stands where the dashboard would be, on a website that has no server behind it.
export function Showcase() {
  return (
    <>
      <SiteHeader />
      <main className="stagger mx-auto w-full max-w-5xl px-5 pt-6 pb-24 sm:px-8">
        <h1 className="text-4xl font-semibold tracking-[-0.03em] sm:text-6xl">See it work</h1>
        <p className="mt-4 max-w-[60ch] text-lg text-soft">
          A real recording, 90 seconds, without sound: kill the server in the middle of a refund, switch the
          protection off and on, send one request ten times, and connect an app.
        </p>
        <video
          className="mt-8 aspect-video w-full rounded-md border border-line bg-raised"
          controls
          muted
          playsInline
          preload="metadata"
          poster="/how-to.jpg"
          aria-label="The dashboard in use, without sound"
        >
          <source src="/how-to.mp4" type="video/mp4" />
        </video>
        <h2 className="mt-14 text-3xl font-semibold">Use it yourself</h2>
        {DASHBOARD && (
          <>
            <p className="mt-3 max-w-[60ch] text-soft">
              Create an account with GitHub, name your business, and send a first refund. It costs nothing,
              and only play money moves. Use made-up orders, because this is a test server.
            </p>
            <a
              href={`${DASHBOARD}/signup`}
              className="mt-5 inline-flex h-12 items-center rounded-lg bg-accent-fill px-6 font-semibold text-white hover:brightness-110"
            >
              Create account
            </a>
          </>
        )}
        <h3 className="mt-10 text-xl font-semibold">Or on your own computer</h3>
        <p className="mt-2 mb-5 max-w-[60ch] text-soft">
          With Git and Docker installed, this gets{" "}
          <a href={CODE_AT} className="font-medium text-accent-ink underline">
            the code
          </a>{" "}
          and starts everything:
        </p>
        <Code
          title="Terminal"
          code={`git clone ${CODE_AT}.git\ncd lognity\ndocker compose up\n\n# the first start takes a few minutes, then open http://localhost:8080`}
        />
        <p className="mt-4 text-sm text-muted">Test mode only. Lognity never holds money or card details.</p>
      </main>
      <SiteFooter />
    </>
  );
}
