import { Link } from "react-router-dom";
import { Brand } from "../components/Brand";
import { SiteScene } from "../components/SiteScene";
import { PpeSign } from "../components/PpeSign";
import { PPE_ITEMS } from "../../shared/ppe";
import { useAuth } from "../lib/auth";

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
            <h1>PPE compliance, verified on every frame.</h1>
            <p className="hero__lede">
              AI-based PPE detection for factories and construction sites. Every worker is marked compliant in green, or
              non-compliant in red with the missing item named, and each violation is logged with photographic evidence.
            </p>
            <div className="hero__cta">
              <Link className="btn btn--primary" to={go}>{user ? "Open live monitoring" : "Sign in with Google"}</Link>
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
            <p>Select the mandatory PPE for the work area. A welding bay may require eye protection and gloves; scaffolding requires a safety helmet and safety footwear.</p>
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
          <h2>Six PPE categories</h2>
          <p>The detection model is trained on public PPE datasets and improves through site-specific images annotated in the Training Lab.</p>
        </div>
        <div className="gearband__signs">
          {PPE_ITEMS.map((p) => (
            <div key={p.id} className="gearband__sign">
              <PpeSign id={p.id} size={64} />
              {p.label}
              <small>{p.bn}</small>
            </div>
          ))}
        </div>
      </section>

      <footer className="footer">
        <span>SafetyNet by Devnetra Consultancy</span>
        <span>On-device inference. Only violation snapshots are stored.</span>
      </footer>
    </div>
  );
}
