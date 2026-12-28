// The customer's side: a page we host, also shown inside the widget.
import { ArrowRight, Check, CircleAlert, Loader } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ErrorText } from "../components/ui";
import { api } from "../lib/api";
import { money } from "../lib/format";

interface Link {
  platform: string;
  brand_color: string;
  order_id: string;
  amount_cents: number;
  currency: string;
  expired: boolean;
  claimed: boolean;
  refund: {
    status: "processing" | "paid" | "needs_attention" | "cancelled";
    payment_id: string | null;
    updated_at: string;
  } | null;
}
const REASONS = [
  "It arrived damaged",
  "It is not what I ordered",
  "It never arrived",
  "I changed my mind",
  "Something else",
];

// Black or white, whichever is easier to read on the platform's colour.
export function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#14201a" : "#ffffff";
}

export function Claim() {
  const { token = "" } = useParams();
  const embedded = useSearchParams()[0].has("embed");
  const path = `/links/${encodeURIComponent(token)}`;
  const client = useQueryClient();
  const box = useRef<HTMLDivElement>(null);
  const [reason, setReason] = useState("");
  const { data, error } = useQuery({
    queryKey: [path],
    queryFn: () => api<Link>(path),
    refetchInterval: (q) => {
      const l = q.state.data;
      return l?.claimed && (!l.refund || l.refund.status === "processing") ? 1200 : false;
    },
  });
  const claim = useMutation({
    mutationFn: () => api<Link>(`${path}/claim`, { method: "POST", body: { reason } }),
    retry: (n, err) => n < 20 && "canRetry" in err && !!err.canRetry, // the same request, so it is safe
    retryDelay: 1500,
    onSuccess: (link) => client.setQueryData([path], link),
  });
  const status = data?.refund?.status ?? (data?.claimed || claim.isPending ? "processing" : null);

  useEffect(() => {
    document.documentElement.dataset.theme = "light"; // the platform's own pages decide the look
  }, []);
  // Tells the page around the widget how tall we are and how it is going.
  useEffect(() => {
    if (!embedded || !box.current) return;
    const tell = () =>
      window.parent.postMessage(
        { from: "lognity", height: box.current?.offsetHeight, status: status ?? "ready" },
        "*",
      );
    const watch = new ResizeObserver(tell);
    watch.observe(box.current);
    tell();
    return () => watch.disconnect();
  }, [embedded, status]);

  const color = data?.brand_color ?? "#0f3d2e";
  return (
    <main className={embedded ? "bg-white" : "grid min-h-dvh place-items-center bg-bg p-4"}>
      <div
        ref={box}
        className={
          embedded ? "" : "w-full max-w-md overflow-hidden rounded-md border border-line bg-white shadow-sm"
        }
      >
        {error && !data ? (
          <div className="p-8">
            <ErrorText>{error.message}</ErrorText>
          </div>
        ) : !data ? (
          <div className="h-96" aria-label="Loading" />
        ) : (
          <>
            <header className="px-7 py-6" style={{ background: color, color: inkOn(color) }}>
              <p className="text-sm font-medium opacity-90">{data.platform}</p>
              <h1 className="mt-5 text-5xl font-bold tracking-[-0.03em] tabular-nums">
                {money(data.amount_cents, data.currency)}
              </h1>
              <p className="mt-1.5 opacity-90">Refund for order {data.order_id}</p>
            </header>
            <div className="px-7 py-6" aria-live="polite">
              {status ? (
                <Progress status={status} link={data} waiting={claim.failureCount > 0 && claim.isPending} />
              ) : data.expired ? (
                <p>This link has expired. Please ask {data.platform} for a new one.</p>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    claim.mutate();
                  }}
                >
                  <fieldset>
                    <legend className="mb-2 font-semibold">What went wrong?</legend>
                    {REASONS.map((r) => (
                      <label
                        key={r}
                        className="flex cursor-pointer items-center gap-3 border-b border-line py-2.5 last:border-0"
                      >
                        <input
                          type="radio"
                          name="reason"
                          required
                          className="size-4"
                          style={{ accentColor: color }}
                          checked={reason === r}
                          onChange={() => setReason(r)}
                        />{" "}
                        {r}
                      </label>
                    ))}
                  </fieldset>
                  <div className="mt-4">
                    <ErrorText>{claim.error?.message}</ErrorText>
                  </div>
                  <button
                    type="submit"
                    className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-md font-semibold"
                    style={{ background: color, color: inkOn(color) }}
                  >
                    Get my money back <ArrowRight className="size-4" aria-hidden />
                  </button>
                </form>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}

function Progress({
  status,
  link,
  waiting,
}: {
  status: NonNullable<Link["refund"]>["status"];
  link: Link;
  waiting: boolean;
}) {
  if (status === "paid")
    return (
      <div className="flex gap-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-ok text-white">
          <Check className="size-5" aria-hidden />
        </span>
        <div>
          <p className="display text-xl font-bold">Your refund is paid</p>
          <p className="mt-1 text-soft">
            Payment reference <span className="font-mono text-sm">{link.refund?.payment_id}</span>. You can
            close this page.
          </p>
        </div>
      </div>
    );
  if (status === "processing")
    return (
      <div className="flex gap-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-raised">
          <Loader className="size-5 animate-spin" aria-hidden />
        </span>
        <div>
          <p className="display text-xl font-bold">Sending your money</p>
          <p className="mt-1 text-soft">
            {waiting
              ? "This takes a little longer than usual. We keep trying, and you cannot be left out or paid twice."
              : "You can close this page. The refund goes on without it."}
          </p>
        </div>
      </div>
    );
  return (
    <div className="flex gap-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-raised">
        <CircleAlert className="size-5" aria-hidden />
      </span>
      <div>
        <p className="display text-xl font-bold">
          {status === "cancelled" ? "This refund was cancelled" : "This needs a person"}
        </p>
        <p className="mt-1 text-soft">
          Please contact {link.platform} and mention order {link.order_id}.
        </p>
      </div>
    </div>
  );
}
