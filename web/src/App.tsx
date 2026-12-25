import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router";
import { Claim } from "./pages/Claim";

// A customer who opens a refund link should not have to load the dashboard.
const Dashboard = lazy(() => import("./Dashboard"));
const Landing = lazy(() => import("./pages/Landing").then((m) => ({ default: m.Landing })));
const Developers = lazy(() => import("./pages/Developers").then((m) => ({ default: m.Developers })));
const Login = lazy(() => import("./pages/Login").then((m) => ({ default: m.Login })));
const Join = lazy(() => import("./pages/Login").then((m) => ({ default: m.Join })));
const Reset = lazy(() => import("./pages/Login").then((m) => ({ default: m.Reset })));

export const App = () => (
  <Suspense fallback={null}>
  <Routes>
    <Route path="/" element={<Landing />} />
    <Route path="/developers" element={<Developers />} />
    <Route path="/login" element={<Login />} />
    <Route path="/signup" element={<Login isNew />} />
    <Route path="/join" element={<Join />} />
    <Route path="/reset" element={<Reset />} />
    <Route path="/r/:token" element={<Claim />} />
    <Route path="/app/*" element={<Dashboard />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>
  </Suspense>
);
