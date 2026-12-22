import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Brand } from "../components/Brand";
import { SiteScene } from "../components/SiteScene";
import { api, type User } from "../lib/api";
import { useAuth } from "../lib/auth";

/** Shared frame for Sign in, Forgot password and Set password. */
export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="login">
      <div className="login__art">
        <Brand />
        <SiteScene />
        <p>Real-time PPE compliance monitoring. Compliant workers are marked green; violations are marked red, named and logged.</p>
      </div>
      <div className="login__panel">{children}</div>
    </div>
  );
}

export default function Login() {
  const { user, setUser } = useAuth();
  const nav = useNavigate();
  const [mode, setMode] = useState<"signin" | "forgot">("signin");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");

  if (user) return <Navigate to={user.role === "master" ? "/app" : "/app/dashboard"} replace />;

  async function signIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ user: User }>("/auth/login", { method: "POST", body: JSON.stringify({ email, password: f.get("password") }) });
      setUser(r.user);
      nav(r.user.role === "master" ? "/app" : "/app/dashboard");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function forgot(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ message: string }>("/auth/forgot", { method: "POST", body: JSON.stringify({ email }) });
      setSent(r.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function switchMode(m: "signin" | "forgot") {
    setMode(m);
    setError(null);
    setSent(null);
  }

  return (
    <AuthFrame>
      {mode === "signin" ? (
        <>
          <div>
            <h1>Sign In</h1>
            <p>Use the email and password provided by your organisation's administrator.</p>
          </div>
          {error && <div className="notice notice--error" role="alert">{error}</div>}
          <form onSubmit={signIn} className="auth-form">
            <div className="field">
              <label htmlFor="email">Email</label>
              <input id="email" type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />
            </div>
            <div className="field">
              <div className="field__row">
                <label htmlFor="password">Password</label>
                <button type="button" className="link-btn" onClick={() => switchMode("forgot")}>Forgot password?</button>
              </div>
              <input id="password" name="password" type="password" required autoComplete="current-password" />
            </div>
            <button className="btn btn--primary" disabled={busy}>{busy ? "Signing In…" : "Sign In"}</button>
          </form>
          <p className="auth-foot">No account? Ask your organisation's SafetyNet administrator to add you.</p>
        </>
      ) : (
        <>
          <div>
            <h1>Reset Password</h1>
            <p>Enter your account email. We will send you a link to set a new password.</p>
          </div>
          {error && <div className="notice notice--error" role="alert">{error}</div>}
          {sent ? (
            <div className="notice notice--ok" role="status">{sent}</div>
          ) : (
            <form onSubmit={forgot} className="auth-form">
              <div className="field">
                <label htmlFor="femail">Email</label>
                <input id="femail" type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />
              </div>
              <button className="btn btn--primary" disabled={busy}>{busy ? "Sending…" : "Send Reset Link"}</button>
            </form>
          )}
          <button type="button" className="link-btn" onClick={() => switchMode("signin")}>Back to Sign In</button>
        </>
      )}
      <Link to="/" className="auth-home">SafetyNet Home</Link>
    </AuthFrame>
  );
}
