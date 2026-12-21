import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { orgLogoUrl } from "./Shell";
import { CopyButton, Modal } from "../components/Modal";

interface Row {
  id: string; email: string; name: string; role: "admin" | "user"; status: "invited" | "active";
  designation: string | null; employee_id: string | null; mobile: string | null; address: string | null;
  aadhaar_last4: string | null; created_at: string; last_login_at: string | null;
}
interface Invite { emailed: boolean; link: string; emailError?: string }
interface MailStatus { sender: string | null }

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const maskAadhaar = (last4: string | null) => (last4 ? `XXXX-XXXX-${last4}` : "—");

/** Organisation administrator: add, edit and delete the people who can use SafetyNet. */
export default function Users() {
  const { user: me, setUser } = useAuth();
  const [orgForm, setOrgForm] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [mail, setMail] = useState<MailStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Row | "new" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [invite, setInvite] = useState<{ name: string; email: string; invite: Invite } | null>(null);

  const load = useCallback(() => {
    api<{ users: Row[]; mail: MailStatus }>("/org/users")
      .then((r) => { setRows(r.users); setMail(r.mail); })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function remove(id: string) {
    setError(null);
    try {
      await api(`/org/users/${id}`, { method: "DELETE" });
      setConfirmDelete(null);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function resend(r: Row) {
    setError(null);
    try {
      const res = await api<{ invite: Invite }>(`/org/users/${r.id}/invite`, { method: "POST" });
      setInvite({ name: r.name, email: r.email, invite: res.invite });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <header className="org-head">
        <div className="org-head__logo">
          {me?.org_logo ? <img src={orgLogoUrl(me.org_logo)} alt={`${me.org_name} logo`} /> : <span aria-hidden="true">{initials(me?.org_name ?? "")}</span>}
        </div>
        <div className="org-head__text">
          <h1>{me?.org_name ?? "Organisation"}</h1>
          <p>Organisation management: your organisation's name and logo, and who can use SafetyNet.</p>
        </div>
        <button className="btn btn--ghost" onClick={() => setOrgForm(true)}>Edit organisation</button>
      </header>
      <div className="section-head">
        <div>
          <h2>Users</h2>
          <p>A new user receives an email with a link to set their password.</p>
        </div>
        <button className="btn btn--primary" onClick={() => setEditing("new")}>Add user</button>
      </div>
      {mail && !mail.sender && (
        <div className="notice" style={{ marginBottom: 12 }}>
          Email sending is not connected yet. When you add a user, SafetyNet shows their password link so you can share it yourself.
        </div>
      )}
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
      {rows && (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name and email</th><th>Designation</th><th>Employee ID</th><th>Mobile</th><th>Aadhaar</th><th>Address</th>
                <th>Access</th><th className="actions-cell"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="nowrap"><b>{r.name}</b>{r.id === me?.id && <span className="muted"> (you)</span>}<div className="muted">{r.email}</div></td>
                  <td>{r.designation ?? <span className="muted">—</span>}</td>
                  <td className="mono">{r.employee_id ?? "—"}</td>
                  <td className="mono">{r.mobile ?? "—"}</td>
                  <td className="mono">{maskAadhaar(r.aadhaar_last4)}</td>
                  <td className="muted" style={{ minWidth: 120, maxWidth: 200 }}>{r.address ?? "—"}</td>
                  <td>
                    <div className="pill-stack">
                      {r.role === "admin" ? <span className="pill pill--admin">Administrator</span> : <span className="pill">User</span>}
                      {r.status === "active" ? <span className="pill pill--ok">Active</span> : (
                        <>
                          <span className="pill pill--wait">Invited</span>
                          <button className="link-btn link-btn--sm" onClick={() => resend(r)}>Resend link</button>
                        </>
                      )}
                    </div>
                  </td>
                  <td className="actions-cell">
                    {confirmDelete === r.id ? (
                      <div className="row-actions">
                        <span className="muted" style={{ alignSelf: "center" }}>Delete {r.name}?</span>
                        <button className="icon-btn icon-btn--danger" onClick={() => remove(r.id)}>Delete</button>
                        <button className="icon-btn" onClick={() => setConfirmDelete(null)}>Cancel</button>
                      </div>
                    ) : (
                      <div className="row-actions">
                        <button className="icon-btn" onClick={() => setEditing(r)}>Edit</button>
                        {r.id !== me?.id && <button className="icon-btn icon-btn--danger" onClick={() => setConfirmDelete(r.id)}>Delete</button>}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <UserForm
          row={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(res) => {
            setEditing(null);
            if (res) setInvite(res);
            load();
          }}
        />
      )}
      {invite && <InviteResult {...invite} onClose={() => setInvite(null)} />}
      {orgForm && me && <OrgForm name={me.org_name ?? ""} logo={me.org_logo ?? null} onClose={() => setOrgForm(false)}
        onSaved={(patch) => { setOrgForm(false); setUser({ ...me, ...patch }); }} />}
    </>
  );
}

function UserForm({ row, onClose, onSaved }: {
  row: Row | null; onClose: () => void; onSaved: (invite: { name: string; email: string; invite: Invite } | null) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError(null);
    try {
      if (row) {
        await api(`/org/users/${row.id}`, { method: "PUT", body: JSON.stringify(body) });
        onSaved(null);
      } else {
        const r = await api<{ invite: Invite }>("/org/users", { method: "POST", body: JSON.stringify(body) });
        onSaved({ name: String(body.name), email: String(body.email), invite: r.invite });
      }
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={row ? `Edit ${row.name}` : "Add user"} onClose={onClose} wide>
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 14 }}>{error}</div>}
      <form onSubmit={submit}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="u-name">Full name <span className="req">*</span></label>
            <input id="u-name" name="name" required defaultValue={row?.name ?? ""} autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="u-email">Email <span className="req">*</span></label>
            <input id="u-email" name="email" type="email" required defaultValue={row?.email ?? ""} autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="u-des">Designation</label>
            <input id="u-des" name="designation" defaultValue={row?.designation ?? ""} placeholder="Safety Officer" />
          </div>
          <div className="field">
            <label htmlFor="u-emp">Employee ID</label>
            <input id="u-emp" name="employee_id" defaultValue={row?.employee_id ?? ""} />
          </div>
          <div className="field">
            <label htmlFor="u-mob">Mobile</label>
            <input id="u-mob" name="mobile" type="tel" defaultValue={row?.mobile ?? ""} placeholder="+91 98765 43210" />
          </div>
          <div className="field">
            <label htmlFor="u-aad">Aadhaar (last 4 digits)</label>
            <input id="u-aad" name="aadhaar_last4" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} defaultValue={row?.aadhaar_last4 ?? ""}
              placeholder="1234" aria-describedby="u-aad-hint" />
            <small id="u-aad-hint" className="field__hint">Only the last 4 digits are stored. Shown as XXXX-XXXX-1234.</small>
          </div>
          <div className="field span-2">
            <label htmlFor="u-addr">Address</label>
            <textarea id="u-addr" name="address" defaultValue={row?.address ?? ""} />
          </div>
          <div className="field">
            <label htmlFor="u-role">Role</label>
            <select id="u-role" name="role" defaultValue={row?.role ?? "user"}>
              <option value="user">User</option>
              <option value="admin">Administrator</option>
            </select>
          </div>
        </div>
        <div className="form-actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" disabled={busy}>{busy ? "Saving…" : row ? "Save changes" : "Add user and send email"}</button>
        </div>
      </form>
    </Modal>
  );
}

function InviteResult({ name, email, invite, onClose }: { name: string; email: string; invite: Invite; onClose: () => void }) {
  return (
    <Modal title={invite.emailed ? "Invitation sent" : "Share the password link"} onClose={onClose}>
      {invite.emailed ? (
        <div className="notice notice--ok">An email with a link to set a password was sent to <b>{email}</b>. The link works for 72 hours.</div>
      ) : (
        <div className="test-box">
          <div className="notice">The email could not be sent ({invite.emailError ?? "email not connected"}). Send this link to {name} yourself, for example on WhatsApp. It works once, for 72 hours.</div>
          <input className="mono" readOnly value={invite.link} onFocus={(e) => e.currentTarget.select()} style={{ padding: 10, border: "1px solid var(--line)", borderRadius: 4 }} />
          <div><CopyButton text={invite.link} /></div>
        </div>
      )}
      <div className="form-actions"><button className="btn btn--primary" onClick={onClose}>Done</button></div>
    </Modal>
  );
}

/** Organisation name and logo. */
function OrgForm({ name, logo, onClose, onSaved }: {
  name: string; logo: string | null; onClose: () => void; onSaved: (p: { org_name: string; org_logo: string | null }) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(logo ? orgLogoUrl(logo) : null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => () => { if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview); }, [preview]);

  function pick(f: File | undefined) {
    if (!f) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(f.type)) return setError("Upload a PNG, JPG or WebP image.");
    if (f.size > 1024 * 1024) return setError("The logo must be smaller than 1 MB.");
    setError(null);
    setFile(f);
    setRemoveLogo(false);
    setPreview(URL.createObjectURL(f));
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const newName = String(new FormData(e.currentTarget).get("name") ?? "");
      const r = await api<{ name: string }>("/org/profile", { method: "PUT", body: JSON.stringify({ name: newName }) });
      let v = logo;
      if (file) v = (await api<{ org_logo: string }>("/org/logo", { method: "PUT", body: file, headers: { "content-type": file.type } })).org_logo;
      else if (removeLogo && logo) { await api("/org/logo", { method: "DELETE" }); v = null; }
      onSaved({ org_name: r.name, org_logo: v });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Edit organisation" onClose={onClose}>
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 14 }}>{error}</div>}
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="o-name">Organisation name <span className="req">*</span></label>
          <input id="o-name" name="name" required maxLength={120} defaultValue={name} autoFocus />
        </div>
        <div className="field">
          <span className="field__label">Logo</span>
          <div className="logo-pick">
            <div className="org-head__logo">{preview && !removeLogo ? <img src={preview} alt="Logo preview" /> : <span aria-hidden="true">{initials(name)}</span>}</div>
            <div className="logo-pick__actions">
              <label className="btn btn--ghost">
                {preview && !removeLogo ? "Replace logo" : "Upload logo"}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} />
              </label>
              {preview && !removeLogo && (
                <button type="button" className="icon-btn icon-btn--danger" onClick={() => { setRemoveLogo(true); setFile(null); }}>Remove</button>
              )}
              <small className="field__hint">PNG, JPG or WebP, up to 1 MB. A square image looks best.</small>
            </div>
          </div>
        </div>
        <div className="form-actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}
