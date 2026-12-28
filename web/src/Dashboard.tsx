import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router";
import { Shell } from "./components/Shell";
import { Button, RowsSkeleton } from "./components/ui";
import { api, showBusiness, type ApiError, type Me } from "./lib/api";
import { MeContext, useGet } from "./lib/hooks";
import { Business } from "./pages/Business";
import { Advanced } from "./pages/Advanced";
import { Connect } from "./pages/Connect";
import { Events } from "./pages/Events";
import { Home } from "./pages/Home";
import { Jobs } from "./pages/Jobs";
import { Lab } from "./pages/Lab";
import { Payments } from "./pages/Payments";
import { Playground } from "./pages/Playground";
import { Settings } from "./pages/Settings";
import { Simulator } from "./pages/Simulator";

// These two need the chart library, so the other pages do not wait for it.
const System = lazy(() => import("./pages/System"));

export default function Dashboard() {
  const { data: me, error, isPending, refetch } = useGet<Me>("/me");
  if ((error as ApiError | null)?.status === 401) return <Navigate to="/login" replace />;
  if (error && !me)
    return (
      <main className="grid min-h-dvh place-content-center gap-4 p-8 text-center">
        <p>{error.message}</p>
        <Button onClick={() => void refetch()}>Try again</Button>
      </main>
    );
  if (isPending || !me)
    return (
      <div className="mx-auto max-w-6xl">
        <RowsSkeleton />
      </div>
    );
  if (!me.business) return <NoBusiness email={me.email} />;
  showBusiness(me.business.id); // before the first request that needs it
  return (
    <MeContext value={me}>
      <Shell>
        <Suspense fallback={<RowsSkeleton />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/connect" element={<Connect />} />
            <Route path="/advanced" element={<Advanced />} />
            <Route path="/payments" element={<Payments />} />
            <Route path="/jobs" element={<Jobs />} />
            <Route path="/events" element={<Events />} />
            <Route path="/dead" element={<Navigate to="/app/jobs?state=DEAD" replace />} />
            <Route path="/business" element={<Business />} />
            <Route path="/lab" element={<Lab />} />
            <Route path="/playground" element={<Playground />} />
            <Route path="/provider" element={<Simulator />} />
            <Route path="/system" element={<System />} />
            <Route path="/settings/:tab?" element={<Settings />} />
            <Route path="*" element={<Navigate to="/app" replace />} />
          </Routes>
        </Suspense>
      </Shell>
    </MeContext>
  );
}

const NoBusiness = ({ email }: { email: string }) => (
  <main className="mx-auto grid min-h-dvh max-w-md content-center gap-4 p-8">
    <h1 className="text-3xl">You are not in a business yet</h1>
    <p className="text-soft">
      You are logged in as {email}, but no business has you as a member. Ask an admin for an invitation link
      and open it here.
    </p>
    <Button
      className="justify-self-start"
      onClick={() =>
        void api("/auth/logout", { method: "POST" }).finally(() => window.location.assign("/login"))
      }
    >
      Log out
    </Button>
  </main>
);
