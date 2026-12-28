import { useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  Check,
  ChevronsUpDown,
  CircleHelp,
  House,
  ListChecks,
  LogOut,
  Moon,
  PlugZap,
  Plus,
  Settings,
  Sun,
  Wrench,
} from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { api, openBusiness } from "../lib/api";
import { clock, explain } from "../lib/format";
import { useAction, useLiveUpdates, useMe, useOpenJob, useStatus } from "../lib/hooks";
import { useTheme } from "../lib/theme";
import { Logo } from "./Brand";
import { EngineBanner } from "./EngineBanner";
import { HealthButton } from "./Health";
import { JobDrawer } from "./JobDrawer";
import { Slide } from "./Slide";
import { showTour, Tour } from "./Tour";
import { Modal } from "./Dialog";
import { Button, Field, inputClass } from "./ui";

const TABS = [
  ["/app", "Home", House, "home"],
  ["/app/jobs", "Jobs", ListChecks, "jobs"],
  ["/app/connect", "Connect", PlugZap, "connect"],
] as const;

function Tabs({ phone = false }: { phone?: boolean }) {
  const dead = useStatus()?.dead ?? 0;
  return TABS.map(([to, label, Icon, id]) => (
    <NavLink
      key={to}
      to={to}
      end={to === "/app"}
      data-tour={id}
      className={({ isActive }) =>
        phone
          ? `relative flex flex-1 flex-col items-center gap-0.5 py-2 text-xs font-medium ${isActive ? "text-accent-ink" : "text-soft"}`
          : `flex h-16 items-center gap-2 px-3 font-medium transition-colors ${isActive ? "text-ink" : "text-soft hover:text-ink"}`
      }
    >
      <Icon className={phone ? "size-5" : "size-[1.125rem]"} aria-hidden />
      {label}
      {id === "jobs" && dead > 0 && (
        <span
          className={`rounded-md bg-[#b3261e] px-1.5 text-xs leading-5 font-semibold text-white tabular-nums ${phone ? "absolute top-1 left-[calc(50%+0.5rem)]" : ""}`}
        >
          <span className="sr-only">, needs attention: </span>
          {dead}
        </span>
      )}
    </NavLink>
  ));
}

export function Shell({ children }: { children: ReactNode }) {
  const connected = useLiveUpdates();
  const status = useStatus();
  const { pathname } = useLocation();
  // With braces: newer browsers return a promise here, and React would call it as a clean-up.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <div className="min-h-dvh max-md:pb-20">
      <a
        href="#content"
        className="sr-only z-50 rounded-md bg-card p-3 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to the content
      </a>
      <header className="sticky top-0 z-20 border-b border-line bg-bg">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4 sm:gap-3 sm:px-6">
          <Link to="/app" aria-label="Lognity home" className="shrink-0 max-sm:[&_.name]:hidden">
            <Logo />
          </Link>
          <Switcher />
          <nav aria-label="Main" className="relative ml-3 hidden gap-1 self-stretch md:flex">
            <Tabs />
            <Slide className="-bottom-px h-0.5 bg-ink" />
          </nav>
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <span
              className="hidden border-r border-line pr-3 text-sm text-muted lg:inline"
              title="No real money moves"
            >
              Test mode
            </span>
            <HealthButton connected={connected} status={status} />
            <Notices />
            <Profile />
          </div>
        </div>
      </header>
      <main id="content" className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <EngineBanner />
        {/* The tabs inside Settings belong to one page. */}
        <div key={pathname.split("/")[2] ?? ""} className="page">
          {children}
        </div>
      </main>
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <Tabs phone />
        <Slide className="-top-px h-0.5 bg-accent" />
      </nav>
      <JobDrawer />
      <Tour />
    </div>
  );
}

const menuClass = "anim-fade z-50 rounded-md border border-line bg-card p-1.5 shadow-lg";
const iconButton =
  "relative grid size-9 shrink-0 place-items-center rounded-md text-soft hover:bg-card hover:text-ink";

