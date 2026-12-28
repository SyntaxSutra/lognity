import { Cpu, Database, HardDrive, Landmark, LayoutDashboard, Server, type LucideIcon } from "lucide-react";
import { useReducedMotion } from "motion/react";

export interface FlowState {
  engine: "up" | "down" | "paused";
  provider: boolean;
  busy: boolean; // refunds are moving right now
}

type Name = "client" | "api" | "engine" | "log" | "provider" | "db";
const NODES: Record<Name, { icon: LucideIcon; title: string; sub: string }> = {
  client: { icon: LayoutDashboard, title: "Dashboard", sub: "sends a refund" },
  api: { icon: Server, title: "API", sub: "checks who asks" },
  engine: { icon: Cpu, title: "Engine", sub: "" },
  log: { icon: HardDrive, title: "Log on disk", sub: "decides what is true" },
  provider: { icon: Landmark, title: "Provider", sub: "" },
  db: { icon: Database, title: "PostgreSQL", sub: "a copy to search" },
};
interface Layout {
  size: [number, number];
  at: Record<Name, [number, number]>; // centres
}
const WIDE: Layout = {
  size: [920, 236],
  at: {
    client: [84, 60],
    api: [312, 60],
    engine: [564, 60],
    provider: [836, 60],
    log: [564, 192],
    db: [312, 192],
  },
};
const NARROW: Layout = {
  size: [350, 400],
  at: {
    client: [84, 40],
    api: [84, 146],
    engine: [84, 252],
    log: [84, 358],
    provider: [266, 252],
    db: [266, 146],
  },
};
const LINKS: { from: Name; to: Name; label: string; dy?: number }[] = [
  { from: "client", to: "api", label: "refund" },
  { from: "api", to: "engine", label: "with a key" },
  { from: "engine", to: "log", label: "1. write" },
  { from: "engine", to: "provider", label: "2. pay" },
  { from: "api", to: "db", label: "copy" },
];
const W = 164;
const H = 62;

function Picture({ state, layout, className }: { state: FlowState; layout: Layout; className: string }) {
  const still = useReducedMotion();
  const down = state.engine === "down";
  const engineColor = down
    ? "var(--color-bad)"
    : state.engine === "up"
      ? "var(--color-ok)"
      : "var(--color-warn)";
  const sub = (n: Name) =>
    n === "engine"
      ? { up: "running", down: "stopped", paused: "paused" }[state.engine]
      : n === "provider"
        ? state.provider
          ? "knows each key"
          : "not available"
        : NODES[n].sub;
  const cut = (n: Name) => (n === "engine" && down) || (n === "provider" && !state.provider);

  return (
    <svg
      viewBox={`0 0 ${layout.size[0]} ${layout.size[1]}`}
      className={className}
      role="img"
      aria-label={`How a refund travels. The engine is ${sub("engine")}, the provider ${sub("provider")}.`}
    >
      {LINKS.map(({ from, to, label }, i) => {
        const [x1, y1] = layout.at[from];
        const [x2, y2] = layout.at[to];
        const broken = cut(from) || cut(to);
        const flat = y1 === y2;
        const path = `M${x1} ${y1}L${x2} ${y2}`;
        return (
          <g key={label}>
            <path
              d={path}
              stroke={broken ? "var(--color-bad)" : "var(--color-line)"}
              strokeWidth="2"
              strokeDasharray={broken ? "3 7" : undefined}
            />
            {!still && !broken && state.busy && state.engine === "up" && (
              <circle r="4" fill="var(--color-accent-ink)">
                <animateMotion dur="1.5s" begin={`${i * 0.28}s`} repeatCount="indefinite" path={path} />
              </circle>
            )}
            <text
              x={flat ? (x1 + x2) / 2 : x1 + 10}
              y={flat ? y1 - 9 : (y1 + y2) / 2 + 4}
              textAnchor={flat ? "middle" : "start"}
              className="fill-muted text-[12px]"
            >
              {flat && Math.abs(x2 - x1) < 200 ? "" : label}
            </text>
          </g>
        );
      })}
      {(Object.keys(NODES) as Name[]).map((n) => {
        const { icon: Icon, title } = NODES[n];
        const [x, y] = layout.at[n];
        const live = n === "engine" || n === "provider";
        const color = n === "engine" ? engineColor : cut(n) ? "var(--color-bad)" : "var(--color-ok)";
        return (
          <g key={n} transform={`translate(${x - W / 2} ${y - H / 2})`}>
            {n === "engine" && !still && state.engine !== "up" && (
              <rect
                x="-5"
                y="-5"
                width={W + 10}
                height={H + 10}
                rx="17"
                fill="none"
                stroke={engineColor}
                strokeOpacity="0.5"
              >
                <animate
                  attributeName="stroke-opacity"
                  values="0.6;0.1;0.6"
                  dur="1.2s"
                  repeatCount="indefinite"
                />
              </rect>
            )}
            <rect
              width={W}
              height={H}
              rx="12"
              fill="var(--color-raised)"
              stroke={live ? color : "var(--color-line)"}
              strokeWidth={live ? 1.5 : 1}
            />
            <Icon x="13" y="20" width="21" height="21" color="var(--color-accent-ink)" />
            <text x="45" y="27" className="fill-ink text-[14px] font-semibold">
              {title}
            </text>
            <text x="45" y="45" className="fill-soft text-[11.5px]">
              {sub(n)}
            </text>
            {live && <circle cx={W - 15} cy="15" r="4" fill={color} />}
          </g>
        );
      })}
    </svg>
  );
}

// The same picture in two shapes, because the wide one is unreadable on a phone.
export const FlowMap = ({ state }: { state: FlowState }) => (
  <>
    <Picture state={state} layout={WIDE} className="hidden w-full sm:block" />
    <Picture state={state} layout={NARROW} className="mx-auto w-full max-w-md sm:hidden" />
  </>
);
