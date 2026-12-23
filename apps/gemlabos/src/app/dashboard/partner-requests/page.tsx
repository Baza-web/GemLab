"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  CircleSlash,
  Clock,
  FileCheck2,
  Inbox,
  PackageCheck,
  PackageSearch,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import {
  ApiError,
  acceptPartnerSubmission,
  currentPermissions,
  fetchCustomers,
  fetchPartnerSubmissions,
  fetchSamples,
  rejectPartnerSubmission,
} from "../../../lib/api";
import { CERTIFICATE_TYPE_LABELS } from "../../../lib/types";
import type {
  AcceptPartnerSubmissionInput,
  Customer,
  PartnerSubmission,
  PartnerSubmissionStatus,
  Sample,
} from "../../../lib/types";
import "../partner-pages.css";

const STATUS_META: Record<
  PartnerSubmissionStatus,
  { label: string; className: string; icon: typeof Clock; meaning: string }
> = {
  REQUESTED: {
    label: "Requested",
    className: "pp-status-requested",
    icon: Clock,
    meaning: "Waiting for the laboratory to accept or reject",
  },
  RECEIVED: {
    label: "Received",
    className: "pp-status-received",
    icon: PackageCheck,
    meaning: "Accepted and registered as a sample; no certificate issued yet",
  },
  CERTIFIED: {
    label: "Certified",
    className: "pp-status-certified",
    icon: CheckCircle2,
    meaning: "A certificate has been issued for this item",
  },
  REJECTED: { label: "Rejected", className: "pp-status-rejected", icon: XCircle, meaning: "Declined by the laboratory" },
  CANCELLED: {
    label: "Cancelled",
    className: "pp-status-cancelled",
    icon: CircleSlash,
    meaning: "Withdrawn by the partner before it arrived",
  },
};

const FILTERS: { value: PartnerSubmissionStatus | "ALL"; label: string }[] = [
  { value: "ALL", label: "All" },
  { value: "REQUESTED", label: "Requested" },
  { value: "RECEIVED", label: "Received" },
  { value: "CERTIFIED", label: "Certified" },
  { value: "REJECTED", label: "Rejected" },
  { value: "CANCELLED", label: "Cancelled" },
];

const DECLARED_LABELS: { key: keyof PartnerSubmission["declared"]; label: string }[] = [
  { key: "species", label: "Species" },
  { key: "variety", label: "Variety" },
  { key: "weightCarats", label: "Weight (ct)" },
  { key: "color", label: "Colour" },
  { key: "shape", label: "Shape" },
];

const JEWELLERY_TYPES = ["RING", "NECKLACE", "BRACELET", "EARRINGS", "PENDANT", "BROOCH", "OTHER"];

function StatusBadge({ status }: { status: PartnerSubmissionStatus }) {
  const meta = STATUS_META[status];
  const Icon = meta.icon;
  return (
    <span className={`pp-status ${meta.className}`} title={meta.meaning}>
      <Icon aria-hidden="true" />
      {meta.label}
    </span>
  );
}

/** "3 hours ago" — how long the request has been in the queue. */
function ageOf(iso: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function customerLabel(customer: Customer): string {
  return customer.companyName || customer.fullName || customer.email || "Unnamed customer";
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return `You don't have permission to do this. ${err.message}`;
    if (err.status === 409) return `${err.message} Refresh the list to see its current state.`;
    return err.message;
  }
  return fallback;
}

type LoadState = "loading" | "ready" | "forbidden" | "error";

