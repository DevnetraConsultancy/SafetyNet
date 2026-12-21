import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, type User } from "../lib/api";
import { useAuth } from "../lib/auth";
import { AuthFrame } from "./Login";

/** Opened from the welcome email (new user) or the reset email. */
export default function SetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const { user: current, setUser, logout } = useAuth();
  const [confirmedSwitch, setConfirmedSwitch] = useState(false);
  const nav = useNavigate();
  const [info, setInfo] = useState<{ purpose: string; email: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ purpose: string; email: string; name: string }>(`/auth/token?token=${encodeURIComponent(token)}`)
      .then(setInfo)
      .catch((e: Error) => setError(e.message));
  }, [token]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get("password") !== f.get("confirm")) return setError("The two passwords do not match.");
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ user: User }>("/auth/set-password", { method: "POST", body: JSON.stringify({ token, password: f.get("password") }) });
      setUser(r.user);
      nav("/app");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const isNew = info?.purpose === "invite";
  // Someone else is signed in on this browser (e.g. the administrator who created this account).
  const otherSession = !!current && !!info && current.email.toLowerCase() !== info.email.toLowerCase() && !confirmedSwitch;
  return (
    <AuthFrame>
      <div>
        <h1>{isNew ? "Set Your Password" : "Choose a New Password"}</h1>
        {info && <p>{isNew ? `Welcome, ${info.name}. ` : ""}Account: <strong>{info.email}</strong></p>}
      </div>
      {error && <div className="notice notice--error" role="alert">{error}</div>}
      {otherSession && (
        <div className="notice" role="alert">
          <p>This browser is signed in as <b>{current!.email}</b>. This link is for <b>{info!.email}</b>.</p>
          <p style={{ marginTop: 8 }}>Usually the new user should open the link on their own device. To continue here, sign out of {current!.email} first.</p>
          <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
            <button className="btn btn--primary btn--sm" onClick={async () => { await logout(); setConfirmedSwitch(true); }}>Sign Out and Continue</button>
            <Link className="btn btn--ghost btn--sm" to="/app">Stay Signed In</Link>
          </div>
        </div>
      )}
      {info && !otherSession && (
        <form onSubmit={submit} className="auth-form">
          <input type="email" autoComplete="username" value={info.email} readOnly hidden />
          <div className="field">
            <label htmlFor="password">New Password</label>
            <input id="password" name="password" type="password" required minLength={8} autoComplete="new-password" aria-describedby="pw-hint" />
            <small id="pw-hint" className="field__hint">At least 8 characters, with letters and numbers.</small>
          </div>
          <div className="field">
            <label htmlFor="confirm">Confirm Password</label>
            <input id="confirm" name="confirm" type="password" required autoComplete="new-password" />
          </div>
          <button className="btn btn--primary" disabled={busy}>{busy ? "Saving…" : "Save Password and Sign In"}</button>
        </form>
      )}
      {!info && error && <Link to="/login" className="link-btn">Go to Sign In</Link>}
    </AuthFrame>
  );
}
