import { Link } from "react-router-dom";

export function Brand({ to = "/" }: { to?: string }) {
  return (
    <Link to={to} className="brand" aria-label="SafetyNet home">
      <svg className="brand__mark" viewBox="0 0 48 48" aria-hidden="true">
        <circle cx="24" cy="24" r="23" fill="#FFC400" />
        <path d="M12 29a12 12 0 0 1 24 0z" fill="#141414" />
        <rect x="9" y="29" width="30" height="4" rx="2" fill="#141414" />
        <rect x="22.5" y="15" width="3" height="9" rx="1.5" fill="#FFC400" />
      </svg>
      SafetyNet
    </Link>
  );
}
