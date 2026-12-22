import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { Modal } from "../components/Modal";

interface Org { id: string; name: string; created_at: string; users: number; cameras: number; admins: string | null; training_opt_out: number }
interface MailStatus { clientSecretSet: boolean; sender: string | null }

const day = (s: string) => { const d = new Date(s.replace(" ", "T") + "Z"); return `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`; };

/** Master Administrator: every organisation using SafetyNet, and the email connection. */
export default function Organisations() {
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const [mail, setMail] = useState<MailStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<{ org: string; email: string } | null>(null);
  const [params, setParams] = useSearchParams();
  const [mailMsg, setMailMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(() => {
    api<{ orgs: Org[]; mail: MailStatus }>("/master/orgs")
      .then((r) => { setOrgs(r.orgs); setMail(r.mail); })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  // Result of the Gmail connection (Google sends the browser back here).
  useEffect(() => {
    const g = params.get("gmail");
    if (!g) return;
    setMailMsg(g === "connected"
      ? { ok: true, text: `Gmail connected. Emails will be sent from ${params.get("sender")}.` }
      : { ok: false, text: `Gmail was not connected: ${params.get("reason") ?? "unknown error"}` });
    setParams({}, { replace: true });
  }, [params, setParams]);

  async function setTraining(o: Org, optOut: boolean) {
    setError(null);
    try {
      await api(`/master/orgs/${o.id}/training`, { method: "PUT", body: JSON.stringify({ opt_out: optOut }) });
    } catch (e) {
      setError((e as Error).message);
    }
    load();
  }

  async function testMail() {
    setMailMsg(null);
    try {
      await api("/master/gmail/test", { method: "POST" });
      setMailMsg({ ok: true, text: "Test email sent. Check the inbox of the master account." });
    } catch (e) {
      setMailMsg({ ok: false, text: (e as Error).message });
    }
  }

  async function disconnect() {
    setMailMsg(null);
    try {
      await api("/master/gmail/disconnect", { method: "POST" });
    } catch (e) {
      setMailMsg({ ok: false, text: (e as Error).message });
    }
    load();
  }

  const totalUsers = orgs?.reduce((n, o) => n + o.users, 0) ?? 0;
  const totalCams = orgs?.reduce((n, o) => n + o.cameras, 0) ?? 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Organisations</h1>
          <p>Every organisation using SafetyNet. Create an organisation with its first administrator; that administrator then adds their own employees.</p>
        </div>
        <button className="btn btn--primary" onClick={() => setAdding(true)}>Add Organisation</button>
      </div>
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}

      {orgs && (
        <div className="stat-row">
          <div className="stat"><b>{orgs.length}</b><span>Organisations</span></div>
          <div className="stat"><b>{totalUsers}</b><span>Users</span></div>
          <div className="stat"><b>{totalCams}</b><span>Cameras</span></div>
        </div>
      )}

      {orgs && (orgs.length === 0 ? (
        <div className="panel empty"><strong>No Organisations Yet</strong>Add the first organisation and its administrator.</div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Organisation</th><th>Administrators</th><th>Users</th><th>Cameras</th><th>Model Training</th><th>Created</th></tr></thead>
            <tbody>
              {orgs.map((o) => (
                <tr key={o.id}>
                  <td><b>{o.name}</b></td>
                  <td>{o.admins ?? <span className="muted">—</span>}</td>
                  <td className="mono">{o.users}</td>
                  <td className="mono">{o.cameras}</td>
                  <td>
                    <select aria-label={`Model Training for ${o.name}`} value={o.training_opt_out ? "out" : "in"} onChange={(e) => setTraining(o, e.target.value === "out")}>
                      <option value="in">Snapshots Used</option>
                      <option value="out">Opted Out</option>
                    </select>
                  </td>
                  <td className="muted">{day(o.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      {mail && (
        <section className="panel" style={{ marginTop: 22 }}>
          <h2>Email Sending</h2>
          <p className="panel__hint">Welcome and password-reset emails are sent through Gmail.</p>
          {mailMsg && <div className={`notice ${mailMsg.ok ? "notice--ok" : "notice--error"}`} role="status" style={{ marginBottom: 12 }}>{mailMsg.text}</div>}
          {mail.sender ? (
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <span className="pill pill--ok">Connected</span>
              <span>Sending from <b>{mail.sender}</b></span>
              <span style={{ flex: 1 }} />
              <button className="icon-btn" onClick={testMail}>Send Test Email</button>
              <a className="icon-btn" href="/api/master/gmail/start">Reconnect</a>
              <button className="icon-btn icon-btn--danger" onClick={disconnect}>Disconnect</button>
            </div>
          ) : mail.clientSecretSet ? (
            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              <span className="pill pill--wait">Not Connected</span>
              <a className="btn btn--primary btn--sm" href="/api/master/gmail/start">Connect Gmail</a>
            </div>
          ) : (
            <div className="notice">Not set up: the GMAIL_CLIENT_SECRET setting is missing in Cloudflare.</div>
          )}
        </section>
      )}

      {adding && <OrgForm onClose={() => setAdding(false)} onSaved={(org, email) => { setAdding(false); setCreated({ org, email }); load(); }} />}
      {created && (
        <Modal title="Organisation Created" onClose={() => setCreated(null)}>
          <div className="notice notice--ok"><b>{created.org}</b> is ready. Its administrator signs in at this website with <b>{created.email}</b> and the password you set.</div>
          <div className="form-actions"><button className="btn btn--primary" onClick={() => setCreated(null)}>Done</button></div>
        </Modal>
      )}
    </>
  );
}

function OrgForm({ onClose, onSaved }: { onClose: () => void; onSaved: (org: string, email: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError(null);
    try {
      await api("/master/orgs", { method: "POST", body: JSON.stringify(body) });
      onSaved(String(body.org_name), String(body.admin_email));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Add Organisation" onClose={onClose} wide>
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 14 }}>{error}</div>}
      <form onSubmit={submit}>
        <div className="form-grid">
          <div className="field span-2">
            <label htmlFor="o-name">Organisation Name <span className="req">*</span></label>
            <input id="o-name" name="org_name" required placeholder="Steel Authority of India Limited" autoFocus />
          </div>
          <div className="field">
            <label htmlFor="o-admin">Administrator Name <span className="req">*</span></label>
            <input id="o-admin" name="admin_name" required autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="o-email">Administrator Email <span className="req">*</span></label>
            <input id="o-email" name="admin_email" type="email" required autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="o-pw">Administrator Password <span className="req">*</span></label>
            <input id="o-pw" name="admin_password" type="password" required minLength={8} autoComplete="new-password" aria-describedby="o-pw-hint" />
            <small id="o-pw-hint" className="field__hint">At least 8 characters, with letters and numbers. Share it with the administrator privately.</small>
          </div>
        </div>
        <div className="form-actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" disabled={busy}>{busy ? "Creating…" : "Create Organisation"}</button>
        </div>
      </form>
    </Modal>
  );
}