export default function PartnerRequestsPage() {
  const [submissions, setSubmissions] = useState<PartnerSubmission[]>([]);
  const [filter, setFilter] = useState<PartnerSubmissionStatus | "ALL">("ALL");
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [notice, setNotice] = useState<string | null>(null);

  const [acceptTarget, setAcceptTarget] = useState<PartnerSubmission | null>(null);
  const [rejectTarget, setRejectTarget] = useState<PartnerSubmission | null>(null);

  const load = useCallback(async (status: PartnerSubmissionStatus | "ALL") => {
    setLoadState("loading");
    setLoadError(null);
    try {
      setSubmissions(await fetchPartnerSubmissions(status === "ALL" ? undefined : status));
      setNow(Date.now());
      setLoadState("ready");
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setLoadState("forbidden");
      } else {
        setLoadError(err instanceof ApiError ? err.message : "Could not reach the server.");
        setLoadState("error");
      }
    }
  }, []);

  useEffect(() => {
    setCanManage(currentPermissions().includes("partnerSubmission:manage"));
  }, []);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  function handleDone(message: string) {
    setAcceptTarget(null);
    setRejectTarget(null);
    setNotice(message);
    void load(filter);
  }

  if (loadState === "forbidden") {
    return (
      <div className="pp-page">
        <div className="gl-page-header pp-header">
          <h1 className="gl-page-title">Partner requests</h1>
        </div>
        <div className="pp-banner pp-banner-warning" role="alert">
          <ShieldAlert aria-hidden="true" />
          <div className="pp-banner-body">
            <p>
              <strong>You don&rsquo;t have access to partner requests.</strong> Reception, laboratory assistants,
              managers, administrators and owners can see this queue. Ask an administrator if you need it.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const filterLabel = FILTERS.find((f) => f.value === filter)?.label ?? "All";

  return (
    <div className="pp-page">
      <div className="gl-page-header pp-header">
        <div>
          <h1 className="gl-page-title">Partner requests</h1>
          <p className="gl-page-subtitle pp-lede">
            Items a connected system has asked you to certify. Accept a request when the item is in your hands
            &mdash; that registers it as a sample. The partner sees every change here automatically.
          </p>
        </div>
        <button
          type="button"
          className="gl-button-secondary pp-touch"
          onClick={() => void load(filter)}
          disabled={loadState === "loading"}
        >
          <RefreshCw aria-hidden="true" />
          Refresh
        </button>
      </div>

      <fieldset className="pp-filter">
        <legend>Show</legend>
        {FILTERS.map((option) => (
          <button
            key={option.value}
            type="button"
            className="pp-chip"
            aria-pressed={filter === option.value}
            onClick={() => setFilter(option.value)}
          >
            {option.label}
          </button>
        ))}
      </fieldset>

      {notice && (
        <div className="pp-banner pp-banner-success" role="status" style={{ marginBottom: "1rem" }}>
          <CheckCircle2 aria-hidden="true" />
          <div className="pp-banner-body">
            <p>{notice}</p>
          </div>
        </div>
      )}

      <section className="gl-card" aria-label={`${filterLabel} partner requests`}>
        {loadState === "loading" && (
          <div className="pp-skeleton-rows" aria-busy="true" aria-label="Loading partner requests">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="gl-skeleton" style={{ height: 64 }} />
            ))}
          </div>
        )}

        {loadState === "error" && (
          <div className="pp-banner pp-banner-error" role="alert">
            <AlertTriangle aria-hidden="true" />
            <div className="pp-banner-body">
              <p>
                <strong>The requests could not be loaded.</strong> {loadError}
              </p>
              <div className="pp-actions">
                <button type="button" className="gl-button-secondary pp-touch" onClick={() => void load(filter)}>
                  <RefreshCw aria-hidden="true" />
                  Try again
                </button>
              </div>
            </div>
          </div>
        )}

        {loadState === "ready" && submissions.length === 0 && (
          <div className="gl-empty">
            <Inbox aria-hidden="true" />
            <p>
              <strong>{filter === "ALL" ? "No partner requests yet." : `No ${filterLabel.toLowerCase()} requests.`}</strong>
            </p>
            <p>
              {filter === "ALL" ? (
                <>
                  Requests appear here when a connected system sends one. To connect a system, issue it a key in{" "}
                  <Link href="/dashboard/partner-access" className="pp-link" style={{ minHeight: 0 }}>
                    Partner access
                  </Link>
                  .
                </>
              ) : (
                "Choose another status above to see the rest of the queue."
              )}
            </p>
          </div>
        )}

        {loadState === "ready" && submissions.length > 0 && (
          <div className="gl-table-wrap pp-table-wrap">
            <table className="pp-table">
              <thead>
                <tr>
                  <th scope="col">Request</th>
                  <th scope="col">Status</th>
                  <th scope="col">Item</th>
                  <th scope="col">Lab records</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {submissions.map((submission) => (
                  <tr key={submission.id} data-testid={`request-${submission.externalReference}`}>
                    <td>
                      <div className="pp-primary pp-mono">{submission.externalReference}</div>
                      <div className="pp-secondary">From {submission.partner.name}</div>
                      {submission.partnerCredential.name !== submission.partner.name && (
                        <div className="pp-secondary">Sent with key &ldquo;{submission.partnerCredential.name}&rdquo;</div>
                      )}
                      <div className="pp-secondary" title={formatDateTime(submission.createdAt)}>
                        {ageOf(submission.createdAt, now)}
                      </div>
                    </td>
                    <td data-label="Status">
                      <StatusBadge status={submission.status} />
                      {submission.status === "REJECTED" && submission.rejectionReason && (
                        <div className="pp-note pp-note-danger">Reason given: {submission.rejectionReason}</div>
                      )}
                    </td>
                    <td data-label="Item">
                      <div className="pp-primary">{submission.description}</div>
                      <div className="pp-secondary">
                        {submission.itemKind === "JEWELLERY" ? "Jewellery" : "Gemstone"} &middot; wants{" "}
                        {CERTIFICATE_TYPE_LABELS[submission.requestedCertificateType] ??
                          submission.requestedCertificateType}
                      </div>
                      {DECLARED_LABELS.some(({ key }) => submission.declared[key]) && (
                        <ul className="pp-declared" aria-label="Declared by the partner, not verified">
                          {DECLARED_LABELS.filter(({ key }) => submission.declared[key]).map(({ key, label }) => (
                            <li key={key}>
                              {label}: <strong>{submission.declared[key]}</strong>
                            </li>
                          ))}
                          <li>declared, not verified</li>
                        </ul>
                      )}
                      {submission.notes && <div className="pp-note">Partner note: {submission.notes}</div>}
                    </td>
                    <td data-label="Lab records" className="pp-col-records">
                      {submission.sample || submission.certificates.length > 0 ? (
                        <div className="pp-links">
                          {submission.sample && (
                            <Link href="/dashboard/samples" className="pp-link">
                              <PackageSearch aria-hidden="true" />
                              <span>
                                Sample <span className="pp-mono">{submission.sample.sampleNumber}</span>
                              </span>
                            </Link>
                          )}
                          {submission.certificates.map((certificate) => (
                            <div className="pp-record" key={certificate.id}>
                              <Link href={`/dashboard/certificates/preview/${certificate.id}`} className="pp-link">
                                <FileCheck2 aria-hidden="true" />
                                <span>
                                  {certificate.certificateNumber ? (
                                    <>
                                      Certificate <span className="pp-mono">{certificate.certificateNumber}</span>
                                    </>
                                  ) : (
                                    "Draft certificate"
                                  )}
                                </span>
                              </Link>
                              {certificate.certificateNumber && certificate.status !== "ISSUED" && (
                                <span
                                  className={`pp-status ${certificate.status === "REVOKED" ? "pp-status-revoked" : "pp-status-cancelled"}`}
                                >
                                  {certificate.status === "REVOKED" ? (
                                    <Ban aria-hidden="true" />
                                  ) : (
                                    <CircleSlash aria-hidden="true" />
                                  )}
                                  {certificate.status.charAt(0) + certificate.status.slice(1).toLowerCase().replace(/_/g, " ")}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="pp-muted">None yet</span>
                      )}
                    </td>
                    <td>
                      <RowActions
                        submission={submission}
                        canManage={canManage}
                        onAccept={() => {
                          setNotice(null);
                          setAcceptTarget(submission);
                        }}
                        onReject={() => {
                          setNotice(null);
                          setRejectTarget(submission);
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {acceptTarget && (
        <AcceptDialog
          submission={acceptTarget}
          onClose={() => setAcceptTarget(null)}
          onAccepted={(updated) =>
            handleDone(
              `${updated.externalReference} accepted and registered as sample ${updated.sample?.sampleNumber ?? ""}. The partner now sees it as Received.`,
            )
          }
        />
      )}
      {rejectTarget && (
        <RejectDialog
          submission={rejectTarget}
          onClose={() => setRejectTarget(null)}
          onRejected={(updated) => handleDone(`${updated.externalReference} rejected. The partner can read your reason.`)}
        />
      )}
    </div>
  );
}

function RowActions({
  submission,
  canManage,
  onAccept,
  onReject,
}: {
  submission: PartnerSubmission;
  canManage: boolean;
  onAccept: () => void;
  onReject: () => void;
}) {
  if (submission.status === "CERTIFIED" || submission.status === "REJECTED" || submission.status === "CANCELLED") {
    return <span className="pp-muted">Closed</span>;
  }
  if (!canManage) {
    return <span className="pp-muted">View only</span>;
  }
  return (
    <div className="pp-actions">
      {submission.status === "REQUESTED" && (
        <button
          type="button"
          className="gl-button pp-touch"
          onClick={onAccept}
          aria-label={`Accept ${submission.externalReference} and register a sample`}
        >
          <PackageCheck aria-hidden="true" />
          Accept &amp; register sample
        </button>
      )}
      {submission.status === "RECEIVED" && (
        <Link href="/dashboard/certificates" className="gl-button-secondary pp-touch">
          <FileCheck2 aria-hidden="true" />
          Issue certificate
        </Link>
      )}
      <button
        type="button"
        className="gl-button-secondary pp-touch pp-danger"
        onClick={onReject}
        aria-label={`Reject ${submission.externalReference}`}
      >
        <Ban aria-hidden="true" />
        Reject
      </button>
    </div>
  );
}

/** Opens a native modal dialog as soon as it mounts (focus is trapped and
 * Escape closes it, both by the browser) and reports when it closes. */
function useModal(onClose: () => void, busy: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return {
    ref,
    onClose,
    // Escape must not abandon a request that is already on its way.
    onCancel: (e: React.SyntheticEvent) => {
      if (busy) e.preventDefault();
    },
  };
}

function AcceptDialog({
  submission,
  onClose,
  onAccepted,
}: {
  submission: PartnerSubmission;
  onClose: () => void;
  onAccepted: (updated: PartnerSubmission) => void;
}) {
  const isGemstone = submission.itemKind === "GEMSTONE";
  const declared = submission.declared;
  const declaredWeight = declared.weightCarats && /^\d+(\.\d+)?$/.test(declared.weightCarats.trim()) ? declared.weightCarats.trim() : "";

  const [mode, setMode] = useState<"new" | "existing">("new");
  const [sampleDescription, setSampleDescription] = useState(submission.description);
  const [customerId, setCustomerId] = useState("");
  const [recordReceived, setRecordReceived] = useState(true);
  const [registerItem, setRegisterItem] = useState(true);
  const [existingSampleId, setExistingSampleId] = useState("");

  const [species, setSpecies] = useState(declared.species ?? "");
  const [variety, setVariety] = useState(declared.variety ?? "");
  const [color, setColor] = useState(declared.color ?? "");
  const [shape, setShape] = useState(declared.shape ?? "");
  const [weightCarats, setWeightCarats] = useState(declaredWeight);

  const [jewelleryDescription, setJewelleryDescription] = useState(submission.description);
  const [itemType, setItemType] = useState("OTHER");
  const [metalType, setMetalType] = useState("");
  const [grossWeightGrams, setGrossWeightGrams] = useState("");

  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [samples, setSamples] = useState<Sample[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const modal = useModal(onClose, submitting);

  const permissions = currentPermissions();
  const canRegisterItem = permissions.includes(isGemstone ? "gemstone:create" : "jewellery:create");
  const canRecordCustody = permissions.includes("custody:create");
  const hasDeclared = DECLARED_LABELS.some(({ key }) => declared[key]);

  useEffect(() => {
    // Both lists are optional conveniences: without permission to read them
    // the dialog still works, it just offers fewer choices.
    fetchCustomers()
      .then(setCustomers)
      .catch(() => setCustomers([]));
    fetchSamples()
      .then(setSamples)
      .catch(() => setSamples([]));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    let input: AcceptPartnerSubmissionInput;
    if (mode === "existing") {
      if (!existingSampleId) {
        setError("Choose the sample this request belongs to.");
        return;
      }
      input = { existingSampleId };
    } else {
      if (!sampleDescription.trim()) {
        setError("Describe the sample as received.");
        return;
      }
      input = { sampleDescription: sampleDescription.trim() };
      if (customerId) input.customerId = customerId;
      if (recordReceived && canRecordCustody) input.recordReceived = true;

      if (registerItem && canRegisterItem) {
        if (isGemstone) {
          if (!species.trim()) {
            setError("Enter the species, or untick “Also register the gemstone now”.");
            return;
          }
          const weight = weightCarats.trim() ? Number(weightCarats) : undefined;
          if (weight !== undefined && (!Number.isFinite(weight) || weight <= 0)) {
            setError("Weight must be a number of carats greater than zero, such as 1.09.");
            return;
          }
          input.gemstone = {
            species: species.trim(),
            ...(variety.trim() ? { variety: variety.trim() } : {}),
            ...(color.trim() ? { color: color.trim() } : {}),
            ...(shape.trim() ? { shape: shape.trim() } : {}),
            ...(weight !== undefined ? { weightCarats: weight } : {}),
          };
        } else {
          if (!jewelleryDescription.trim()) {
            setError("Describe the jewellery item, or untick “Also register the jewellery item now”.");
            return;
          }
          const grams = grossWeightGrams.trim() ? Number(grossWeightGrams) : undefined;
          if (grams !== undefined && (!Number.isFinite(grams) || grams <= 0)) {
            setError("Gross weight must be a number of grams greater than zero.");
            return;
          }
          input.jewellery = {
            description: jewelleryDescription.trim(),
            itemType,
            ...(metalType.trim() ? { metalType: metalType.trim() } : {}),
            ...(grams !== undefined ? { grossWeightGrams: grams } : {}),
          };
        }
      }
    }

    setSubmitting(true);
    try {
      onAccepted(await acceptPartnerSubmission(submission.id, input));
    } catch (err) {
      setError(errorMessage(err, "Could not accept the request. Try again."));
      setSubmitting(false);
    }
  }

  return (
    <dialog {...modal} className="pp-dialog pp-page" aria-labelledby="pp-accept-title">
      <form className="pp-dialog-form" onSubmit={handleSubmit} noValidate>
        <div className="pp-dialog-head">
          <h2 className="pp-dialog-title" id="pp-accept-title">
            Accept &amp; register sample
          </h2>
          <p className="pp-dialog-sub">
            <span className="pp-mono">{submission.externalReference}</span> from {submission.partner.name}
          </p>
        </div>

        <div className="pp-dialog-body">
          <fieldset className="pp-fieldset">
            <legend>Where is this item in your records?</legend>
            <label className="pp-check">
              <input type="radio" name="pp-accept-mode" checked={mode === "new"} onChange={() => setMode("new")} />
              <span className="pp-check-text">
                <span className="pp-check-title">Register a new sample</span>
                <span className="pp-check-desc">The item has just arrived and is not in the system yet.</span>
              </span>
            </label>
            <label className="pp-check">
              <input
                type="radio"
                name="pp-accept-mode"
                checked={mode === "existing"}
                onChange={() => setMode("existing")}
              />
              <span className="pp-check-text">
                <span className="pp-check-title">Link a sample that is already registered</span>
                <span className="pp-check-desc">Reception logged it before looking at this request.</span>
              </span>
            </label>
          </fieldset>

          {mode === "existing" ? (
            <div className="gl-field">
              <label htmlFor="pp-existing-sample">
                Sample <span className="pp-required" aria-hidden="true">*</span>
              </label>
              <select
                id="pp-existing-sample"
                value={existingSampleId}
                onChange={(e) => setExistingSampleId(e.target.value)}
                required
                disabled={samples === null}
              >
                <option value="">{samples === null ? "Loading samples…" : "Choose a sample"}</option>
                {(samples ?? []).map((sample) => (
                  <option key={sample.id} value={sample.id}>
                    {sample.sampleNumber} — {sample.description}
                  </option>
                ))}
              </select>
              {samples !== null && samples.length === 0 && (
                <span className="pp-hint">No samples to choose from. Register a new sample instead.</span>
              )}
            </div>
          ) : (
            <>
              <div className="gl-field">
                <label htmlFor="pp-sample-description">
                  Sample description, as received <span className="pp-required" aria-hidden="true">*</span>
                </label>
                <textarea
                  id="pp-sample-description"
                  value={sampleDescription}
                  onChange={(e) => setSampleDescription(e.target.value)}
                  maxLength={500}
                  required
                  aria-describedby="pp-sample-description-hint"
                />
                <span className="pp-hint" id="pp-sample-description-hint">
                  Starts as the partner&rsquo;s description. Change it to what is actually in front of you.
                </span>
              </div>

              {customers !== null && customers.length > 0 && (
                <div className="gl-field">
                  <label htmlFor="pp-customer">Customer (optional)</label>
                  <select id="pp-customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                    <option value="">No customer on record</option>
                    {customers.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customerLabel(customer)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {canRecordCustody && (
                <label className="pp-check">
                  <input type="checkbox" checked={recordReceived} onChange={(e) => setRecordReceived(e.target.checked)} />
                  <span className="pp-check-text">
                    <span className="pp-check-title">Record that the item was received now</span>
                    <span className="pp-check-desc">
                      Adds a &ldquo;Received&rdquo; entry under your name to the sample&rsquo;s chain of custody.
                    </span>
                  </span>
                </label>
              )}

              {canRegisterItem && (
                <label className="pp-check">
                  <input type="checkbox" checked={registerItem} onChange={(e) => setRegisterItem(e.target.checked)} />
                  <span className="pp-check-text">
                    <span className="pp-check-title">
                      Also register the {isGemstone ? "gemstone" : "jewellery item"} now
                    </span>
                    <span className="pp-check-desc">
                      Needed before a certificate can be drafted. You can also do it later from{" "}
                      {isGemstone ? "Gemstones" : "Jewellery"}.
                    </span>
                  </span>
                </label>
              )}

              {registerItem && canRegisterItem && isGemstone && (
                <>
                  {hasDeclared && (
                    <div className="pp-banner pp-banner-warning" style={{ margin: "0.6rem 0 1rem" }}>
                      <AlertTriangle aria-hidden="true" />
                      <div className="pp-banner-body">
                        <p>
                          These details were <strong>declared by the partner and are not verified</strong>. Check each
                          one against the stone and correct it before saving &mdash; what you save becomes the
                          laboratory&rsquo;s intake record.
                        </p>
                      </div>
                    </div>
                  )}
                  <div className="gl-field">
                    <label htmlFor="pp-species">
                      Species <span className="pp-required" aria-hidden="true">*</span>
                    </label>
                    <input id="pp-species" value={species} onChange={(e) => setSpecies(e.target.value)} maxLength={200} />
                  </div>
                  <div className="gl-field-row">
                    <div className="gl-field">
                      <label htmlFor="pp-variety">Variety</label>
                      <input id="pp-variety" value={variety} onChange={(e) => setVariety(e.target.value)} maxLength={200} />
                    </div>
                    <div className="gl-field">
                      <label htmlFor="pp-weight">Weight (carats)</label>
                      <input
                        id="pp-weight"
                        value={weightCarats}
                        onChange={(e) => setWeightCarats(e.target.value)}
                        inputMode="decimal"
                        placeholder="e.g. 1.09"
                      />
                    </div>
                  </div>
                  <div className="gl-field-row">
                    <div className="gl-field">
                      <label htmlFor="pp-color">Colour</label>
                      <input id="pp-color" value={color} onChange={(e) => setColor(e.target.value)} maxLength={200} />
                    </div>
                    <div className="gl-field">
                      <label htmlFor="pp-shape">Shape</label>
                      <input id="pp-shape" value={shape} onChange={(e) => setShape(e.target.value)} maxLength={200} />
                    </div>
                  </div>
                </>
              )}

              {registerItem && canRegisterItem && !isGemstone && (
                <>
                  <div className="gl-field">
                    <label htmlFor="pp-jewellery-description">
                      Item description <span className="pp-required" aria-hidden="true">*</span>
                    </label>
                    <textarea
                      id="pp-jewellery-description"
                      value={jewelleryDescription}
                      onChange={(e) => setJewelleryDescription(e.target.value)}
                      maxLength={500}
                    />
                  </div>
                  <div className="gl-field-row">
                    <div className="gl-field">
                      <label htmlFor="pp-item-type">Type</label>
                      <select id="pp-item-type" value={itemType} onChange={(e) => setItemType(e.target.value)}>
                        {JEWELLERY_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {type.charAt(0) + type.slice(1).toLowerCase()}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="gl-field">
                      <label htmlFor="pp-metal">Metal</label>
                      <input id="pp-metal" value={metalType} onChange={(e) => setMetalType(e.target.value)} maxLength={200} />
                    </div>
                  </div>
                  <div className="gl-field">
                    <label htmlFor="pp-gross-weight">Gross weight (grams)</label>
                    <input
                      id="pp-gross-weight"
                      value={grossWeightGrams}
                      onChange={(e) => setGrossWeightGrams(e.target.value)}
                      inputMode="decimal"
                    />
                  </div>
                </>
              )}
            </>
          )}

          {error && (
            <div className="pp-banner pp-banner-error" role="alert">
              <AlertTriangle aria-hidden="true" />
              <div className="pp-banner-body">
                <p>{error}</p>
              </div>
            </div>
          )}
        </div>

        <div className="pp-dialog-foot">
          <button type="button" className="gl-button-secondary pp-touch" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button type="submit" className="gl-button pp-touch" disabled={submitting}>
            <PackageCheck aria-hidden="true" />
            {submitting ? "Accepting…" : mode === "existing" ? "Accept & link sample" : "Accept & register sample"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function RejectDialog({
  submission,
  onClose,
  onRejected,
}: {
  submission: PartnerSubmission;
  onClose: () => void;
  onRejected: (updated: PartnerSubmission) => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const modal = useModal(onClose, submitting);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!reason.trim()) {
      setError("Give a reason. The partner needs to know why the request was declined.");
      return;
    }
    setSubmitting(true);
    try {
      onRejected(await rejectPartnerSubmission(submission.id, reason.trim()));
    } catch (err) {
      setError(errorMessage(err, "Could not reject the request. Try again."));
      setSubmitting(false);
    }
  }

  return (
    <dialog {...modal} className="pp-dialog pp-page" aria-labelledby="pp-reject-title">
      <form className="pp-dialog-form" onSubmit={handleSubmit} noValidate>
        <div className="pp-dialog-head">
          <h2 className="pp-dialog-title" id="pp-reject-title">
            Reject this request?
          </h2>
          <p className="pp-dialog-sub">
            <span className="pp-mono">{submission.externalReference}</span> from {submission.partner.name}
            {" — "}
            {submission.description}
          </p>
        </div>
        <div className="pp-dialog-body">
          <p style={{ margin: "0 0 1rem", lineHeight: 1.55 }}>
            This closes the request and cannot be undone. The partner can send a new one with the same reference
            afterwards.
            {submission.sample &&
              ` Sample ${submission.sample.sampleNumber} stays in your records so the item can be returned.`}
          </p>
          <div className="gl-field">
            <label htmlFor="pp-reject-reason">
              Reason <span className="pp-required" aria-hidden="true">*</span>
            </label>
            <textarea
              id="pp-reject-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              required
              autoFocus
              aria-describedby="pp-reject-hint"
              aria-invalid={error ? true : undefined}
            />
            <span className="pp-hint" id="pp-reject-hint">
              Shown to the partner word for word. {500 - reason.length} characters left.
            </span>
            {error && (
              <span className="pp-field-error" role="alert">
                {error}
              </span>
            )}
          </div>
        </div>
        <div className="pp-dialog-foot">
          <button type="button" className="gl-button-secondary pp-touch" onClick={onClose} disabled={submitting}>
            Keep the request
          </button>
          <button type="submit" className="gl-button-secondary pp-touch pp-danger" disabled={submitting}>
            <Ban aria-hidden="true" />
            {submitting ? "Rejecting…" : "Reject request"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
