import { Link } from "react-router-dom";
import { Brand } from "../components/Brand";
import { SiteFooter } from "../components/SiteFooter";

const OPERATOR = "Devnetra Consultancy";
const CONTACT = "devnetraconsultancy@gmail.com";
const UPDATED = "21 December 2026 (model training section added)";

function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="landing">
      <div className="hero-wrap">
        <header className="topbar">
          <Brand />
          <Link className="btn btn--light btn--sm" to="/login">Sign In</Link>
        </header>
        <div className="tape" role="presentation" />
      </div>
      <main className="legal">
        <h1>{title}</h1>
        <p className="legal__meta">Last updated: {UPDATED}</p>
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}

export function Privacy() {
  return (
    <LegalPage title="Privacy Policy">
      <p>
        SafetyNet is an industrial safety compliance service operated by {OPERATOR} ("we", "us"). This policy explains what
        information SafetyNet processes, why, and the choices you have. It applies to the website at
        safetynet.devnetraconsultancy.workers.dev and the SafetyNet application.
      </p>

      <h2>Information We Process</h2>
      <ul>
        <li><b>Account information:</b> name, email address, role and organisation, and a one-way hash of the password. Passwords are never stored in readable form.</li>
        <li><b>Employee details entered by an organisation administrator:</b> designation, employee ID, mobile number, address and only the last four digits of the Aadhaar number. The full Aadhaar number is never stored.</li>
        <li><b>Safety records:</b> when a PPE violation is detected, a snapshot image, the time, the missing PPE items and the number of people in the frame.</li>
        <li><b>Site configuration:</b> department names, camera names, locations, MAC addresses and stream addresses.</li>
        <li><b>Technical data:</b> a session cookie that keeps you signed in, and records of failed sign-in attempts used to block password guessing.</li>
      </ul>
      <p>
        Live video is analysed inside your own browser. Camera footage is not uploaded to our servers; only the snapshot of a
        recorded violation is stored.
      </p>

      <h2>How We Use Information</h2>
      <ul>
        <li>To provide sign-in, user management and PPE compliance monitoring to your organisation.</li>
        <li>To send account emails: invitations to set a password and password-reset links.</li>
        <li>To keep the service secure, including preventing unauthorised access.</li>
        <li>To train and improve the SafetyNet PPE detection model using violation snapshots (see below).</li>
      </ul>
      <p>We do not sell personal information and we do not use it for advertising.</p>

      <h2>Use of snapshots to improve the AI model</h2>
      <p>
        Violation snapshots recorded by any organisation may be reviewed by {OPERATOR} and used to train and improve the
        SafetyNet PPE detection model, which is shared by all customers. Snapshots used for training are labelled only with
        PPE information (for example helmet or no helmet); names, employee details and Aadhaar digits are never added to
        training data. Training copies are kept by {OPERATOR} for as long as the model is in use. An organisation that does
        not want its snapshots used for training can ask us in writing at <a href={`mailto:${CONTACT}`}>{CONTACT}</a>, and we
        will stop using its new snapshots.
      </p>

      <h2>Google User Data</h2>
      <p>
        SafetyNet connects to a single Gmail account owned by {OPERATOR}, with the permission to send email
        (<code>gmail.send</code>), only so that it can send invitation and password-reset emails. SafetyNet does not read,
        store, scan or delete any email, and does not access contacts, files or any other Google data. The basic profile
        email of the connected account is used only to show which address emails are sent from.
      </p>
      <p>
        SafetyNet's use and transfer of information received from Google APIs adheres to the{" "}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Google API Services User Data Policy</a>,
        including the Limited Use requirements. Google user data is not transferred to others, not used for advertising and not
        used to train AI models.
      </p>

      <h2>Where Information Is Stored</h2>
      <p>
        Data is stored on Cloudflare infrastructure (database and file storage), with the database located in the Asia-Pacific
        region. Access is limited by role: each organisation can see only its own data.
      </p>

      <h2>Retention</h2>
      <p>
        Account and safety records are kept while the organisation uses SafetyNet. When an administrator deletes a user, the
        user's contact details and password are removed; violation records remain for the organisation's safety audit trail.
        An organisation can ask us to delete all of its data.
      </p>

      <h2>Your Rights</h2>
      <p>
        Under the Digital Personal Data Protection Act, 2023, you may ask to access, correct or erase your personal data, and
        to raise a grievance. Employees should first contact their organisation's SafetyNet administrator. You can also write
        to us at <a href={`mailto:${CONTACT}`}>{CONTACT}</a>; we respond within 30 days.
      </p>

      <h2>Security</h2>
      <p>
        Connections use HTTPS. Passwords are hashed with PBKDF2, password links work once and expire, and repeated wrong
        passwords temporarily block sign-in.
      </p>

      <h2>Changes</h2>
      <p>We will update this page when the way we handle information changes, and change the date at the top.</p>

      <h2>Contact</h2>
      <p>{OPERATOR} · <a href={`mailto:${CONTACT}`}>{CONTACT}</a></p>
    </LegalPage>
  );
}

export function Terms() {
  return (
    <LegalPage title="Terms of Service">
      <p>
        These terms govern the use of SafetyNet, an industrial safety compliance service operated by {OPERATOR}. By signing in
        you agree to them on behalf of yourself and your organisation.
      </p>

      <h2>Accounts</h2>
      <ul>
        <li>Accounts are created by the SafetyNet administrator of your organisation. Keep your password private and do not share accounts.</li>
        <li>Organisation administrators are responsible for the people they add and for the accuracy of the employee details they enter.</li>
        <li>Organisations must have a lawful basis, and give any notice required by law, before monitoring workers with cameras.</li>
      </ul>

      <h2>Acceptable Use</h2>
      <p>
        Do not attempt to access another organisation's data, disrupt the service, reverse-engineer it, or use it for any
        unlawful purpose.
      </p>

      <h2>AI detection is an aid, not a guarantee</h2>
      <p>
        SafetyNet uses automated detection that can miss PPE or report it incorrectly, especially in poor light, at long
        distances or when people are partly hidden. It supports, and does not replace, supervision, safety procedures and the
        employer's legal duties under applicable occupational safety law.
      </p>

      <h2>Data</h2>
      <p>
        Your organisation owns the data it puts into SafetyNet. We process it to provide the service, as described in the{" "}
        <Link to="/privacy">Privacy Policy</Link>.
      </p>
      <p>
        <b>Model training.</b> By using SafetyNet, your organisation permits {OPERATOR} to copy violation snapshots and use
        them to train and improve the SafetyNet detection model. Training data carries PPE labels only, not personal details.
        Your organisation must inform its workers that camera snapshots may be used this way. To opt out of future use,
        write to <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
      </p>

      <h2>Availability and Changes</h2>
      <p>
        We work to keep SafetyNet available but do not guarantee uninterrupted service. We may improve or change features, and
        will update these terms when needed.
      </p>

      <h2>Liability</h2>
      <p>
        To the extent permitted by law, SafetyNet is provided "as is", and {OPERATOR} is not liable for indirect or
        consequential losses, or for incidents that the service did not detect.
      </p>

      <h2>Governing Law</h2>
      <p>These terms are governed by the laws of India. Courts at Kolkata, West Bengal have jurisdiction.</p>

      <h2>Contact</h2>
      <p>{OPERATOR} · <a href={`mailto:${CONTACT}`}>{CONTACT}</a></p>
    </LegalPage>
  );
}
