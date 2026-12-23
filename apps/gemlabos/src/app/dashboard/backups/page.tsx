"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Clock,
  CloudOff,
  CloudUpload,
  ExternalLink,
  FileCheck2,
  FolderOpen,
  HardDriveUpload,
  Loader2,
  Lock,
  PlugZap,
  RefreshCw,
  Unplug,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { ApiError } from "../../../lib/api";
import {
  backUpAllMissing,
  disconnectDrive,
  fetchBackupCertificates,
  fetchDriveBackupStatus,
  retryCertificateBackup,
  startDriveConnect,
  type BackupCertificateRow,
  type CertificateBackup,
  type DriveBackupStatus,
} from "../../../lib/driveBackupApi";
import "./backups.css";

/** Outcome codes the API's OAuth callback redirects back with. Anything
 * else in the URL is ignored — the page never displays text taken from
 * the address bar. */
const CALLBACK_MESSAGES: Record<string, string> = {
  denied: "Google Drive was not connected, because access was not allowed on Google's screen.",
  invalid_state:
    "That connection attempt expired or was already used. Press “Connect Google Drive” to start again.",
  not_allowed: "Your account is not allowed to connect Google Drive. Ask the laboratory owner.",
  exchange_failed: "Google did not complete the connection. Please try again in a moment.",
  no_refresh_token:
    "Google did not give ongoing access. Please try again and press “Allow” on Google's screen.",
  scope_missing:
    "The Google Drive permission was not granted. Please try again and leave the Google Drive box ticked.",
  not_configured: "Google Drive backup is not set up on this server.",
};

type Tone = "success" | "warning" | "danger" | "info" | "neutral";
type Notice = { tone: "success" | "danger" | "warning"; title: string; text?: string };

const POLL_WHILE_WORKING_MS = 4000;

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function describeBackup(backup: CertificateBackup | null): { label: string; tone: Tone; icon: LucideIcon; spin?: boolean } {
  if (!backup) {
    return { label: "Not backed up yet", tone: "neutral", icon: CircleDashed };
  }
  switch (backup.status) {
    case "DONE":
      return backup.warning
        ? { label: "Backed up, with a note", tone: "warning", icon: AlertTriangle }
        : { label: "Backed up", tone: "success", icon: CheckCircle2 };
    case "PENDING":
      return { label: "Waiting", tone: "info", icon: Clock };
    case "IN_PROGRESS":
      return { label: "Backing up now", tone: "info", icon: Loader2, spin: true };
    case "NEEDS_RECONNECT":
      return { label: "Waiting for reconnection", tone: "warning", icon: PlugZap };
    case "FAILED":
    default:
      return backup.nextAttemptAt
        ? { label: "Failed, will retry", tone: "danger", icon: XCircle }
        : { label: "Failed", tone: "danger", icon: XCircle };
  }
}

function StatusPill({ backup }: { backup: CertificateBackup | null }) {
  const { label, tone, icon: Icon, spin } = describeBackup(backup);
  return (
    <span className="bk-status" data-tone={tone}>
      <Icon aria-hidden="true" className={spin ? "bk-spin" : undefined} />
      {label}
    </span>
  );
}

function BackupDetail({ backup }: { backup: CertificateBackup | null }) {
  if (!backup) {
    return <span className="bk-muted">Issued before Google Drive was connected.</span>;
  }
  if (backup.status === "FAILED") {
    return (
      <div className="bk-detail">
        <div className="bk-detail-danger">{backup.lastError ?? "The backup did not finish."}</div>
        {backup.nextAttemptAt ? (
          <div className="bk-muted">
            Attempt {backup.attempts}. Next automatic try: {formatDateTime(backup.nextAttemptAt)}.
          </div>
        ) : null}
      </div>
    );
  }
  if (backup.status === "NEEDS_RECONNECT") {
    return <div className="bk-detail bk-muted">Will continue by itself once Google Drive is reconnected.</div>;
  }
  if (backup.status === "DONE" && backup.warning) {
    return <div className="bk-detail bk-detail-warning">{backup.warning}</div>;
  }
  if (backup.status === "DONE") {
    return (
      <span className="bk-muted">
        {backup.fileCount} file{backup.fileCount === 1 ? "" : "s"} in Google Drive
      </span>
    );
  }
  if (backup.lastError) {
    return <div className="bk-detail bk-muted">{backup.lastError}</div>;
  }
  return <span className="bk-muted">In the queue.</span>;
}

