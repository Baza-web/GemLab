import Link from "next/link";
import { redirect } from "next/navigation";
import { salesSiteIsOn } from "../../lib/sales-site";
import { IndexScale, SpecimenCard, SpecimenQr } from "./Specimen";

const STEPS = [
  ["Intake", "Register the customer and the stone. Each sample gets its own number."],
  ["Testing", "Record examinations and measurements against the stone."],
  ["Draft", "The certificate fills itself from the record. Check it on screen."],
  ["Issue", "An authorised person issues it. The number and QR code are created then, once."],
  ["Handover", "Print it, check it, and record when it leaves for the client."],
];

const ROLES: Array<[role: string, ...access: string[]]> = [
  ["Owner and administrator", "Yes", "Yes", "Yes", "Yes", "Yes"],
  ["Certification officer", "No", "No", "Yes", "Yes", "No"],
  ["Gemmologist", "No", "Yes", "Yes", "No", "No"],
  ["Reception", "Yes", "No", "No", "No", "No"],
  ["Customer service", "View only", "No", "View only", "No", "No"],
];

export default function HomePage() {
  // Without the sales pages, this address is only for checking certificates.
  if (!salesSiteIsOn()) redirect("/verify");

  return (
    <>
      <section className="hero">
        <div className="wrap hero-grid">
          <div>
            <h1>Test the stone. We’ll run the laboratory.</h1>
            <p className="lead">
              Intake, testing, certificates and live verification for gem and jewellery laboratories.
            </p>
            <div className="actions">
              <Link href="/demo" className="button">
                Book a demo
              </Link>
              <Link href="/pricing" className="button quiet">
                See pricing
              </Link>
            </div>
          </div>
          <SpecimenCard />
        </div>
        <div className="wrap">
          <IndexScale />
        </div>
      </section>

      <section className="band line-top">
        <div className="wrap">
          <h2>One record, from the front desk to the finished certificate</h2>
          <p className="lead">
            Enter the stone once. Every step after that reads the same record, so the certificate says what the
            gemmologist recorded.
          </p>
          <ol className="steps">
            {STEPS.map(([title, body]) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="band line-top">
        <div className="wrap">
          <h2>Tick the formats you want, preview them, print</h2>
          <div className="formats">
            <figure>
              <div className="sheet full" aria-hidden="true">
                <b>Your laboratory</b>
                <i />
                <i />
                <i />
                <i />
                <i />
                <SpecimenQr />
              </div>
              <figcaption>
                <h3>Full report</h3>
                <p>A4, 210 × 297 mm</p>
              </figcaption>
            </figure>
            <figure>
              <div className="sheet slim" aria-hidden="true">
                <b>Your laboratory</b>
                <i />
                <i />
                <i />
                <i />
                <SpecimenQr />
              </div>
              <figcaption>
                <h3>Slim report</h3>
                <p>99 × 210 mm</p>
              </figcaption>
            </figure>
            <figure>
              <div className="sheet pvc" aria-hidden="true">
                <b>Your laboratory</b>
                <span>
                  Sapphire
                  <br />
                  2.04 ct
                </span>
                <SpecimenQr />
              </div>
              <figcaption>
                <h3>PVC card</h3>
                <p>Credit-card size, 85.6 × 54 mm, front and back</p>
              </figcaption>
            </figure>
          </div>
        </div>
      </section>

      <section className="band dark">
        <div className="wrap verify">
          <div>
            <h2>Scan the code and see the laboratory’s own record</h2>
            <p className="lead">
              Each check reads the live record. The page shows whether the certificate is valid, amended, replaced or
              withdrawn, with no app and no sign-in.
            </p>
            <p className="aside">Customer names and prices never appear.</p>
          </div>
          <div className="phone" role="img" aria-label="A sample check: valid, issued by the laboratory, report SPEC-0001">
            <p>Your laboratory</p>
            <p className="valid">Valid</p>
            <p>Issued by the laboratory</p>
            <hr />
            <p>Report number</p>
            <p className="value">SPEC-0001</p>
            <p>Stone</p>
            <p className="value">Sapphire, 2.04 ct</p>
            <p>Shape</p>
            <p className="value">Cushion</p>
          </div>
        </div>
      </section>

      <section className="band">
        <div className="wrap">
          <h2>Each person opens only what their job needs</h2>
          <p className="lead">A gemmologist prepares the certificate. An authorised person issues it.</p>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="What each role can do">
            <table>
              <thead>
                <tr>
                  <th scope="col">Role</th>
                  <th scope="col">Take in stones</th>
                  <th scope="col">Record tests</th>
                  <th scope="col">Draft certificates</th>
                  <th scope="col">Issue certificates</th>
                  <th scope="col">Manage access</th>
                </tr>
              </thead>
              <tbody>
                {ROLES.map(([role, ...access]) => (
                  <tr key={role}>
                    <th scope="row">{role}</th>
                    {access.map((answer, i) => (
                      <td key={i} className={answer === "Yes" ? "yes" : undefined}>
                        {answer}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="band coral">
        <div className="wrap">
          <h2>Your name on the certificate. Your records in your hands.</h2>
          <div className="pairs">
            <div>
              <h3>Your own identity</h3>
              <p>
                Certificates carry your logo, your wording, your number prefix and your signature. No other laboratory’s
                name appears.
              </p>
            </div>
            <div>
              <h3>Separate from every other laboratory</h3>
              <p>Each laboratory’s records are kept apart. No other laboratory can open yours.</p>
            </div>
            <div>
              <h3>A copy in your own Google Drive</h3>
              <p>Every issued certificate is saved to your Drive as a PDF, named by its number.</p>
            </div>
            <div>
              <h3>Find and reprint in seconds</h3>
              <p>Type the number, open the certificate and print it again. Every reprint is recorded.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="band closing">
        <div className="wrap">
          <h2>Pay for the certificates you issue</h2>
          <p className="lead">
            Plans go by certificates issued in a month. Drafts, previews, reprints and QR code checks never count.
          </p>
          <div className="actions">
            <Link href="/pricing" className="button">
              See pricing
            </Link>
            <Link href="/demo" className="button quiet">
              Book a demo
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
