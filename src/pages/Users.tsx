import { useEffect, useState } from "react";
import { api, type Role } from "../lib/api";
import { useAuth } from "../lib/auth";

interface Row { id: string; email: string; name: string; picture: string | null; role: Role; created_at: string; last_login_at: string | null; events: number }

export default function Users() {
  const { user: me } = useAuth();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ users: Row[] }>("/admin/users").then((r) => setRows(r.users)).catch((e: Error) => setError(e.message));
  }, []);

  async function setRole(id: string, role: Role) {
    setError(null);
    try {
      await api(`/admin/users/${id}`, { method: "PATCH", body: JSON.stringify({ role }) });
      setRows((list) => list?.map((r) => (r.id === id ? { ...r, role } : r)) ?? null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>User management</h1>
          <p>All users who have signed in. Administrators can view every violation, access the Training Lab and assign roles.</p>
        </div>
      </div>
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
      {rows && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Email</th><th>Violations logged</th><th>Last sign-in</th><th>Role</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span className="avatar">{r.picture ? <img src={r.picture} alt="" referrerPolicy="no-referrer" /> : r.name.slice(0, 1).toUpperCase()}</span>
                      {r.name}{r.id === me?.id && " (you)"}
                    </div>
                  </td>
                  <td>{r.email}</td>
                  <td className="num">{r.events}</td>
                  <td className="num">{r.last_login_at ? new Date(r.last_login_at.replace(" ", "T") + "Z").toLocaleDateString() : "Never"}</td>
                  <td>
                    <div className="field">
                      <label className="sr-only" htmlFor={`role-${r.id}`}>Role for {r.name}</label>
                      <select id={`role-${r.id}`} value={r.role} onChange={(e) => setRole(r.id, e.target.value as Role)}>
                        <option value="user">User</option>
                        <option value="admin">Administrator</option>
                      </select>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
