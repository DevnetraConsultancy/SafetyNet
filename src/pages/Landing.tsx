import { Link } from "react-router-dom";
import { Brand } from "../components/Brand";
import { SiteScene } from "../components/SiteScene";
import { PpeSign } from "../components/PpeSign";
import { PPE_ITEMS } from "../../shared/ppe";
import { useAuth } from "../lib/auth";
import { SiteFooter } from "../components/SiteFooter";

/** Official multi-colour Google "G", shown on the Google sign-in button. */
function GoogleMark() {
  return (
    <span className="gmark" aria-hidden="true">
      <svg viewBox="0 0 48 48" width="20" height="20">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
      </svg>
    </span>
  );
}

export default function Landing() {
  const { user } = useAuth();
  const go = user ? "/app" : "/login";
  return (
    <div className="landing">
      <div className="hero-wrap">
        <header className="topbar">
          <Brand />
          <Link className="btn btn--light btn--sm" to={go}>{user ? "Open dashboard" : "Sign in"}</Link>
        </header>
        <section className="hero">
          <div>
            <h1>Industrial safety compliance, verified on every frame.</h1>
            <p className="hero__lede">
              AI-based PPE detection for factories and construction sites. Every worker is marked compliant in green, or
              non-compliant in red with the missing item named, and each violation is logged with photographic evidence.
            </p>
            <div className="hero__cta">
              {user ? (
                <Link className="btn btn--primary" to={go}>Open live monitoring</Link>
              ) : (
                <Link className="btn btn--google" to={go}><GoogleMark />Sign in with Google</Link>
              )}
              <a className="btn btn--light" href="#how">See how it works</a>
            </div>
          </div>
          <figure className="hero__frame" style={{ margin: 0 }}>
            <figcaption className="hero__frame-bar">
              <span className="live-dot">Gate 2 camera</span>
              <span className="num">Compliance 2/3</span>
            </figcaption>
            <SiteScene />
          </figure>
        </section>
        <div className="tape" role="presentation" />
      </div>

      <section className="steps" id="how">
        <h2>From camera feed to audit-ready compliance record</h2>
        <ol>
          <li>
            <h3>Set the PPE requirement</h3>
            <p>Select the mandatory PPE for the work area. A blast furnace area may require a safety helmet, hi-vis vest and safety footwear; a crane bay may also prohibit mobile phone use.</p>
          </li>
          <li>
            <h3>Connect a video source</h3>
            <p>Use a live camera, or upload a photo or video for audit. Inference runs in the browser, so footage does not leave the device.</p>
          </li>
          <li>
            <h3>Review violations</h3>
            <p>Each non-compliance event is recorded with a timestamped snapshot, giving supervisors evidence for corrective action and audits.</p>
          </li>
        </ol>
      </section>

      <section className="gearband">
        <div>
          <h2>Four automated safety checks</h2>
          <p>Safety helmet (with helmet colour), hi-vis vest or PPE kit, safety footwear and mobile phone use, with a live worker count. The detection model is trained on public PPE datasets and improves through site-specific images annotated in the Training Lab.</p>
        </div>
        <div className="gearband__signs">
          {PPE_ITEMS.map((p) => (
            <div key={p.id} className="gearband__sign">
              <PpeSign id={p.id} size={64} />
              {p.label}
            </div>
          ))}
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