function Notices() {
  const status = useStatus();
  const [, openJob] = useOpenJob();
  const [seen, setSeen] = useState(() => Number(localStorage.getItem("seen-notice") ?? 0));
  const notices = status?.notices ?? [];
  const newest = notices[0]?.seq ?? 0;
  const unread = notices.filter((n) => n.seq > seen).length;
  const markSeen = () => {
    localStorage.setItem("seen-notice", String(newest));
    setSeen(newest);
  };
  return (
    <DropdownMenu.Root onOpenChange={(open) => !open && markSeen()}>
      <DropdownMenu.Trigger
        className={iconButton}
        aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}
      >
        <Bell className="size-[1.125rem]" />
        {unread > 0 && (
          <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-bad ring-2 ring-bg" />
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          className={`${menuClass} w-[min(20rem,calc(100vw-2rem))]`}
        >
          <DropdownMenu.Label className="px-3 py-2 text-sm font-semibold">Notifications</DropdownMenu.Label>
          {notices.length === 0 && (
            <p className="px-3 pb-3 text-sm text-muted">
              Crashes, pauses and jobs that need you will show here.
            </p>
          )}
          {notices.map((n) => {
            const job = n.job_id !== "engine";
            return (
              <DropdownMenu.Item
                key={n.seq}
                onSelect={() => job && openJob(n.job_id)}
                className="flex cursor-pointer gap-3 rounded-md px-3 py-2 text-sm outline-none data-highlighted:bg-raised"
              >
                <span
                  className={`mt-1.5 size-2 shrink-0 rounded-full ${n.seq > seen ? "bg-accent" : "bg-line"}`}
                  aria-hidden
                />
                <span className="flex-1">
                  {explain({ type: n.type, data: {} }, n.job_type ?? undefined).title}
                  <span className="block text-xs text-muted">{clock(n.at)}</span>
                </span>
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function Profile() {
  const { email, business, owner } = useMe();
  const client = useQueryClient();
  const navigate = useNavigate();
  const logout = async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    client.clear();
    window.location.assign("/login");
  };
  const [theme, toggleTheme] = useTheme();
  const items = [
    [theme === "dark" ? "Use light colours" : "Use dark colours", theme === "dark" ? Sun : Moon, toggleTheme],
    ["Show the tour", CircleHelp, showTour],
    ["Settings", Settings, () => void navigate("/app/settings")],
    ["Advanced tools", Wrench, () => void navigate("/app/advanced")],
    ["Log out", LogOut, () => void logout()],
  ] as const;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label="Your account and more"
        className="grid size-9 shrink-0 place-items-center rounded-md border border-line bg-card text-sm font-semibold uppercase hover:border-ink"
      >
        {email[0]}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={8} className={`${menuClass} w-60`}>
          <DropdownMenu.Label className="px-3 py-2 text-sm">
            <span className="block min-w-0">
              <span className="block truncate font-medium">{email}</span>
              <span className="text-muted">
                {business?.role}
                {owner && ", owner of this server"}
              </span>
            </span>
          </DropdownMenu.Label>
          {items.map(([label, Icon, run]) => (
            <DropdownMenu.Item
              key={label}
              onSelect={run}
              className="flex cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-sm outline-none data-highlighted:bg-raised"
            >
              <Icon className="size-4" aria-hidden /> {label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

// Which business is on screen. Somebody who works for one sees only its name.
function Switcher() {
  const { business, businesses, owner } = useMe();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const add = useAction(() =>
    api<{ id: number }>("/businesses", { method: "POST", body: { name } }).then((b) =>
      openBusiness(b.id, "/app/connect"),
    ),
  );
  const look = "flex h-9 min-w-0 items-center gap-1.5 border-l border-line pl-2 text-soft sm:pl-3";
  const text = <span className="max-w-32 truncate sm:max-w-44">{business!.name}</span>;
  if (businesses.length === 1 && !owner) return <span className={look}>{text}</span>;
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          aria-label={`Business: ${business!.name}. Change it`}
          className={`${look} hover:text-ink`}
        >
          {text}
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted" aria-hidden />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={8}
            className={`${menuClass} w-[min(16rem,calc(100vw-2rem))]`}
          >
            <DropdownMenu.RadioGroup
              className="max-h-[min(20rem,50dvh)] overflow-y-auto"
              value={String(business!.id)}
              onValueChange={(id) => openBusiness(Number(id))}
            >
              {businesses.map((b) => (
                <DropdownMenu.RadioItem
                  key={b.id}
                  value={String(b.id)}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm outline-none data-highlighted:bg-raised"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{b.name}</span>
                    <span className="text-muted">{b.role}</span>
                  </span>
                  <DropdownMenu.ItemIndicator>
                    <Check className="size-4 text-accent-ink" aria-hidden />
                  </DropdownMenu.ItemIndicator>
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
            {owner && (
              <DropdownMenu.Item
                onSelect={() => setAdding(true)}
                className="mt-1 flex cursor-pointer items-center gap-2 border-t border-line px-3 py-2.5 text-sm outline-none data-highlighted:bg-raised"
              >
                <Plus className="size-4" aria-hidden /> Add a business
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Modal
        title="Add a business"
        note="It gets its own jobs, API keys, webhooks and people. Nobody from your other businesses can see them."
        open={adding}
        onOpenChange={setAdding}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <Field label="Name" hint="Customers see it on refund pages.">
            <input
              required
              maxLength={60}
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Button type="submit" tone="primary" className="w-full" busy={add.isPending}>
            Add business
          </Button>
        </form>
      </Modal>
    </>
  );
}
