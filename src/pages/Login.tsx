import { useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Brand } from "../components/Brand";
import { SiteScene } from "../components/SiteScene";
import { api, type User } from "../lib/api";
import { useAuth } from "../lib/auth";

interface Config { googleClientId: string | null; devLogin: boolean }

declare global {
  interface Window {
    google?: { accounts: { id: {
      initialize(o: { client_id: string; callback: (r: { credential: string }) => void }): void;
      renderButton(el: HTMLElement, o: Record<string, unknown>): void;
    } } };
  }
}

function loadGoogleScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts) return resolve();
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Could not reach Google. Check your internet connection."));
    document.head.appendChild(s);
  });
}

export default function Login() {
  const { user, setUser } = useAuth();
  const nav = useNavigate();
  const [config, setConfig] = useState<Config | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const googleBtn = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<Config>("/config").then(setConfig).catch(() => setError("The server is not reachable. Is it running?"));
  }, []);

  useEffect(() => {
    if (!config?.googleClientId || !googleBtn.current) return;
    loadGoogleScript()
      .then(() => {
        window.google!.accounts.id.initialize({
          client_id: config.googleClientId!,
          callback: async ({ credential }) => {
            setError(null);
            try {
              const r = await api<{ user: User }>("/auth/google", { method: "POST", body: JSON.stringify({ credential }) });
              setUser(r.user);
              nav("/app");
            } catch (e) {
              setError((e as Error).message);
            }
          },
        });
        window.google!.accounts.id.renderButton(googleBtn.current!, { theme: "filled_black", size: "large", text: "signin_with", shape: "rectangular", width: 320 });
      })
      .catch((e: Error) => setError(e.message));
  }, [config, nav, setUser]);

  async function devSignIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ user: User }>("/auth/dev", { method: "POST", body: JSON.stringify({ email: f.get("email"), name: f.get("name") }) });
      setUser(r.user);
      nav("/app");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (user) return <Navigate to="/app" replace />;

  return (
    <div className="login">
      <div className="login__art">
        <Brand />
        <SiteScene />
        <p>Real-time PPE compliance monitoring. Compliant workers are marked green; violations are marked red, named and logged.</p>
      </div>
      <div className="login__panel">
        <h1>Sign in</h1>
        <p>Use your organisation Google account. Access is managed by your administrator.</p>
        {error && <div className="notice notice--error" role="alert">{error}</div>}
        {config?.googleClientId && <div ref={googleBtn} />}
        {config && !config.googleClientId && (
          <div className="notice">Google sign-in is not set up on this server yet. An administrator must configure the Google OAuth Client ID.</div>
        )}
        {config?.devLogin && (
          <>
            <div className="divider">Development sign-in (local only)</div>
            <form onSubmit={devSignIn} style={{ display: "grid", gap: 14 }}>
              <div className="field">
                <label htmlFor="name">Name</label>
                <input id="name" name="name" autoComplete="name" placeholder="Rahim Sheikh" />
              </div>
              <div className="field">
                <label htmlFor="email">Email</label>
                <input id="email" name="email" type="email" required autoComplete="email" placeholder="admin@example.com" />
              </div>
              <button className="btn btn--primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
