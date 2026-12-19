import { useState } from "react";
import { Link } from "react-router-dom";
import { Brand } from "./Brand";

declare const __BUILD_TIME__: string;

/** Official logo from /public/logos. If the file is missing, the organisation name is shown instead. */
function Logo({ src, alt, className }: { src: string; alt: string; className: string }) {
  const [ok, setOk] = useState(true);
  return ok
    ? <img className={className} src={src} alt={alt} onError={() => setOk(false)} />
    : <span className="site-footer__logo-text">{alt}</span>;
}

const updated = new Date(__BUILD_TIME__).toLocaleString("en-IN", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer__grid">
        <div className="site-footer__col">
          <Brand />
          <p className="site-footer__about">AI-based PPE compliance monitoring for factories and construction sites, with snapshot evidence for every violation.</p>
          <Logo className="site-footer__meity" src="/logos/meity.svg" alt="Ministry of Electronics and Information Technology" />
        </div>

        <div className="site-footer__col">
          <h2 className="site-footer__head">Designed and developed by</h2>
          <Logo className="site-footer__cdac" src="/logos/cdac.svg" alt="C-DAC" />
          <address>
            Centre for Development of Advanced Computing (C-DAC), Kolkata<br />
            Plot - E-2/1, Block-GP<br />
            Sector-V, Salt Lake Electronics Complex,<br />
            Kolkata - 700091, West Bengal, India
          </address>
        </div>

        <nav className="site-footer__col" aria-label="Footer">
          <h2 className="site-footer__head">Navigate</h2>
          <ul>
            <li><a href="/#how">How it works</a></li>
            <li><Link to="/login">Sign in</Link></li>
            <li><Link to="/app">Live monitoring</Link></li>
            <li><Link to="/app/events">Violation log</Link></li>
          </ul>
        </nav>
      </div>

      <div className="site-footer__bottom">
        <span>© Centre for Development of Advanced Computing (C-DAC)</span>
        <span className="site-footer__sep" aria-hidden="true" />
        <span>Last Updated: {updated} IST</span>
      </div>
    </footer>
  );
}
