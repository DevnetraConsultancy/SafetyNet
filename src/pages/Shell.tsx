import { NavLink, Navigate, Outlet, useNavigate } from "react-router-dom";
import { Brand } from "../components/Brand";
import { IconBuilding, IconImage, IconLab, IconLogout, IconSettings, IconUsers } from "../components/Icons";
import { useAuth } from "../lib/auth";
import { NavTree } from "../components/NavTree";
import { useStructure } from "../lib/structure";

export default function Shell() {
  const { user, loading, logout } = useAuth();
  const nav = useNavigate();
  const structure = useStructure(!!user?.org_id);
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  const isAdmin = user.role === "admin";
  const isMaster = user.role === "master";
  const roleName = isMaster ? "Master Admin" : isAdmin ? "Administrator" : "User";

  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Main">
        <Brand to="/app" />
        {isMaster ? (
          <>
            <NavLink to="/app/organisations" className="nav-link"><IconBuilding /><span>Organisations</span></NavLink>
            <NavLink to="/app/training-data" className="nav-link"><IconImage /><span>Training data</span></NavLink>
            <NavLink to="/app/lab" className="nav-link"><IconLab /><span>Training Lab</span></NavLink>
          </>
        ) : (
          <>
            {user.org_name && <div className="sidebar__org" title={user.org_name}>{user.org_name}</div>}
            <NavTree structure={structure} />
            {isAdmin && (
              <div className="sidebar__admin">
                <div className="nav-sep">Administration</div>
                <NavLink to="/app/users" className="nav-link"><IconUsers /><span>User management</span></NavLink>
                <NavLink to="/app/configuration" className="nav-link"><IconSettings /><span>Configuration</span></NavLink>
              </div>
            )}
          </>
        )}
        <div className="sidebar__me">
          <span className="avatar">{user.picture ? <img src={user.picture} alt="" referrerPolicy="no-referrer" /> : user.name.slice(0, 1).toUpperCase()}</span>
          <div style={{ minWidth: 0 }}>
            <div className="sidebar__me-name">{user.name}</div>
            <span className={`role-chip ${isAdmin || isMaster ? "role-chip--admin" : ""}`}>{roleName}</span>
          </div>
          <button className="sidebar__logout" onClick={async () => { await logout(); nav("/"); }} aria-label="Sign out" title="Sign out">
            <IconLogout />
          </button>
        </div>
      </nav>
      <main className="main"><Outlet /></main>
    </div>
  );
}

/** Organisation administrators only. */
export function AdminOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== "admin") return <Navigate to="/app" replace />;
  return <>{children}</>;
}

/** Master Administrator only. */
export function MasterOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== "master") return <Navigate to="/app" replace />;
  return <>{children}</>;
}

/** Organisation members only (the master has no live monitoring or violation log). */
export function OrgOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role === "master") return <Navigate to="/app/organisations" replace />;
  return <>{children}</>;
}