function NoticeBanner({ notice }: { notice: Notice }) {
  const Icon = notice.tone === "success" ? CheckCircle2 : notice.tone === "warning" ? AlertTriangle : XCircle;
  return (
    <div className={`bk-notice bk-notice-${notice.tone}`}>
      <Icon aria-hidden="true" />
      <div>
        <p className="bk-notice-title">{notice.title}</p>
        {notice.text ? <p>{notice.text}</p> : null}
      </div>
    </div>
  );
}

export default function BackupsPage() {
  const [status, setStatus] = useState<DriveBackupStatus | null>(null);
  const [rows, setRows] = useState<BackupCertificateRow[] | null>(null);
  const [listLimit, setListLimit] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ forbidden: boolean; message: string } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [backingUpAll, setBackingUpAll] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  /** Size of the batch the progress bar is counting down, set when
   * something is queued from this page. */
  const [batchTotal, setBatchTotal] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const refresh = useCallback(async () => {
    try {
      const [nextStatus, list] = await Promise.all([fetchDriveBackupStatus(), fetchBackupCertificates()]);
      setStatus(nextStatus);
      setRows(list.certificates);
      setListLimit(list.limit);
      setLoadError(null);
    } catch (err) {
      const forbidden = err instanceof ApiError && err.status === 403;
      setLoadError({
        forbidden,
        message: forbidden
          ? "Your account does not have permission to see certificate backups."
          : err instanceof ApiError
            ? err.message
            : "Could not load the backup status. Check your connection and try again.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  // First load, plus the result of coming back from Google's consent
  // screen (?drive=connected | ?drive=error&reason=<code>).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get("drive");
    if (outcome === "connected") {
      setNotice({
        tone: "success",
        title: "Google Drive is connected.",
        text: "Every certificate you issue from now on is backed up automatically.",
      });
    } else if (outcome === "error") {
      setNotice({
        tone: "danger",
        title: "Google Drive was not connected.",
        text: CALLBACK_MESSAGES[params.get("reason") ?? ""] ?? "Please try again.",
      });
    }
    if (outcome) {
      window.history.replaceState(null, "", window.location.pathname);
    }
    void refresh();
  }, [refresh]);

  const waiting = status ? status.summary.waiting - status.summary.needsReconnect : 0;
  const working = waiting > 0;

  // Keep the page live while backups are running.
  useEffect(() => {
    if (!working) {
      return;
    }
    const timer = setInterval(() => void refresh(), POLL_WHILE_WORKING_MS);
    return () => clearInterval(timer);
  }, [working, refresh]);

  useEffect(() => {
    if (!working && batchTotal !== null && !backingUpAll && retryingId === null) {
      setBatchTotal(null);
    }
  }, [working, batchTotal, backingUpAll, retryingId]);

  function describeActionError(err: unknown, fallback: string): Notice {
    return { tone: "danger", title: fallback, text: err instanceof ApiError ? err.message : undefined };
  }

  async function handleConnect() {
    setConnecting(true);
    setNotice(null);
    try {
      const { authorizationUrl } = await startDriveConnect();
      // Leaves the app for Google's own consent screen; Google sends the
      // browser back here when done.
      window.location.assign(authorizationUrl);
    } catch (err) {
      setNotice(describeActionError(err, "Could not start connecting Google Drive."));
      setConnecting(false);
    }
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    try {
      const result = await disconnectDrive();
      dialogRef.current?.close();
      setNotice({
        tone: "success",
        title: "Google Drive is disconnected.",
        text: result.revokedAtGoogle
          ? "GemLab's access was removed at Google as well. The files already in your Drive are untouched."
          : "The files already in your Drive are untouched. Google could not be reached to remove GemLab's access; you can also remove it yourself in your Google Account under Security, Third-party access.",
      });
      await refresh();
    } catch (err) {
      dialogRef.current?.close();
      setNotice(describeActionError(err, "Could not disconnect Google Drive."));
    } finally {
      setDisconnecting(false);
    }
  }

  async function handleBackUpAll() {
    setBackingUpAll(true);
    setNotice(null);
    try {
      const { queued } = await backUpAllMissing();
      if (queued === 0) {
        setNotice({ tone: "success", title: "Nothing is missing. Every issued certificate is already backed up." });
      } else {
        setBatchTotal(queued + waiting);
      }
      await refresh();
    } catch (err) {
      setNotice(describeActionError(err, "Could not start the backup."));
    } finally {
      setBackingUpAll(false);
    }
  }

  async function handleRetry(row: BackupCertificateRow) {
    setRetryingId(row.id);
    setNotice(null);
    try {
      await retryCertificateBackup(row.id);
      setBatchTotal((current) => (current ?? waiting) + 1);
      await refresh();
    } catch (err) {
      setNotice(describeActionError(err, `Could not retry the backup of ${row.certificateNumber}.`));
    } finally {
      setRetryingId(null);
    }
  }

  if (loading) {
    return (
      <div className="bk-page" aria-busy="true">
        <div className="gl-page-header">
          <div>
            <h1 className="gl-page-title">Backups</h1>
            <p className="gl-page-subtitle">Loading backup status…</p>
          </div>
        </div>
        <div className="gl-skeleton bk-section" style={{ height: 132 }} />
        <div className="gl-stat-grid">
          <div className="gl-skeleton" style={{ height: 118 }} />
          <div className="gl-skeleton" style={{ height: 118 }} />
          <div className="gl-skeleton" style={{ height: 118 }} />
        </div>
        <div className="gl-skeleton" style={{ height: 260 }} />
      </div>
    );
  }

  if (loadError || !status || !rows) {
    const forbidden = loadError?.forbidden ?? false;
    return (
      <div className="bk-page">
        <div className="gl-page-header">
          <div>
            <h1 className="gl-page-title">Backups</h1>
          </div>
        </div>
        <div className="gl-card">
          <div className="gl-empty" role="alert">
            {forbidden ? <Lock aria-hidden="true" /> : <AlertTriangle aria-hidden="true" />}
            <p className="gl-empty-title">{forbidden ? "You do not have access to this page" : "Backups could not be loaded"}</p>
            <p className="gl-empty-sub">{loadError?.message ?? "Please try again."}</p>
            {!forbidden && (
              <button
                type="button"
                className="gl-button-secondary"
                style={{ marginTop: "1rem" }}
                onClick={() => {
                  setLoading(true);
                  void refresh();
                }}
              >
                <RefreshCw aria-hidden="true" />
                Try again
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const { connection, summary, canManage } = status;
  const isActive = connection?.status === "ACTIVE";
  const needsReconnect = connection?.status === "NEEDS_RECONNECT";
  const missing = summary.notBackedUp + summary.failed + summary.needsReconnect;
  const doneInBatch = batchTotal !== null ? Math.max(0, batchTotal - waiting) : 0;

  return (
    <div className="bk-page">
      <div className="gl-page-header">
        <div>
          <h1 className="gl-page-title">Backups</h1>
          <p className="gl-page-subtitle">
            A copy of every issued certificate is saved to your laboratory&apos;s own Google Drive, automatically.
          </p>
        </div>
      </div>

      <div aria-live="polite">{notice ? <NoticeBanner notice={notice} /> : null}</div>

      {/* ---- Connection ---- */}
      <section className="gl-card bk-section" aria-labelledby="bk-connection-heading">
        {!status.configured ? (
          <div className="bk-connection">
            <div className="bk-connection-icon">
              <CloudOff aria-hidden="true" />
            </div>
            <div className="bk-connection-body">
              <h2 className="bk-connection-title" id="bk-connection-heading">
                Google Drive backup is not set up on this server
              </h2>
              <p className="bk-connection-text">
                Certificates can be created and issued as usual; they are just not copied to Google Drive yet. To switch
                backups on, your system administrator needs to add the Google settings to the server (see
                “docs/drive-backup.md”). Nothing else is affected.
              </p>
            </div>
          </div>
        ) : !connection ? (
          <div className="bk-connection">
            <div className="bk-connection-icon">
              <HardDriveUpload aria-hidden="true" />
            </div>
            <div className="bk-connection-body">
              <h2 className="bk-connection-title" id="bk-connection-heading">
                Google Drive is not connected
              </h2>
              <p className="bk-connection-text">
                Connect the Google account that should keep your laboratory&apos;s certificate copies. For each issued
                certificate GemLab saves the certificate record, the printed PDFs, the photos and the QR code, in a
                folder named after the certificate number.
              </p>
              <p className="bk-connection-text">
                GemLab can only see and change the files it creates itself. It cannot read anything else in the Drive.
              </p>
              {canManage ? (
                <div className="bk-connection-actions">
                  <button type="button" className="gl-button" onClick={handleConnect} disabled={connecting}>
                    {connecting ? <Loader2 aria-hidden="true" className="bk-spin" /> : <CloudUpload aria-hidden="true" />}
                    {connecting ? "Opening Google…" : "Connect Google Drive"}
                  </button>
                </div>
              ) : (
                <p className="bk-connection-text">
                  <strong>Only the laboratory owner can connect Google Drive.</strong>
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="bk-connection">
            <div className="bk-connection-icon" data-tone={needsReconnect ? "warning" : "success"}>
              {needsReconnect ? <PlugZap aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
            </div>
            <div className="bk-connection-body">
              <h2 className="bk-connection-title" id="bk-connection-heading">
                {needsReconnect ? "Google Drive needs to be reconnected" : "Connected to Google Drive"}
              </h2>
              <p className="bk-connection-text">
                Google account: <strong>{connection.googleAccountEmail}</strong>
                <br />
                Connected on {formatDate(connection.connectedAt)}
              </p>
              {needsReconnect ? (
                <p className="bk-connection-text">
                  {connection.lastError ?? "Google no longer accepts GemLab's access."} Backups are paused and nothing is
                  lost: they continue by themselves as soon as you reconnect.
                </p>
              ) : null}
              {isActive && status.pdfUnavailableReason ? (
                <p className="bk-connection-text">
                  <strong>PDF copies are switched off on this server</strong> ({status.pdfUnavailableReason}). The
                  certificate record, photos and QR code are still backed up.
                </p>
              ) : null}
              <div className="bk-connection-actions">
                {needsReconnect && canManage ? (
                  <button type="button" className="gl-button" onClick={handleConnect} disabled={connecting}>
                    {connecting ? <Loader2 aria-hidden="true" className="bk-spin" /> : <PlugZap aria-hidden="true" />}
                    {connecting ? "Opening Google…" : "Reconnect Google Drive"}
                  </button>
                ) : null}
                {connection.folderUrl ? (
                  <a className="gl-button-secondary" href={connection.folderUrl} target="_blank" rel="noopener noreferrer">
                    <FolderOpen aria-hidden="true" />
                    Open backup folder
                    <span className="bk-muted" style={{ fontWeight: 400 }}>
                      (opens Google Drive)
                    </span>
                  </a>
                ) : null}
                {canManage ? (
                  <button
                    type="button"
                    className="gl-button-secondary bk-button-danger"
                    onClick={() => dialogRef.current?.showModal()}
                  >
                    <Unplug aria-hidden="true" />
                    Disconnect
                  </button>
                ) : null}
              </div>
              {!connection.folderUrl && isActive ? (
                <p className="bk-connection-text" style={{ marginTop: "0.75rem" }}>
                  The backup folder appears here after the first certificate has been backed up.
                </p>
              ) : null}
              {!canManage ? (
                <p className="bk-connection-text" style={{ marginTop: "0.75rem" }}>
                  Only the laboratory owner can reconnect or disconnect Google Drive.
                </p>
              ) : null}
            </div>
          </div>
        )}
      </section>

      {/* ---- Summary ---- */}
      <section aria-label="Backup summary">
        <div className="gl-stat-grid">
          <div className="gl-stat-card">
            <div className="gl-stat-icon bk-stat-icon" data-tone="success">
              <CheckCircle2 aria-hidden="true" />
            </div>
            <div className="gl-stat-value">{summary.backedUp}</div>
            <div className="gl-stat-label">Backed up</div>
          </div>
          <div className="gl-stat-card">
            <div className="gl-stat-icon bk-stat-icon" data-tone="info">
              <Clock aria-hidden="true" />
            </div>
            <div className="gl-stat-value">{summary.waiting}</div>
            <div className="gl-stat-label">Waiting</div>
          </div>
          <div className="gl-stat-card">
            <div className="gl-stat-icon bk-stat-icon" data-tone="danger">
              <XCircle aria-hidden="true" />
            </div>
            <div className="gl-stat-value">{summary.failed}</div>
            <div className="gl-stat-label">Failed</div>
          </div>
          <div className="gl-stat-card">
            <div className="gl-stat-icon bk-stat-icon" data-tone="neutral">
              <CircleDashed aria-hidden="true" />
            </div>
            <div className="gl-stat-value">{summary.notBackedUp}</div>
            <div className="gl-stat-label">Not backed up yet</div>
          </div>
        </div>
      </section>

      {/* ---- Certificates ---- */}
      <section className="gl-card" aria-labelledby="bk-list-heading">
        <div className="bk-list-header">
          <div>
            <h2 className="gl-card-title" id="bk-list-heading">
              <FileCheck2 aria-hidden="true" />
              Issued certificates
            </h2>
            {canManage && isActive && rows.length > 0 ? (
              <p className="bk-list-hint">
                {missing > 0
                  ? `${missing} certificate${missing === 1 ? " is" : "s are"} not safely in Google Drive yet.`
                  : "Every issued certificate is in Google Drive or on its way."}
              </p>
            ) : null}
          </div>
          {canManage && isActive && rows.length > 0 ? (
            <button
              type="button"
              className="gl-button"
              onClick={handleBackUpAll}
              disabled={backingUpAll || missing === 0}
            >
              {backingUpAll ? <Loader2 aria-hidden="true" className="bk-spin" /> : <CloudUpload aria-hidden="true" />}
              {backingUpAll ? "Starting…" : "Back up all missing"}
            </button>
          ) : null}
        </div>

        <div role="status" aria-live="polite">
          {working ? (
            <div className="bk-progress">
              <p className="bk-progress-label">
                <Loader2 aria-hidden="true" className="bk-spin" />
                {batchTotal !== null
                  ? `Backing up: ${doneInBatch} of ${batchTotal} done.`
                  : `Backing up ${waiting} certificate${waiting === 1 ? "" : "s"}…`}{" "}
                You can leave this page; backups continue in the background.
              </p>
              {batchTotal !== null && batchTotal > 0 ? (
                <div
                  className="bk-progress-track"
                  role="progressbar"
                  aria-label="Backup progress"
                  aria-valuemin={0}
                  aria-valuemax={batchTotal}
                  aria-valuenow={doneInBatch}
                >
                  <div className="bk-progress-bar" style={{ transform: `scaleX(${doneInBatch / batchTotal})` }} />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {rows.length === 0 ? (
          <div className="gl-empty">
            <FileCheck2 aria-hidden="true" />
            <p className="gl-empty-title">No issued certificates yet</p>
            <p className="gl-empty-sub">
              Certificates appear here as soon as they are issued. Drafts are not backed up.
            </p>
            <Link href="/dashboard/certificates" className="gl-button-secondary" style={{ marginTop: "1rem" }}>
              Go to Issue Certificates
            </Link>
          </div>
        ) : (
          <>
            <div className="gl-table-wrap bk-table-wrap">
              <table className="bk-table">
                <thead>
                  <tr>
                    <th scope="col">Certificate number</th>
                    <th scope="col">Issued</th>
                    <th scope="col">Backup status</th>
                    <th scope="col">Last backup</th>
                    <th scope="col">Details</th>
                    <th scope="col">
                      <span className="bk-muted">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const backup = row.backup;
                    const canRetry =
                      canManage &&
                      isActive &&
                      (!backup || backup.status === "FAILED" || (backup.status === "DONE" && Boolean(backup.warning)));
                    const retrying = retryingId === row.id;
                    return (
                      <tr key={row.id}>
                        <td data-label="Certificate" className="bk-number">
                          {backup?.folderUrl ? (
                            <a
                              href={backup.folderUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`${row.certificateNumber}: open its folder in Google Drive`}
                            >
                              {row.certificateNumber}
                              <ExternalLink aria-hidden="true" />
                            </a>
                          ) : (
                            row.certificateNumber
                          )}
                        </td>
                        <td data-label="Issued">{formatDate(row.issuedAt)}</td>
                        <td data-label="Status">
                          <StatusPill backup={backup} />
                        </td>
                        <td data-label="Last backup">{formatDateTime(backup?.lastBackedUpAt ?? null)}</td>
                        <td data-label="Details">
                          <BackupDetail backup={backup} />
                        </td>
                        <td className="bk-row-action">
                          {canRetry ? (
                            <button
                              type="button"
                              className="gl-button-secondary gl-button-sm"
                              onClick={() => handleRetry(row)}
                              disabled={retrying}
                              aria-label={`${backup ? "Retry backup of" : "Back up"} ${row.certificateNumber}`}
                            >
                              {retrying ? (
                                <Loader2 aria-hidden="true" className="bk-spin" />
                              ) : (
                                <RefreshCw aria-hidden="true" />
                              )}
                              {backup ? "Retry" : "Back up now"}
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {listLimit !== null && rows.length >= listLimit ? (
              <p className="bk-list-hint">Showing the {listLimit} most recently issued certificates.</p>
            ) : null}
          </>
        )}
      </section>

      {/* ---- Disconnect confirmation ---- */}
      <dialog ref={dialogRef} className="bk-dialog" aria-labelledby="bk-disconnect-title">
        <h2 id="bk-disconnect-title">Disconnect Google Drive?</h2>
        <p>If you disconnect:</p>
        <ul>
          <li>New certificates are no longer backed up.</li>
          <li>The files already in your Google Drive stay exactly where they are. Nothing is deleted.</li>
          <li>You can connect again at any time.</li>
        </ul>
        <div className="bk-dialog-actions">
          {/* Cancel comes first in the DOM, so it is what the dialog focuses when it opens. */}
          <button
            type="button"
            className="gl-button-secondary"
            onClick={() => dialogRef.current?.close()}
            disabled={disconnecting}
          >
            Keep connected
          </button>
          <button
            type="button"
            className="gl-button-secondary bk-button-danger"
            onClick={handleDisconnect}
            disabled={disconnecting}
          >
            {disconnecting ? <Loader2 aria-hidden="true" className="bk-spin" /> : <Unplug aria-hidden="true" />}
            {disconnecting ? "Disconnecting…" : "Disconnect"}
          </button>
        </div>
      </dialog>
    </div>
  );
}
