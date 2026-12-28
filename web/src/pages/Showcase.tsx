import { Code } from "../components/Code";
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
        <p className="mt-3 mb-5 max-w-[60ch] text-soft">
          This address is only the website. The dashboard needs the engine, which keeps its log on a disk, so
          it runs on your own computer or server. With Docker installed, get the code and run this in its
          folder:
        </p>
        <Code
          title="Terminal"
          code={"docker compose up\n\n# the first start takes a few minutes, then open http://localhost:8080"}
        />
        <p className="mt-4 text-sm text-muted">Test mode only. Lognity never holds money or card details.</p>
      </main>
      <SiteFooter />
    </>
  );
}
