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
interface Invite { emailed: boolean; link?: string; emailError?: string }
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
  const [confirmSelf, setConfirmSelf] = useState(false);
  const newCount = useRef(0);

  const load = useCallback(() => {
    return api<{ users: Row[]; mail: MailStatus }>("/org/users")
      .then((r) => { setRows(r.users); setMail(r.mail); })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => { void load(); }, [load]);

  const blank = (): Draft => ({ key: `new-${++newCount.current}`, name: "", email: "", designation: "", employee_id: "", mobile: "", aadhaar: "", address: "", role: "user" });
  function startEdit(withNew: boolean) {
    const list = (rows ?? []).map(toDraft);
    setDrafts(withNew ? [blank(), ...list] : list);
    setError(null);
    setSigningOut(null);
    setConfirmSelf(false);
    setEditing(true);
  }
  function addDraft() {
    setDrafts((l) => [blank(), ...l]);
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
    const own = keep.find((d) => d.id === me?.id);
    const steppingDown = own?.role === "user" && me?.role === "admin";
    if (steppingDown && !confirmSelf) return setConfirmSelf(true);
    setConfirmSelf(false);
    setBusy(true);
    const sent: InviteItem[] = [];
    try {
      for (const d of drafts.filter((x) => x.remove && x.id)) {
        await api(`/org/users/${d.id}`, { method: "DELETE" });
        setDrafts((l) => l.filter((x) => x.key !== d.key)); // done: a second Save must not delete it again
      }
      // Your own row goes last: after giving up administrator access, no further change would be allowed.
      for (const d of [...keep.filter((x) => x !== own), ...(own ? [own] : [])]) {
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
      if (steppingDown && me) return setUser({ ...me, name: own!.name.trim(), role: "user" });
      await load();
      setEditing(false);
      if (own && me && own.name.trim() !== me.name) setUser({ ...me, name: own.name.trim() });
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
          <div className="org-head__title">
            <h1>{me?.org_name ?? "Organisation"}</h1>
            <button className="pencil-btn" onClick={() => setOrgForm(true)} aria-label="Edit organisation name and logo" title="Edit Organisation">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" /></svg>
            </button>
          </div>
          <p>Organisation Management</p>
        </div>
      </header>

      <div className="users-head">
        <h2>Users <span className="users-head__count">{rows?.length ?? ""}</span></h2>
        <div className="row-actions">
          <button className="btn btn--ghost btn--sm" onClick={() => { if (!editing) startEdit(true); else addDraft(); }} disabled={!rows || busy}>+ Add User</button>
          {!editing ? (
            <button className="btn btn--primary btn--sm" onClick={() => startEdit(false)} disabled={!rows}>Edit</button>
          ) : (
            <>
              <button className="btn btn--ghost btn--sm" disabled={busy} onClick={() => { setEditing(false); setError(null); }}>Cancel</button>
              <button className="btn btn--primary btn--sm" disabled={busy} onClick={save}>
                {busy ? "Saving…" : removing ? `Save (Delete ${removing})` : "Save"}
              </button>
            </>
          )}
        </div>
      </div>
      {mail && !mail.sender && (
        <div className="notice" style={{ marginBottom: 12 }}>
          Email sending is not connected yet. When you add a user, SafetyNet shows their password link so you can share it yourself.
        </div>
      )}
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
      {confirmSelf && (
        <div className="notice" role="alert" style={{ marginBottom: 12 }}>
          <p>You are changing your own access to User. After saving, you can no longer manage users, departments or cameras.</p>
          <div className="row-actions" style={{ marginTop: 10 }}>
            <button className="btn btn--stop btn--sm" onClick={save}>Give Up Administrator Access</button>
            <button className="btn btn--ghost btn--sm" onClick={() => { setConfirmSelf(false); setDrafts((l) => l.map((x) => (x.id === me?.id ? { ...x, role: "admin" } : x))); }}>Stay Administrator</button>
          </div>
        </div>
      )}
      {rows && (
        <ul className={`ulist ${editing ? "is-editing" : ""}`} aria-label="Users">
          {(editing ? drafts : rows.map(toDraft)).map((d) => {
            const r = d.id ? rows.find((x) => x.id === d.id) : undefined;
            const self = d.id === me?.id;
            const off = !!d.remove;
            const set = (p: Partial<Draft>) => setDrafts((l) => l.map((x) => (x.key === d.key ? { ...x, ...p } : x)));
            const field = (k: "designation" | "employee_id" | "mobile" | "aadhaar" | "address", label: string, view: string, extra?: { mono?: boolean; ph?: string; max: number }) => (
              <div className={`ufield ufield--${k}`}>
                <span className="ufield__label">{label}</span>
                {editing ? (
                  <input className={`cell-input ${extra?.mono ? "mono" : ""}`} value={d[k]} disabled={off} placeholder={r ? undefined : extra?.ph}
                    maxLength={extra?.max} aria-label={label} onChange={(e) => set({ [k]: e.target.value })} />
                ) : (
                  <span className={`ufield__value ${extra?.mono ? "mono" : ""} ${view === "—" ? "muted" : ""}`} title={view}>{view}</span>
                )}
              </div>
            );
            return (
              <li key={d.key} className={`urow ${off ? "is-removed" : ""} ${!r ? "is-new" : ""}`}>
                <span className={`urow__avatar ${d.role === "admin" ? "is-admin" : ""}`} aria-hidden="true">{initials(d.name || "?")}</span>
                <div className="urow__main">
                  <div className="urow__line">
                    <div className="ufield ufield--name">
                      <span className="ufield__label">Name</span>
                      {editing ? (
                        <input className="cell-input" value={d.name} disabled={off} onChange={(e) => set({ name: e.target.value })} aria-label="Full Name" placeholder="Full Name" maxLength={100} />
                      ) : (
                        <span className="ufield__value ufield__value--name" title={d.name}>{d.name}{self && <span className="muted"> (you)</span>}</span>
                      )}
                    </div>
                    {field("designation", "Designation", d.designation || "—", { ph: "e.g. Safety Officer", max: 100 })}
                    <div className="ufield ufield--email">
                      <span className="ufield__label">Email</span>
                      {editing && !r ? (
                        <input className="cell-input" type="email" value={d.email} onChange={(e) => set({ email: e.target.value })} aria-label="Email" placeholder="name@company.com" maxLength={200} />
                      ) : (
                        <span className="ufield__value" title={editing ? "The sign-in email cannot be changed" : d.email}>{d.email}</span>
                      )}
                    </div>
                    <div className="ufield ufield--access">
                      <span className="ufield__label">Access</span>
                      {editing ? (
                        <select className="cell-input" value={d.role} disabled={off} onChange={(e) => set({ role: e.target.value as Draft["role"] })} aria-label="Access">
                          <option value="user">User</option>
                          <option value="admin">Administrator</option>
                        </select>
                      ) : (
                        <span className="pill-row">
                          {d.role === "admin" ? <span className="pill pill--admin">Administrator</span> : <span className="pill">User</span>}
                          {r?.status === "active" ? <span className="pill pill--ok">Active</span> : <span className="pill pill--wait">Invited</span>}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="urow__line urow__line--2">
                    {field("employee_id", "Employee ID", d.employee_id || "—", { mono: true, max: 50 })}
                    {field("mobile", "Mobile", d.mobile || "—", { mono: true, ph: "+91 98xxxxxxxx", max: 20 })}
                    {field("address", "Address", d.address || "—", { max: 300 })}
                    {field("aadhaar", "Aadhaar", maskAadhaar(d.aadhaar || null), { mono: true, ph: "Last 4", max: 14 })}
                  </div>
                </div>
                <div className="urow__side">
                  <span className="ufield__label">Last Logged In</span>
                  {!r ? <span className="pill pill--new">New</span> : <span className="added-on"><LastLogin row={r} /></span>}
                  {!editing && r?.status === "invited" && <button className="link-btn link-btn--sm" onClick={() => resend(r)}>Resend Link</button>}
                  {editing && r && !self && !off && r.status === "active" && (signingOut === r.id ? (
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
                </div>
                {editing && (
                  <div className="urow__tool">
                    {self ? null : off ? (
                      <button className="icon-btn" onClick={() => set({ remove: false })}>Undo</button>
                    ) : (
                      <button className="round-btn round-btn--danger" aria-label={`Remove ${d.name || "new user"}`} title="Remove User"
                        onClick={() => (r ? set({ remove: true }) : setDrafts((l) => l.filter((x) => x.key !== d.key)))}>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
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
            <input className="mono" readOnly value={invite.link ?? ""} onFocus={(e) => e.currentTarget.select()} style={{ padding: 10, border: "1px solid var(--line)", borderRadius: 4 }} />
            <div><CopyButton text={invite.link ?? ""} /></div>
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
