import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes, Navigate } from "react-router-dom";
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

const Detect = lazy(() => import("./pages/Detect"));
const Events = lazy(() => import("./pages/Events"));
const Users = lazy(() => import("./pages/Users"));
const Lab = lazy(() => import("./pages/Lab"));
const Configuration = lazy(() => import("./pages/Configuration"));
const Organisations = lazy(() => import("./pages/Organisations"));
const TrainingData = lazy(() => import("./pages/TrainingData"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/login" element={<Login />} />
            <Route path="/set-password" element={<SetPassword />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/app" element={<Shell />}>
              <Route index element={<OrgOnly><Detect /></OrgOnly>} />
              <Route path="events" element={<OrgOnly><Events /></OrgOnly>} />
              <Route path="users" element={<AdminOnly><Users /></AdminOnly>} />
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
