"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Eye, FileUp, Palette, Trash2 } from "lucide-react";
import { ApiError } from "../../../lib/api";
import {
  addLabStyleFiles,
  fetchLabStyles,
  requestLabStyle,
  type LabStyle,
  type LabStylesResponse,
} from "../../../lib/certificateStyleApi";
import { CERTIFICATE_TYPE_LABELS, type CertificateType } from "../../../lib/types";
import "../clientEmails.css";
import "./certificateStyles.css";

const MAX_FILES = 6;
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_TOTAL_BYTES = 28 * 1024 * 1024;
const ACCEPT = "image/jpeg,image/png,application/pdf";

type Notice = { tone: "ok" | "bad"; text: string } | null;

function messageOf(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

/** Quick answers before a slow upload; the server checks the real contents. */
function problemWithFiles(files: File[]): string | null {
  if (files.length === 0) return "Choose at least one photo, scan or PDF of your certificate.";
  if (files.length > MAX_FILES) return `Choose at most ${MAX_FILES} files.`;
  const wrong = files.find((file) => !ACCEPT.split(",").includes(file.type));
  if (wrong) return `"${wrong.name}" is not a JPG, PNG or PDF file.`;
  const big = files.find((file) => file.size > MAX_FILE_BYTES);
  if (big) return `"${big.name}" is larger than 15 MB.`;
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_BYTES) {
    return "These files are too large together. Send some now and add the rest afterwards.";
  }
  return null;
}

/** What a design's state means to the laboratory, in one sentence. */
export function describeStyle(style: LabStyle): { label: string; tone: "" | "ready" | "used"; words: string } {
  const newest = style.versions[0];
  const inUse = style.versions.some((version) => version.status === "APPROVED");
  if (newest?.status === "WAITING_FOR_LAB") {
    return {
      label: "Ready for you to check",
      tone: "ready",
      words: inUse
        ? "The changed design is ready. Your present one stays in use until you approve this."
        : "Your certificate design is ready. Look at it and approve it, or tell us what to change.",
    };
  }
  if (newest?.status === "REQUESTED" || newest?.status === "DRAFT") {
    return {
      label: inUse ? "In use, change on the way" : "We are preparing it",
      tone: inUse ? "used" : "",
      words: inUse
        ? "We are working on your change. Your present design stays in use until you approve the new one."
        : "We have your files and are preparing the design. It will appear here for you to check.",
    };
  }
  if (inUse) {
    return { label: "In use", tone: "used", words: "New certificates are issued and printed in this design." };
  }
  return { label: "Stopped", tone: "", words: "Not used for new certificates. Earlier ones still print in it." };
}

