import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { orgLogoUrl } from "./Shell";
import { CopyButton, Modal } from "../components/Modal";

interface Row {
  id: string; email: string; name: string; role: "admin" | "user"; status: "invited" | "active";
  designation: string | null; employee_id: string | null; mobile: string | null; address: string | null;
  aadhaar_last4: string | null; created_at: string; last_login_at: string | null; devices: number;
}
interface Invite { emailed: boolean; link: string; emailError?: string }
interface MailStatus { sender: string | null }
interface InviteItem { name: string; email: string; invite: Invite }
interface Draft {
  key: string; id?: string; name: string; email: string; designation: string; employee_id: string; mobile: string;
  aadhaar: string; address: string; role: "admin" | "user"; remove?: boolean;
}
const toDraft = (r: Row): Draft => ({ key: r.id, id: r.id, name: r.name, email: r.email, designation: r.designation ?? "",
  employee_id: r.employee_id ?? "", mobile: r.mobile ?? "", aadhaar: r.aadhaar_last4 ?? "", address: r.address ?? "", role: r.role });

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const maskAadhaar = (last4: string | null) => (last4 ? `XXXX-XXXX-${last4}` : "—");

/** Organisation administrator: add, edit and delete the people who can use SafetyNet. */
export default function Users() {
  const { user: me, setUser } = useAuth();
  const [orgForm, setOrgForm] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [mail, setMail] = useState<MailStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState<string | null>(null);
  const [invites, setInvites] = useState<InviteItem[]>([]);
  const newCount = useRef(0);

  const load = useCallback(() => {
    return api<{ users: Row[]; mail: MailStatus }>("/org/users")
      .then((r) => { setRows(r.users); setMail(r.mail); })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => { void load(); }, [load]);

  function startEdit() {
    setDrafts((rows ?? []).map(toDraft));
    setError(null);
    setSigningOut(null);
    setEditing(true);
  }
  function addDraft() {
    setDrafts((l) => [...l, { key: `new-${++newCount.current}`, name: "", email: "", designation: "", employee_id: "", mobile: "", aadhaar: "", address: "", role: "user" }]);
  }
  const removing = drafts.filter((d) => d.remove && d.id).length;

  async function signOut(id: string) {
    setError(null);
    try {
      await api(`/org/users/${id}/signout`, { method: "POST" });
      setSigningOut(null);
      setRows((l) => l?.map((r) => (r.id === id ? { ...r, devices: 0 } : r)) ?? l);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function save() {
    setError(null);
    const keep = drafts.filter((d) => !d.remove);
    if (keep.some((d) => !d.name.trim() || (!d.id && !d.email.trim()))) return setError("Every user needs a full name and an email.");
    setBusy(true);
    const sent: InviteItem[] = [];
    try {
      for (const d of drafts.filter((x) => x.remove && x.id)) await api(`/org/users/${d.id}`, { method: "DELETE" });
      for (const d of keep) {
        const body = JSON.stringify({ name: d.name, email: d.email, designation: d.designation, employee_id: d.employee_id, mobile: d.mobile,
          aadhaar_last4: d.aadhaar, address: d.address, role: d.role });
        if (d.id) {
          const old = toDraft(rows!.find((r) => r.id === d.id)!);
          const same = (["name", "designation", "employee_id", "mobile", "aadhaar", "address", "role"] as const).every((k) => old[k] === d[k]);
          if (!same) await api(`/org/users/${d.id}`, { method: "PUT", body });
        } else {
          const res = await api<{ user: { id: string }; invite: Invite }>("/org/users", { method: "POST", body });
          const newId = res.user.id;
          setDrafts((l) => l.map((x) => (x.key === d.key ? { ...x, id: newId } : x)));
          d.id = newId;
          sent.push({ name: d.name, email: d.email, invite: res.invite });
        }
      }
      await load();
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
      await load();
    } finally {
      setBusy(false);
      if (sent.length) setInvites(sent);
    }
  }

  async function resend(r: Row) {
    setError(null);
    try {
      const res = await api<{ invite: Invite }>(`/org/users/${r.id}/invite`, { method: "POST" });
      setInvites([{ name: r.name, email: r.email, invite: res.invite }]);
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
        <button className="btn btn--ghost" onClick={() => setOrgForm(true)}>Edit Organisation</button>
      </header>
      <div className="section-head">
        <div>
          <h2>Users</h2>
          <p>{editing ? "Change the details below, then select Save. All changes are saved together." : "Select Edit to add, change or remove users, or to sign a user out."}</p>
        </div>
        {!editing ? (
          <button className="btn btn--primary" onClick={startEdit} disabled={!rows}>Edit</button>
        ) : (
          <div className="row-actions">
            <button className="btn btn--ghost" disabled={busy} onClick={() => { setEditing(false); setError(null); }}>Cancel</button>
            <button className="btn btn--primary" disabled={busy} onClick={save}>
              {busy ? "Saving…" : removing ? `Save (Delete ${removing})` : "Save"}
            </button>
          </div>
        )}
      </div>
      {mail && !mail.sender && (
        <div className="notice" style={{ marginBottom: 12 }}>
          Email sending is not connected yet. When you add a user, SafetyNet shows their password link so you can share it yourself.
        </div>
      )}
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
      {rows && (
        <div className={`table-wrap ${editing ? "is-editing" : ""}`}>
          <table className={`data-table users-table ${editing ? "data-table--edit" : ""}`}>
            <thead>
              <tr>
                <th>Name, Designation and Email</th><th>Employee ID</th><th>Mobile</th><th>Aadhaar</th><th>Address</th>
                <th>Access</th><th>Last Logged In</th>{editing && <th className="tool-cell"><span className="sr-only">Remove</span></th>}
              </tr>
            </thead>
            <tbody>
              {!editing && rows.map((r) => (
                <tr key={r.id}>
                  <td className="person">
                    <b>{r.name}</b>{r.id === me?.id && <span className="muted"> (you)</span>}
                    {r.designation && <div>{r.designation}</div>}
                    <div className="muted">{r.email}</div>
                  </td>
                  <td className="mono">{r.employee_id ?? "—"}</td>
                  <td className="mono">{r.mobile ?? "—"}</td>
                  <td className="mono">{maskAadhaar(r.aadhaar_last4)}</td>
                  <td className="muted" style={{ minWidth: 120, maxWidth: 220 }}>{r.address ?? "—"}</td>
                  <td>
                    <div className="pill-stack">
                      {r.role === "admin" ? <span className="pill pill--admin">Administrator</span> : <span className="pill">User</span>}
                      {r.status === "active" ? <span className="pill pill--ok">Active</span> : (
                        <>
                          <span className="pill pill--wait">Invited</span>
                          <button className="link-btn link-btn--sm" onClick={() => resend(r)}>Resend Link</button>
                        </>
                      )}
                    </div>
                  </td>
                  <td className="added-on"><LastLogin row={r} /></td>
                </tr>
              ))}
              {editing && drafts.map((d) => {
                const r = d.id ? rows.find((x) => x.id === d.id) : undefined;
                const self = d.id === me?.id;
                const set = (p: Partial<Draft>) => setDrafts((l) => l.map((x) => (x.key === d.key ? { ...x, ...p } : x)));
                const off = d.remove;
                return (
                  <tr key={d.key} className={off ? "is-removed" : ""}>
                    <td className="person-edit">
                      <input className="cell-input" value={d.name} disabled={off} onChange={(e) => set({ name: e.target.value })} aria-label="Full Name" placeholder="Full Name" maxLength={100} />
                      <input className="cell-input" value={d.designation} disabled={off} onChange={(e) => set({ designation: e.target.value })} aria-label="Designation" placeholder="Designation" maxLength={100} />
                      {d.id ? <div className="muted person-edit__email" title="The sign-in email cannot be changed">{d.email}</div>
                        : <input className="cell-input" type="email" value={d.email} onChange={(e) => set({ email: e.target.value })} aria-label="Email" placeholder="Email" maxLength={200} />}
                    </td>
                    <td><input className="cell-input mono" value={d.employee_id} disabled={off} onChange={(e) => set({ employee_id: e.target.value })} aria-label="Employee ID" maxLength={50} /></td>
                    <td><input className="cell-input mono" value={d.mobile} disabled={off} onChange={(e) => set({ mobile: e.target.value })} aria-label="Mobile" placeholder="+91 98xxxxxxxx" maxLength={20} /></td>
                    <td><input className="cell-input mono cell-input--short" value={d.aadhaar} disabled={off} inputMode="numeric" onChange={(e) => set({ aadhaar: e.target.value })} aria-label="Aadhaar, last 4 digits" placeholder="Last 4" maxLength={14} /></td>
                    <td><input className="cell-input" value={d.address} disabled={off} onChange={(e) => set({ address: e.target.value })} aria-label="Address" maxLength={300} /></td>
                    <td>
                      <select className="cell-input" value={d.role} disabled={off} onChange={(e) => set({ role: e.target.value as Draft["role"] })} aria-label="Access">
                        <option value="user">User</option>
                        <option value="admin">Administrator</option>
                      </select>
                    </td>
                    <td className="added-on">
                      {!r ? <span className="pill pill--new">New</span> : <>
                        <LastLogin row={r} />
                        {!self && !off && r.status === "active" && (signingOut === r.id ? (
                          <span className="signout-confirm">
                            <span>Sign out of all devices?</span>
                            <span className="row-actions">
                              <button className="icon-btn icon-btn--danger" onClick={() => signOut(r.id)}>Sign Out</button>
                              <button className="icon-btn" onClick={() => setSigningOut(null)}>Keep</button>
                            </span>
                          </span>
                        ) : (
                          <button className="link-btn link-btn--sm link-btn--danger" onClick={() => setSigningOut(r.id)}>Sign Out</button>
                        ))}
                      </>}
                    </td>
                    <td className="tool-cell">
                      {self ? null : off ? (
                        <button className="icon-btn" onClick={() => set({ remove: false })}>Undo</button>
                      ) : (
                        <button className="round-btn round-btn--danger" aria-label={`Remove ${d.name || "new user"}`} title="Remove User"
                          onClick={() => (d.id && r ? set({ remove: true }) : setDrafts((l) => l.filter((x) => x.key !== d.key)))}>
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {editing && (
                <tr className="add-row"><td colSpan={8}><button className="add-row__btn" onClick={addDraft}>+ Add User</button></td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {invites.length > 0 && <InviteResult items={invites} onClose={() => setInvites([])} />}
      {orgForm && me && <OrgForm name={me.org_name ?? ""} logo={me.org_logo ?? null} onClose={() => setOrgForm(false)}
        onSaved={(patch) => { setOrgForm(false); setUser({ ...me, ...patch }); }} />}
    </>
  );
}

function LastLogin({ row }: { row: Row }) {
  if (!row.last_login_at) return <span className="muted">—</span>;
  const d = new Date(row.last_login_at.replace(" ", "T") + "Z");
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    <>
      <span>{`${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`}</span>
      <span className="muted">{`${p(d.getHours())}:${p(d.getMinutes())}`}{row.devices > 0 && ` (${row.devices} ${row.devices === 1 ? "Device" : "Devices"})`}</span>
    </>
  );
}

function InviteResult({ items, onClose }: { items: InviteItem[]; onClose: () => void }) {
  const allSent = items.every((i) => i.invite.emailed);
  return (
    <Modal title={allSent ? "Invitation Sent" : "Share the Password Link"} onClose={onClose} wide={items.length > 1}>
      <div className="test-box">
        {items.map(({ name, email, invite }) => invite.emailed ? (
          <div key={email} className="notice notice--ok">An email with a link to set a password was sent to <b>{email}</b>. The link works for 72 hours.</div>
        ) : (
          <div key={email} className="test-box">
            <div className="notice">The email to {email} could not be sent ({invite.emailError ?? "email not connected"}). Send this link to {name} yourself, for example on WhatsApp. It works once, for 72 hours.</div>
            <input className="mono" readOnly value={invite.link} onFocus={(e) => e.currentTarget.select()} style={{ padding: 10, border: "1px solid var(--line)", borderRadius: 4 }} />
            <div><CopyButton text={invite.link} /></div>
          </div>
        ))}
      </div>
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
    <Modal title="Edit Organisation" onClose={onClose}>
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 14 }}>{error}</div>}
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="o-name">Organisation Name <span className="req">*</span></label>
          <input id="o-name" name="name" required maxLength={120} defaultValue={name} autoFocus />
        </div>
        <div className="field">
          <span className="field__label">Logo</span>
          <div className="logo-pick">
            <div className="org-head__logo">{preview && !removeLogo ? <img src={preview} alt="Logo Preview" /> : <span aria-hidden="true">{initials(name)}</span>}</div>
            <div className="logo-pick__actions">
              <label className="btn btn--ghost">
                {preview && !removeLogo ? "Replace Logo" : "Upload Logo"}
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
