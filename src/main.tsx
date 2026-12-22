import { StrictMode, lazy as reactLazy, Suspense, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes, Navigate, useLocation } from "react-router-dom";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow-semi-condensed/600.css";
import "@fontsource/barlow-semi-condensed/700.css";
import "./styles/app.css";
import { AuthProvider } from "./lib/auth";
import Landing from "./pages/Landing";
import Login from "./pages/Login";
import Shell, { AdminOnly, MasterOnly, OrgOnly } from "./pages/Shell";
import SetPassword from "./pages/SetPassword";
import { Privacy, Terms } from "./pages/Legal";

/**
 * Lazy page loader. After a new release the old page files no longer exist, so an open tab
 * cannot load them and the page stays blank. Then reload once to get the new release.
 */
function lazy<T extends ComponentType<object>>(load: () => Promise<{ default: T }>) {
  return reactLazy(() => load().then((m) => { sessionStorage.removeItem("sn.reloaded"); return m; }).catch((err) => {
    if (!sessionStorage.getItem("sn.reloaded")) {
      sessionStorage.setItem("sn.reloaded", "1");
      location.reload();
      return new Promise<{ default: T }>(() => {});
    }
    throw err;
  }));
}

const Detect = lazy(() => import("./pages/Detect"));
const Events = lazy(() => import("./pages/Events"));
const Analytics = lazy(() => import("./pages/Analytics"));
const Users = lazy(() => import("./pages/Users"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Lab = lazy(() => import("./pages/Lab"));
const Configuration = lazy(() => import("./pages/Configuration"));
const Organisations = lazy(() => import("./pages/Organisations"));
const TrainingData = lazy(() => import("./pages/TrainingData"));

/** C-DAC watermark, top right of every page except the home page. */
function CdacMark() {
  return useLocation().pathname === "/" ? null : <img className="cdac-mark" src="/logos/cdac.png" alt="" aria-hidden="true" />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <BrowserRouter>
        <CdacMark />
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/login" element={<Login />} />
            <Route path="/set-password" element={<SetPassword />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/app" element={<Shell />}>
              <Route index element={<OrgOnly><Detect /></OrgOnly>} />
              <Route path="dashboard" element={<OrgOnly><Dashboard /></OrgOnly>} />
              <Route path="events" element={<OrgOnly><Events /></OrgOnly>} />
              <Route path="events/analytics" element={<OrgOnly><Analytics /></OrgOnly>} />
              <Route path="organisation" element={<AdminOnly><Users /></AdminOnly>} />
              <Route path="users" element={<Navigate to="/app/organisation" replace />} />
              <Route path="configuration" element={<AdminOnly><Configuration /></AdminOnly>} />
              <Route path="organisations" element={<MasterOnly><Organisations /></MasterOnly>} />
              <Route path="lab" element={<MasterOnly><Lab /></MasterOnly>} />
              <Route path="training-data" element={<MasterOnly><TrainingData /></MasterOnly>} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  </StrictMode>,
);
