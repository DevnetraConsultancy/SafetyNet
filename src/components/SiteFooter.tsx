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

const SOCIAL = [
  { name: "Facebook", icon: "facebook", href: "https://www.facebook.com/people/Cdac-Cpam-AG-FP/pfbid02qwJUAihG9hYPkjNZhnzrjoicSYa1CJB1kzgQt9KvdFVYfKvpNq4y8uKHqqBAGAywl/" },
  { name: "Instagram", icon: "instagram", href: "https://www.instagram.com/cpamagnfp/" },
  { name: "YouTube", icon: "youtube", href: "https://www.youtube.com/channel/UC11bN7Q8SC97l5IxNQ1GgyA" },
  { name: "LinkedIn", icon: "linkedin", href: "https://www.linkedin.com/in/cpam-agnfp-1622a9424/" },
  { name: "X", icon: "twitter", href: "https://x.com/cpamagnfp" },
];

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer__grid">
        <div className="site-footer__col">
          <Brand />
          <p className="site-footer__about">AI-based PPE compliance monitoring for factories and construction sites, with snapshot evidence for every violation.</p>
          <a className="site-footer__logo-link" href="https://www.meity.gov.in/" target="_blank" rel="noopener noreferrer">
            <Logo className="site-footer__meity" src="/logos/meity.svg" alt="Ministry of Electronics and Information Technology" />
          </a>
        </div>

        <div className="site-footer__col">
          <h2 className="site-footer__head">Designed and developed by</h2>
          <a className="site-footer__logo-link" href="https://cdac.in/" target="_blank" rel="noopener noreferrer">
            <Logo className="site-footer__cdac" src="/logos/cdac.png" alt="C-DAC" />
          </a>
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
            <li><Link to="/privacy">Privacy Policy</Link></li>
            <li><Link to="/terms">Terms of Service</Link></li>
          </ul>
        </nav>

        <div className="site-footer__col">
          <h2 className="site-footer__head">Contact us</h2>
          <ul>
            <li><a href="tel:+913323579846">Phone: 033 2357 9846</a></li>
            <li><a href="mailto:cpamagnfp@gmail.com">Email: cpamagnfp@gmail.com</a></li>
          </ul>
          <ul className="site-footer__social" aria-label="Social media">
            {SOCIAL.map((s) => (
              <li key={s.name}>
                <a href={s.href} target="_blank" rel="noopener noreferrer" aria-label={s.name} title={s.name}>
                  <img src={`/logos/${s.icon}.svg`} alt="" width={24} height={24} />
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="site-footer__bottom">
        <span>© Centre for Development of Advanced Computing (C-DAC)</span>
        <span className="site-footer__sep" aria-hidden="true" />
        <span>Last Updated: {updated} IST</span>
      </div>
    </footer>
  );
}
