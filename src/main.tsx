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
import Shell, { AdminOnly } from "./pages/Shell";

const Detect = lazy(() => import("./pages/Detect"));
const Events = lazy(() => import("./pages/Events"));
const Users = lazy(() => import("./pages/Users"));
const Lab = lazy(() => import("./pages/Lab"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/login" element={<Login />} />
            <Route path="/app" element={<Shell />}>
              <Route index element={<Detect />} />
              <Route path="events" element={<Events />} />
              <Route path="lab" element={<AdminOnly><Lab /></AdminOnly>} />
              <Route path="users" element={<AdminOnly><Users /></AdminOnly>} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  </StrictMode>,
);
