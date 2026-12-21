import { Link } from "react-router-dom";
import { Brand } from "../components/Brand";
import { SiteScene } from "../components/SiteScene";
import { PpeSign } from "../components/PpeSign";
import { PPE_ITEMS } from "../../shared/ppe";
import { useAuth } from "../lib/auth";
import { SiteFooter } from "../components/SiteFooter";

export default function Landing() {
  const { user } = useAuth();
  const go = user ? "/app" : "/login";
  return (
    <div className="landing">
      <div className="hero-wrap">
        <header className="topbar">
          <Brand />
          <Link className="btn btn--light btn--sm" to={go}>{user ? "Open Dashboard" : "Sign In"}</Link>
        </header>
        <section className="hero">
          <div>
            <h1>Industrial safety compliance, verified on every frame.</h1>
            <p className="hero__lede">
              AI-based PPE detection for factories and construction sites. Every worker is marked compliant in green, or
              non-compliant in red with the missing item named, and each violation is logged with photographic evidence.
            </p>
            <div className="hero__cta">
              <Link className="btn btn--primary" to={go}>{user ? "Open SafetyNet" : "Sign In"}</Link>
              <a className="btn btn--light" href="#how">See How It Works</a>
            </div>
          </div>
          <figure className="hero__frame" style={{ margin: 0 }}>
            <figcaption className="hero__frame-bar">
              <span className="live-dot">Gate 2 Camera</span>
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
            <h3>Set the PPE Requirement</h3>
            <p>Select the mandatory PPE for the work area. A blast furnace area may require a safety helmet, hi-vis vest and safety footwear; a crane bay may also prohibit mobile phone use.</p>
          </li>
          <li>
            <h3>Connect a Video Source</h3>
            <p>Use a live camera, or upload a photo or video for audit. Inference runs in the browser, so footage does not leave the device.</p>
          </li>
          <li>
            <h3>Review Violations</h3>
            <p>Each non-compliance event is recorded with a timestamped snapshot, giving supervisors evidence for corrective action and audits.</p>
          </li>
        </ol>
      </section>

      <section className="gearband">
        <div>
          <h2>Four Automated Safety Checks</h2>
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
