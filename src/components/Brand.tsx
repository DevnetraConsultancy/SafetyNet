import { Link } from "react-router-dom";

/** SafetyNet mark: a hard hat inside camera-scan corners (PPE checked by AI vision). */
export function Brand({ to = "/" }: { to?: string }) {
  return (
    <Link to={to} className="brand" aria-label="SafetyNet home">
      <svg className="brand__mark" viewBox="0 0 48 48" aria-hidden="true">
        <rect x="1" y="1" width="46" height="46" rx="12" fill="#FFC400"/><path d="M8 9V6.5A1.5 1.5 0 0 1 9.5 5H12M36 5h2.5A1.5 1.5 0 0 1 40 6.5V9M40 39v2.5a1.5 1.5 0 0 1-1.5 1.5H36M12 43H9.5A1.5 1.5 0 0 1 8 41.5V39" stroke="#141414" strokeWidth="2.4" fill="none" strokeLinecap="round"/><path d="M12.5 30.5C12.5 22 17.6 15.5 24 15.5S35.5 22 35.5 30.5z" fill="#141414"/><path d="M21.6 15.8 22.4 24h3.2l.8-8.2a12 12 0 0 0-4.8 0z" fill="#FFC400"/><rect x="9" y="30" width="30" height="4.6" rx="2.3" fill="#141414"/>
      </svg>
      <span className="brand__word">Safety<span>Net</span></span>
    </Link>
  );
}
