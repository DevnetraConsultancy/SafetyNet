import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { IconDashboard, IconLog, IconScan } from "./Icons";
import { cameraLabel, type Structure } from "../lib/structure";

const KEY = "sn.navOpen";

function loadOpen(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]); } catch { return new Set(); }
}

/** Expand / collapse button, like the tree in VS Code. */
function Toggle({ open, label, onClick }: { open: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" className="tree__toggle" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${label}`} onClick={onClick}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3.5 8h9" />{!open && <path d="M8 3.5v9" />}
      </svg>
    </button>
  );
}

function Row({ depth, to, active, section, icon, label, toggle, onLabel }: {
  depth: number; to?: string; active?: boolean; section?: boolean; icon?: ReactNode; label: string; toggle?: ReactNode; onLabel?: () => void;
}) {
  const body = <>{icon}<span className="tree__text" title={label}>{label}</span></>;
  return (
    <div className={`tree__row tree__row--d${depth} ${active ? "is-active" : section ? "is-section" : ""}`}>
      {to ? (
        <Link to={to} className="tree__label" aria-current={active ? "page" : undefined}>{body}</Link>
      ) : (
        <button type="button" className="tree__label" onClick={onLabel}>{body}</button>
      )}
      {toggle}
    </div>
  );
}

/** Live monitoring and Violation log, each expandable into departments (and cameras under Live monitoring). */
export function NavTree({ structure }: { structure: Structure | null }) {
  const [open, setOpen] = useState(loadOpen);
  const loc = useLocation();
  const q = new URLSearchParams(loc.search);
  const deps = structure?.departments ?? [];
  const cams = structure?.cameras ?? [];

  const flip = (k: string) => setOpen((prev) => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    localStorage.setItem(KEY, JSON.stringify([...next]));
    return next;
  });
  const has = (k: string) => open.has(k);

  const onLive = loc.pathname === "/app";
  const onLog = loc.pathname.startsWith("/app/events");
  const onAnalytics = loc.pathname === "/app/events/analytics";
  // The pages open the first department / its first camera when the address names none, so mark that one.
  const liveCam = q.get("camera") ?? (deps.map((d) => cams.find((c) => c.department_id === d.id)).find(Boolean)?.id ?? null);
  const logDept = q.get("department") ?? (onAnalytics ? null : deps[0]?.id ?? null);

  return (
    <div className="tree" role="tree" aria-label="Monitoring">
      <Row depth={0} to="/app/dashboard" active={loc.pathname === "/app/dashboard"} icon={<IconDashboard />} label="Dashboard" />
      <Row depth={0} to="/app" active={onLive && !liveCam} section={onLive} icon={<IconScan />} label="Live Monitoring"
        toggle={<Toggle open={has("live")} label="Live Monitoring" onClick={() => flip("live")} />} />
      {has("live") && (
        deps.length === 0 ? <div className="tree__empty">No Departments Yet</div> : deps.map((d) => {
          const list = cams.filter((c) => c.department_id === d.id);
          const k = `live:${d.id}`;
          return (
            <div key={d.id} role="group">
              <Row depth={1} label={d.name} onLabel={() => flip(k)} section={onLive && list.some((c) => c.id === liveCam)}
                toggle={<Toggle open={has(k)} label={d.name} onClick={() => flip(k)} />} />
              {has(k) && (list.length === 0
                ? <div className="tree__empty tree__empty--d2">No Cameras</div>
                : list.map((c) => (
                  <Row key={c.id} depth={2} to={`/app?camera=${c.id}`} active={onLive && liveCam === c.id} label={cameraLabel(c)} />
                )))}
            </div>
          );
        })
      )}

      <Row depth={0} to="/app/events" active={onLog && !logDept} section={onLog} icon={<IconLog />} label="Violation Log"
        toggle={<Toggle open={has("log")} label="Violation Log" onClick={() => flip("log")} />} />
      {has("log") && (
        deps.length === 0 ? <div className="tree__empty">No Departments Yet</div> : deps.map((d) => (
          <Row key={d.id} depth={1} to={`/app/events?department=${d.id}`} active={onLog && logDept === d.id} label={d.name} />
        ))
      )}
    </div>
  );
}
