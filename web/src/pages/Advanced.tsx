import {
  Banknote,
  BookOpen,
  FlaskConical,
  Gauge,
  Landmark,
  Repeat,
  ScrollText,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router";
import { Tilt } from "../components/Tilt";
import { useMe } from "../lib/hooks";
import { PageTitle } from "../components/ui";

const TOOLS: [string, string, string, LucideIcon][] = [
  ["/app/payments", "Payment records", "What the payment side wrote down, compared with our log", Banknote],
  ["/app/lab", "Crash Laboratory", "Nine exact moments to stop the server", FlaskConical],
  [
    "/app/provider",
    "Simulator",
    "Make the payment side slow or unreliable, or see your connection",
    Landmark,
  ],
  ["/app/playground", "Same key twice", "Send one request many times", Repeat],
  ["/app/events", "The log", "Every record in the order it was written", ScrollText],
  ["/app/system", "Metrics", "Speed, memory and disk", Gauge],
  ["/developers", "Developer guide", "Everything the API can do", BookOpen],
];

const OWNER_ONLY = ["/app/provider", "/app/system"];

export const Advanced = () => {
  const { owner } = useMe();
  return (
    <>
      <PageTitle
        title="Advanced tools"
        note="You do not need these to use Lognity. They show how it works inside."
      />
      <ul className="stagger grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {TOOLS.filter(([to]) => owner || !OWNER_ONLY.includes(to)).map(([to, name, text, Icon]) => {
          const inside = (
            <>
              <Icon className="mt-0.5 size-5 shrink-0 text-accent-ink" aria-hidden />
              <span>
                <span className="block font-semibold">{name}</span>
                <span className="text-sm text-soft">{text}</span>
              </span>
            </>
          );
          const look =
            "flex h-full gap-3 rounded-md border border-line bg-card p-4 transition-[border-color,box-shadow] hover:border-accent hover:shadow-lg";
          return (
            <li key={to}>
              <Tilt className="h-full">
                <Link to={to} className={look}>
                  {inside}
                </Link>
              </Tilt>
            </li>
          );
        })}
      </ul>
    </>
  );
};
