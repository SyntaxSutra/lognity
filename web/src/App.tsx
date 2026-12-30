import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router";
import { SHOWCASE } from "./lib/site";
import { Claim } from "./pages/Claim";

// A customer who opens a refund link should not have to load the dashboard.
const Dashboard = lazy(() => import("./Dashboard"));
const Landing = lazy(() => import("./pages/Landing").then((m) => ({ default: m.Landing })));
const Developers = lazy(() => import("./pages/Developers").then((m) => ({ default: m.Developers })));
const Shop = lazy(() => import("./pages/Shop").then((m) => ({ default: m.Shop })));
const Showcase = lazy(() => import("./pages/Showcase").then((m) => ({ default: m.Showcase })));
const Login = lazy(() => import("./pages/Login").then((m) => ({ default: m.Login })));
const Join = lazy(() => import("./pages/Login").then((m) => ({ default: m.Join })));
const Forgot = lazy(() => import("./pages/Login").then((m) => ({ default: m.Forgot })));
const Privacy = lazy(() => import("./pages/Legal").then((m) => ({ default: m.Privacy })));
const Terms = lazy(() => import("./pages/Legal").then((m) => ({ default: m.Terms })));
const Reset = lazy(() => import("./pages/Login").then((m) => ({ default: m.Reset })));

export const App = () => (
  <Suspense fallback={null}>
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/developers" element={<Developers />} />
      <Route path="/shop" element={<Shop />} />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="/terms" element={<Terms />} />
      {SHOWCASE ? (
        ["/app/*", "/login", "/signup"].map((path) => <Route key={path} path={path} element={<Showcase />} />)
      ) : (
        <>
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Login isNew />} />
          <Route path="/join" element={<Join />} />
          <Route path="/forgot" element={<Forgot />} />
          <Route path="/reset" element={<Reset />} />
          <Route path="/r/:token" element={<Claim />} />
          <Route path="/app/*" element={<Dashboard />} />
        </>
      )}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  </Suspense>
);
