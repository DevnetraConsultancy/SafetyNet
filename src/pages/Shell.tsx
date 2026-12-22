import { NavLink, Navigate, Outlet, useNavigate } from "react-router-dom";
import { Brand } from "../components/Brand";
import { IconBuilding, IconImage, IconLab, IconLogout, IconSettings, IconUsers } from "../components/Icons";
import { useAuth } from "../lib/auth";
import { NavTree } from "../components/NavTree";
import { useStructure } from "../lib/structure";
import { Suspense } from "react";

export const orgLogoUrl = (v: string) => `/api/org/logo?v=${encodeURIComponent(v)}`;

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
        <Brand to={isMaster ? "/app" : "/app/dashboard"} />
        {isMaster ? (
          <>
            <NavLink to="/app/organisations" className="nav-link"><IconBuilding /><span>Organisations</span></NavLink>
            <NavLink to="/app/training-data" className="nav-link"><IconImage /><span>Training Data</span></NavLink>
            <NavLink to="/app/lab" className="nav-link"><IconLab /><span>Training Lab</span></NavLink>
          </>
        ) : (
          <>
            {user.org_name && (
              <div className="sidebar__org" title={user.org_name}>
                {user.org_logo && <img src={orgLogoUrl(user.org_logo)} alt="" />}
                <span>{user.org_name}</span>
              </div>
            )}
            <div className="sidebar__nav">
            <NavTree structure={structure} />
            {isAdmin && (
              <div className="sidebar__admin">
                <div className="nav-sep">Administration</div>
                <NavLink to="/app/organisation" className="nav-link"><IconUsers /><span>Organisation Management</span></NavLink>
                <NavLink to="/app/configuration" className="nav-link"><IconSettings /><span>Configuration</span></NavLink>
              </div>
            )}
            </div>
          </>
        )}
        <div className="sidebar__me">
          <span className="avatar">{user.picture ? <img src={user.picture} alt="" referrerPolicy="no-referrer" /> : user.name.slice(0, 1).toUpperCase()}</span>
          <div style={{ minWidth: 0 }}>
            <div className="sidebar__me-name">{user.name}</div>
            <span className={`role-chip ${isAdmin || isMaster ? "role-chip--admin" : ""}`}>{roleName}</span>
          </div>
          <button className="sidebar__logout" onClick={async () => { await logout(); nav("/"); }} aria-label="Sign Out" title="Sign Out">
            <IconLogout />
          </button>
        </div>
      </nav>
      <main className="main"><Suspense fallback={<div className="page-loading" role="status">Loading…</div>}><Outlet /></Suspense></main>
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
