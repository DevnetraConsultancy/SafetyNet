import { NavLink, Navigate, Outlet, useNavigate } from "react-router-dom";
import { Brand } from "../components/Brand";
import { IconLab, IconLog, IconLogout, IconScan, IconUsers } from "../components/Icons";
import { useAuth } from "../lib/auth";

export default function Shell() {
  const { user, loading, logout } = useAuth();
  const nav = useNavigate();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  const isAdmin = user.role === "admin";

  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Main">
        <Brand to="/app" />
        <NavLink end to="/app" className="nav-link"><IconScan /><span>Live monitoring</span></NavLink>
        <NavLink to="/app/events" className="nav-link"><IconLog /><span>Violation log</span></NavLink>
        {isAdmin && (
          <>
            <div className="nav-sep">Administration</div>
            <NavLink to="/app/lab" className="nav-link"><IconLab /><span>Training Lab</span></NavLink>
            <NavLink to="/app/users" className="nav-link"><IconUsers /><span>User management</span></NavLink>
          </>
        )}
        <div className="sidebar__me">
          <span className="avatar">{user.picture ? <img src={user.picture} alt="" referrerPolicy="no-referrer" /> : user.name.slice(0, 1).toUpperCase()}</span>
          <div style={{ minWidth: 0 }}>
            <div className="sidebar__me-name">{user.name}</div>
            <span className={`role-chip ${isAdmin ? "role-chip--admin" : ""}`}>{isAdmin ? "Administrator" : "User"}</span>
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

export function AdminOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== "admin") return <Navigate to="/app" replace />;
  return <>{children}</>;
}
