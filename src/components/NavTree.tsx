import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { IconLog, IconScan } from "./Icons";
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

function Row({ depth, to, active, icon, label, toggle, onLabel }: {
  depth: number; to?: string; active?: boolean; icon?: ReactNode; label: string; toggle?: ReactNode; onLabel?: () => void;
}) {
  const body = <>{icon}<span className="tree__text" title={label}>{label}</span></>;
  return (
    <div className={`tree__row tree__row--d${depth} ${active ? "is-active" : ""}`}>
      {toggle ?? <span className="tree__spacer" />}
      {to ? (
        <Link to={to} className="tree__label" aria-current={active ? "page" : undefined}>{body}</Link>
      ) : (
        <button type="button" className="tree__label" onClick={onLabel}>{body}</button>
      )}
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
  const onLog = loc.pathname === "/app/events";

  return (
    <div className="tree" role="tree" aria-label="Monitoring">
      <Row depth={0} to="/app" active={onLive && !q.get("camera")} icon={<IconScan />} label="Live monitoring"
        toggle={<Toggle open={has("live")} label="Live monitoring" onClick={() => flip("live")} />} />
      {has("live") && (
        deps.length === 0 ? <div className="tree__empty">No departments yet</div> : deps.map((d) => {
          const list = cams.filter((c) => c.department_id === d.id);
          const k = `live:${d.id}`;
          return (
            <div key={d.id} role="group">
              <Row depth={1} label={d.name} onLabel={() => flip(k)}
                toggle={<Toggle open={has(k)} label={d.name} onClick={() => flip(k)} />} />
              {has(k) && (list.length === 0
                ? <div className="tree__empty tree__empty--d2">No cameras</div>
                : list.map((c) => (
                  <Row key={c.id} depth={2} to={`/app?camera=${c.id}`} active={onLive && q.get("camera") === c.id} label={cameraLabel(c)} />
                )))}
            </div>
          );
        })
      )}

      <Row depth={0} to="/app/events" active={onLog && !q.get("department")} icon={<IconLog />} label="Violation log"
        toggle={<Toggle open={has("log")} label="Violation log" onClick={() => flip("log")} />} />
      {has("log") && (
        deps.length === 0 ? <div className="tree__empty">No departments yet</div> : deps.map((d) => (
          <Row key={d.id} depth={1} to={`/app/events?department=${d.id}`} active={onLog && q.get("department") === d.id} label={d.name} />
        ))
      )}
    </div>
  );
}