export function CertificateStylesCard() {
  const [info, setInfo] = useState<LabStylesResponse | null>(null);
  const [problem, setProblem] = useState<"forbidden" | string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [addingTo, setAddingTo] = useState<string | null>(null);

  useEffect(() => {
    fetchLabStyles()
      .then(setInfo)
      .catch((err) =>
        setProblem(
          err instanceof ApiError && err.status === 403 ? "forbidden" : messageOf(err, "Could not load your designs."),
        ),
      );
  }, []);

  async function addFiles(style: LabStyle, files: File[]) {
    const wrong = problemWithFiles(files);
    if (wrong) {
      setNotice({ tone: "bad", text: wrong });
      return;
    }
    setAddingTo(style.id);
    setNotice(null);
    try {
      setInfo(await addLabStyleFiles(style.id, files));
      setNotice({ tone: "ok", text: `Added to "${style.name}".` });
    } catch (err) {
      setNotice({ tone: "bad", text: messageOf(err, "Could not send the files. Try again.") });
    } finally {
      setAddingTo(null);
    }
  }

  const showForm = info !== null && (formOpen || info.styles.length === 0);
  const full = info !== null && info.inUse >= info.limit;

  return (
    <section className="gl-card ce" style={{ marginTop: "1.25rem" }} aria-labelledby="cs-title" id="certificate-design">
      <h2 className="gl-card-title" id="cs-title">
        <Palette aria-hidden />
        Your own certificate design
      </h2>
      <p className="ce-intro">
        Send us the certificate you print today. We set it up here, you approve it, and from then on you only enter the
        stone&apos;s details: preview and print show your own certificate, in its real size.
      </p>

      {problem === "forbidden" ? (
        <div className="gl-empty">
          <Palette />
          <p className="gl-empty-title">You don&apos;t have permission to manage this</p>
          <p className="gl-empty-sub">Ask a laboratory Owner or Admin.</p>
        </div>
      ) : problem ? (
        <p className="gl-error" role="alert">
          {problem}
        </p>
      ) : !info ? (
        <div className="gl-skeleton" style={{ height: 220 }} />
      ) : (
        <>
          {notice && (
            <div className={`ce-notice ce-notice-${notice.tone}`} role={notice.tone === "bad" ? "alert" : "status"}>
              {notice.tone === "ok" ? <CheckCircle2 aria-hidden /> : <AlertTriangle aria-hidden />}
              <span>{notice.text}</span>
            </div>
          )}

          {info.styles.length > 0 && (
            <ul className="cs-list">
              {info.styles.map((style) => {
                const state = describeStyle(style);
                const samples = style.files.filter((file) => !file.uploadedByPlatform);
                const canLook = style.versions.some((v) => v.status === "WAITING_FOR_LAB" || v.status === "APPROVED");
                const stopped = style.versions.every((version) => version.status === "RETIRED");
                const change = style.versions[0]?.status === "WAITING_FOR_LAB" ? null : style.versions[0]?.changeNote;
                return (
                  <li className="cs-style" key={style.id}>
                    <div className="cs-style-head">
                      <strong>{style.name}</strong>
                      <span className={`cs-status${state.tone ? ` cs-status-${state.tone}` : ""}`}>{state.label}</span>
                    </div>
                    <p className="cs-meta">
                      {CERTIFICATE_TYPE_LABELS[style.certificateType]} · sent{" "}
                      {new Date(style.createdAt).toLocaleDateString()}
                    </p>
                    <p className="cs-words">{state.words}</p>
                    {change && !stopped && style.versions[0]?.status !== "APPROVED" && (
                      <p className="cs-meta">You asked: &ldquo;{change}&rdquo;</p>
                    )}
                    {!stopped && samples.length > 0 && (
                      <div className="cs-files">
                        {samples.map((file) => (
                          // eslint-disable-next-line @next/next/no-img-element -- private signed address
                          <img key={file.id} src={file.url} alt={`Your file ${file.filename}`} />
                        ))}
                      </div>
                    )}
                    <div className="ce-actions">
                      {canLook && (
                        <Link
                          href={`/dashboard/settings/certificate-style/${style.id}`}
                          className={state.tone === "ready" ? "gl-button" : "gl-button-secondary"}
                        >
                          <Eye aria-hidden />
                          {state.tone === "ready" ? "Check the design" : "See the design"}
                        </Link>
                      )}
                      {!stopped && (
                        <FileButton
                          label={addingTo === style.id ? "Sending…" : "Add files"}
                          disabled={addingTo !== null}
                          onFiles={(files) => addFiles(style, files)}
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {showForm ? (
            full ? null : (
              <RequestForm
                info={info}
                onDone={(next) => {
                  setInfo(next);
                  setFormOpen(false);
                  setNotice({
                    tone: "ok",
                    text: "Thank you, we have your files. The finished design will appear here for you to check.",
                  });
                }}
                onCancel={info.styles.length > 0 ? () => setFormOpen(false) : undefined}
              />
            )
          ) : (
            !full && (
              <button type="button" className="gl-button-secondary" onClick={() => setFormOpen(true)}>
                <FileUp aria-hidden />
                Send another design
              </button>
            )
          )}
          {full && (
            <p className="ce-hint">
              Your plan has room for {info.limit} design{info.limit === 1 ? "" : "s"}. Stop one you no longer use to send
              another, or ask us for a larger plan.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function FileButton({
  label,
  disabled = false,
  onFiles,
}: {
  label: string;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        aria-label={label}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
      <button type="button" className="gl-button-secondary" disabled={disabled} onClick={() => input.current?.click()}>
        <FileUp aria-hidden />
        {label}
      </button>
    </>
  );
}

function RequestForm({
  info,
  onDone,
  onCancel,
}: {
  info: LabStylesResponse;
  onDone: (next: LabStylesResponse) => void;
  onCancel?: () => void;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<CertificateType>("GEMSTONE_IDENTIFICATION");
  const [notes, setNotes] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [own, setOwn] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; files?: string; own?: string; general?: string }>({});
  const [sending, setSending] = useState(false);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const found = {
      files: problemWithFiles(files) ?? undefined,
      name: name.trim().length < 2 ? "Give the design a name, for example Gemstone Report." : undefined,
      own: own ? undefined : "Tick this box to confirm the design is yours.",
    };
    setErrors(found);
    const first = found.files ? "cs-choose" : found.name ? "cs-name" : found.own ? "cs-own" : null;
    if (first) {
      document.getElementById(first)?.focus();
      return;
    }
    setSending(true);
    try {
      onDone(await requestLabStyle({ name: name.trim(), certificateType: type, notes: notes.trim(), files }));
    } catch (err) {
      setErrors({ general: messageOf(err, "Could not send your files. Try again.") });
      setSending(false);
    }
  }

  return (
    <form className="cs-form" onSubmit={send} noValidate>
      <div className="gl-field" id="cs-choose" tabIndex={-1}>
        <span style={{ fontWeight: 600, fontSize: "0.9rem" }}>1. Your certificate</span>
        <span className="ce-hint" style={{ marginBottom: "0.5rem" }}>
          A PDF from your printer or designer is best. A straight scan or photo works too. Add the empty design without a
          stone&apos;s details, and your logo, if you have them. JPG, PNG or PDF, up to 15 MB each.
        </span>
        <div>
          <FileButton
            label={files.length > 0 ? "Choose more files" : "Choose files"}
            disabled={sending}
            onFiles={(added) => {
              setFiles((prev) => [...prev, ...added].slice(0, MAX_FILES + 1));
              setErrors((prev) => ({ ...prev, files: undefined }));
            }}
          />
        </div>
        {files.length > 0 && (
          <ul className="cs-chosen">
            {files.map((file, index) => (
              <li key={`${file.name}-${index}`}>
                {file.name}
                <button
                  type="button"
                  className="cs-icon-button"
                  aria-label={`Remove ${file.name}`}
                  onClick={() => {
                    setFiles((prev) => prev.filter((_, i) => i !== index));
                    setErrors((prev) => ({ ...prev, files: undefined }));
                  }}
                >
                  <Trash2 aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        {errors.files && (
          <p className="gl-error" role="alert" style={{ margin: 0 }}>
            {errors.files}
          </p>
        )}
      </div>

      <div className="gl-field">
        <label htmlFor="cs-name">2. Name of the design</label>
        <input
          id="cs-name"
          value={name}
          maxLength={60}
          placeholder="Gemstone Report"
          onChange={(e) => {
            setName(e.target.value);
            setErrors((prev) => ({ ...prev, name: undefined }));
          }}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? "cs-name-error" : undefined}
        />
        {errors.name && (
          <p id="cs-name-error" className="gl-error" role="alert" style={{ margin: 0 }}>
            {errors.name}
          </p>
        )}
      </div>

      <div className="gl-field">
        <label htmlFor="cs-type">3. Used for</label>
        <select id="cs-type" value={type} onChange={(e) => setType(e.target.value as CertificateType)}>
          {(Object.keys(CERTIFICATE_TYPE_LABELS) as CertificateType[]).map((key) => (
            <option key={key} value={key}>
              {CERTIFICATE_TYPE_LABELS[key]}
            </option>
          ))}
        </select>
      </div>

      <div className="gl-field">
        <label htmlFor="cs-notes">4. Anything we should know (optional)</label>
        <textarea
          id="cs-notes"
          value={notes}
          maxLength={2000}
          placeholder="Paper size, card or folded, which details change from stone to stone"
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>

      <label className="ce-choice" style={{ marginBottom: "0.5rem" }}>
        <input
          id="cs-own"
          type="checkbox"
          checked={own}
          onChange={(e) => {
            setOwn(e.target.checked);
            setErrors((prev) => ({ ...prev, own: undefined }));
          }}
          aria-invalid={errors.own ? true : undefined}
        />
        <span>
          <strong>{info.ownershipStatement}</strong>
          <span className="ce-hint">We keep a record of this. We do not copy another laboratory&apos;s certificate.</span>
        </span>
      </label>
      {errors.own && (
        <p className="gl-error" role="alert" style={{ margin: "0 0 0.5rem" }}>
          {errors.own}
        </p>
      )}
      {errors.general && (
        <p className="gl-error" role="alert">
          {errors.general}
        </p>
      )}

      <div className="ce-actions" style={{ marginTop: "1rem" }}>
        <button type="submit" className="gl-button" disabled={sending}>
          <FileUp aria-hidden />
          {sending ? "Sending your files…" : "Send my design"}
        </button>
        {onCancel && (
          <button type="button" className="gl-button-secondary" disabled={sending} onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
