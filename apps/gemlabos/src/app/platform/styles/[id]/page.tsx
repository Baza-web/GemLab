"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, FileUp, Plus, Save, Send, Sparkles, Undo2 } from "lucide-react";
import { ApiError } from "../../../../lib/api";
import {
  fetchPlatformStyle,
  getPlatformToken,
  newStyleVersion,
  previewStyleDesign,
  recallStyle,
  saveStyleDesign,
  sendStyle,
  stopPlatformStyle,
  suggestStyleDesign,
  uploadPlatformStyleFiles,
  type Design,
  type DesignElement,
  type ExampleKind,
  type PlatformStyle,
  type StyleExample,
  type StyleFile,
  type TextLook,
} from "../../../../lib/certificateStyleApi";
import { CERTIFICATE_TYPE_LABELS } from "../../../../lib/types";
import "../../../dashboard/clientEmails.css";
import "../../../dashboard/settings/certificateStyles.css";
import { PlatformSignIn } from "../../PlatformSignIn";
import "../../platform.css";
import { DesignCanvas, PX_PER_MM } from "./DesignCanvas";
import { ElementSettings, fileLabel, NumberBox } from "./ElementSettings";

const PAPER_SIZES: Array<[string, number, number]> = [
  ["A4 upright", 210, 297],
  ["A4 sideways", 297, 210],
  ["A5 upright", 148, 210],
  ["A5 sideways", 210, 148],
  ["A6 upright", 105, 148],
  ["US Letter upright", 215.9, 279.4],
  ["US Letter sideways", 279.4, 215.9],
  ["Slim, 99 × 210", 99, 210],
  ["Plastic card", 85.6, 53.98],
];
const MAX_UNDO = 60;

/** PDF programs round paper to whole points, so "A5" arrives as 209.9 mm. */
function paperOf(widthMm: number, heightMm: number): { widthMm: number; heightMm: number } {
  const near = PAPER_SIZES.find(([, w, h]) => Math.abs(w - widthMm) < 0.5 && Math.abs(h - heightMm) < 0.5);
  return near ? { widthMm: near[1], heightMm: near[2] } : { widthMm, heightMm };
}

const newId = () => Math.random().toString(36).slice(2, 12);
const round = (value: number) => Math.round(value * 100) / 100;

const DEFAULT_LOOK: TextLook = {
  font: "arimo",
  sizePt: 10,
  minSizePt: 6,
  bold: false,
  italic: false,
  color: "#000000",
  align: "left",
  valign: "middle",
  lineHeight: 1.2,
  fit: "SHRINK",
  uppercase: false,
};

/** Keeps every element on the page after the paper got smaller. */
function onPage(element: DesignElement, widthMm: number, heightMm: number): DesignElement {
  let w = Math.min(element.w, widthMm);
  let h = Math.min(element.h, heightMm);
  if (element.type === "qr") w = h = Math.min(w, h);
  return { ...element, w, h, x: round(Math.min(element.x, widthMm - w)), y: round(Math.min(element.y, heightMm - h)) };
}

/** A blank sheet to begin with, in the size of the laboratory's PDF if it sent one. */
function emptyDesign(files: StyleFile[] = []): Design {
  const pdf = files.find((file) => file.widthMm && file.heightMm);
  const paper = pdf ? paperOf(pdf.widthMm!, pdf.heightMm!) : { widthMm: 210, heightMm: 297 };
  return { ...paper, pages: [{ backgroundFileId: null, elements: [] }] };
}

type Notice = { tone: "ok" | "bad"; text: string } | null;

export default function StyleBuilderPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [style, setStyle] = useState<PlatformStyle | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [design, setDesign] = useState<Design>(() => emptyDesign());
  const [undo, setUndo] = useState<Design[]>([]);
  const [saved, setSaved] = useState(true);
  const [pageIndex, setPageIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sample, setSample] = useState<ExampleKind>("normal");
  const [example, setExample] = useState<(StyleExample & { missing: string[] }) | null>(null);
  const [exampleError, setExampleError] = useState<string | null>(null);
  const [overlayId, setOverlayId] = useState("");
  const [opacity, setOpacity] = useState(0.4);
  const [zoomChoice, setZoomChoice] = useState("fit");
  const [room, setRoom] = useState(600);
  const [fieldToAdd, setFieldToAdd] = useState("certificate.number");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [signInFor, setSignInFor] = useState<(() => void) | null>(null);
  const [confirm, setConfirm] = useState<"stop" | "ai" | null>(null);
  const canvasColumn = useRef<HTMLDivElement>(null);

  const open = useCallback((next: PlatformStyle) => {
    setStyle(next);
    setDesign(next.versions[0]?.design ?? emptyDesign(next.files));
    setUndo([]);
    setSaved(true);
    setSelectedId(null);
  }, []);

  useEffect(() => {
    if (!getPlatformToken()) {
      router.replace("/platform/login");
      return;
    }
    fetchPlatformStyle(id)
      .then((next) => {
        open(next);
        const first = next.files.find((file) => !file.uploadedByPlatform);
        if (first) setOverlayId(first.id);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) router.replace("/platform/login");
        else setLoadError(err instanceof ApiError ? err.message : "Could not load this design.");
      });
  }, [id, open, router]);

  // The sign-in lasts fifteen minutes. When it ends, ask for it here and
  // carry on, so nothing placed since the last save is lost.
  const run = useCallback(async (name: string, action: () => Promise<void>, failed = "That did not work. Try again.") => {
    setBusy(name);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setSignInFor(() => () => void run(name, action, failed));
      } else {
        setNotice({ tone: "bad", text: err instanceof ApiError ? err.message : failed });
      }
    } finally {
      setBusy(null);
    }
  }, []);

  const version = style?.versions[0];
  const readOnly = !version || !["REQUESTED", "DRAFT"].includes(version.status);

  // The drawing always comes from the server, which also prints it.
  const [previewTurn, setPreviewTurn] = useState(0);
  const styleId = style?.id;
  useEffect(() => {
    if (!styleId) return;
    let current = true;
    const timer = setTimeout(() => {
      previewStyleDesign(styleId, design, sample)
        .then((next) => {
          if (!current) return;
          setExample(next);
          setExampleError(null);
        })
        .catch((err) => {
          if (!current) return;
          if (err instanceof ApiError && err.status === 401) setSignInFor(() => () => setPreviewTurn((n) => n + 1));
          else setExampleError(err instanceof ApiError ? err.message : "Could not draw the design.");
        });
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [design, sample, styleId, previewTurn]);

  useEffect(() => {
    if (saved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saved]);

  useEffect(() => {
    if (!canvasColumn.current) return;
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    observer.observe(canvasColumn.current);
    return () => observer.disconnect();
  }, [styleId]);

  const remember = useCallback(() => setUndo((prev) => [...prev.slice(-MAX_UNDO), design]), [design]);
  const change = useCallback(
    (next: Design) => {
      remember();
      setDesign(next);
      setSaved(false);
    },
    [remember],
  );
  const replacePage = (part: Partial<Design["pages"][number]>): Design => ({
    ...design,
    pages: design.pages.map((entry, index) => (index === pageIndex ? { ...entry, ...part } : entry)),
  });
  const patchElement = (elementId: string, part: Partial<DesignElement>): Design =>
    replacePage({
      elements: design.pages[pageIndex].elements.map((element) =>
        element.id === elementId ? ({ ...element, ...part } as DesignElement) : element,
      ),
    });

  const problems = useMemo(() => example?.layout.problems ?? [], [example]);
  const problemIds = useMemo(() => new Set(problems.map((problem) => problem.elementId)), [problems]);

  if (loadError || !style || !version) {
    return (
      <main className="pf-page">
        <Link href="/platform/styles" className="gl-button-secondary">
          <ArrowLeft aria-hidden />
          All designs
        </Link>
        {loadError ? (
          <p className="gl-error" role="alert">
            {loadError}
          </p>
        ) : (
          <div className="gl-skeleton" style={{ height: 500, marginTop: "1rem" }} />
        )}
      </main>
    );
  }

  const { catalogue, files } = style;
  const page = design.pages[pageIndex] ?? design.pages[0];
  const selected = page.elements.find((element) => element.id === selectedId) ?? null;
  const fit = Math.max(0.15, (room - 44) / (design.widthMm * PX_PER_MM));
  const zoom = zoomChoice === "fit" ? Math.min(fit, 4) : Number(zoomChoice);
  const overlayFile = files.find((file) => file.id === overlayId);
  const background = files.find((file) => file.id === page.backgroundFileId);
  const labSamples = files.filter((file) => !file.uploadedByPlatform);

  function labelOf(element: DesignElement): string {
    switch (element.type) {
      case "field":
        return catalogue.fields.find((field) => field.key === element.field)?.label ?? element.field;
      case "text":
        return `"${element.text.slice(0, 28)}${element.text.length > 28 ? "…" : ""}"`;
      case "photo":
        return element.index === 0 ? "Stone photo" : `Stone photo ${element.index + 1}`;
      case "image":
        return "Picture or logo";
      case "signature":
        return "Signature";
      case "qr":
        return "QR code";
    }
  }

  function add(element: DesignElement) {
    change(replacePage({ elements: [...page.elements, onPage(element, design.widthMm, design.heightMm)] }));
    setSelectedId(element.id);
  }

  /** A new element lands in the upper middle, a little lower each time. */
  function place(w: number, h: number) {
    const shift = (page.elements.length % 8) * 4;
    return { id: newId(), x: round(Math.max(0, (design.widthMm - w) / 2)), y: round(design.heightMm * 0.2 + shift), w, h };
  }

  function addField() {
    const field = catalogue.fields.find((entry) => entry.key === fieldToAdd);
    if (!field) return;
    const long = /comments|summary|description/i.test(field.key);
    add({
      ...place(Math.min(60, design.widthMm * 0.6), long ? 15 : 6),
      type: "field",
      ...DEFAULT_LOOK,
      // The look last worked with is most likely the look of the next one.
      ...(selected && (selected.type === "field" || selected.type === "text")
        ? {
            font: selected.font,
            sizePt: selected.sizePt,
            minSizePt: selected.minSizePt,
            bold: selected.bold,
            color: selected.color,
            align: selected.align,
          }
        : {}),
      fit: long ? "WRAP" : "SHRINK",
      valign: long ? "top" : "middle",
      field: field.key,
      prefix: "",
      suffix: field.unit,
      emptyText: "",
      dateFormat: catalogue.dateFormats[0],
      decimals: null,
    });
  }

  const save = () =>
    run("save", async () => {
      const next = await saveStyleDesign(style.id, design, version.revision);
      setStyle({ ...style, versions: [next, ...style.versions.slice(1)] });
      setSaved(true);
      setNotice({ tone: "ok", text: "Saved." });
    });

  const send = () =>
    run("send", async () => {
      let revision = version.revision;
      if (!saved || version.status === "REQUESTED") {
        const next = await saveStyleDesign(style.id, design, revision);
        revision = next.revision;
        setStyle({ ...style, versions: [next, ...style.versions.slice(1)] });
        setSaved(true);
      }
      open(await sendStyle(style.id, revision));
      setNotice({ tone: "ok", text: `Sent. ${style.laboratory.name} can now look at it under Settings and approve it.` });
    });

  const upload = (kind: "ARTWORK" | "LOGO", chosen: File[]) =>
    run(
      "upload",
      async () => {
        const { added, files: all } = await uploadPlatformStyleFiles(style.id, kind, chosen);
        setStyle({ ...style, files: all });
        const first = all.find((file) => file.id === added[0]);
        if (!first) return;
        if (kind === "ARTWORK") {
          // A PDF knows its paper, and its pages go on this page and the next ones.
          const size = first.widthMm && first.heightMm ? paperOf(first.widthMm, first.heightMm) : design;
          const next = resized(size.widthMm, size.heightMm, first.id);
          added.slice(1).forEach((backgroundFileId, offset) => {
            const index = pageIndex + 1 + offset;
            if (next.pages[index]) next.pages[index] = { ...next.pages[index], backgroundFileId };
            else if (index < catalogue.limits.maxPages) next.pages.push({ backgroundFileId, elements: [] });
          });
          change(next);
        } else {
          const w = Math.min(40, design.widthMm / 2);
          add({ ...place(w, round((w * first.heightPx) / first.widthPx)), type: "image", fileId: first.id });
        }
      },
      "Could not send the file. Try again.",
    );

  function resized(widthMm: number, heightMm: number, backgroundFileId = page.backgroundFileId): Design {
    return {
      widthMm,
      heightMm,
      pages: design.pages.map((entry, index) => ({
        backgroundFileId: index === pageIndex ? backgroundFileId : entry.backgroundFileId,
        elements: entry.elements.map((element) => onPage(element, widthMm, heightMm)),
      })),
    };
  }

  const askAi = () =>
    run("ai", async () => {
      setConfirm(null);
      if (!overlayFile) return;
      const { elements } = await suggestStyleDesign(style.id, {
        fileId: overlayFile.id,
        widthMm: design.widthMm,
        heightMm: design.heightMm,
        includeFixedText: !page.backgroundFileId,
      });
      if (elements.length === 0) {
        setNotice({ tone: "bad", text: "The helper found nothing to place on this picture." });
        return;
      }
      change(replacePage({ elements: [...page.elements, ...elements].slice(0, 80) }));
      setNotice({
        tone: "ok",
        text: `${elements.length} details placed. Check each one against the sample: the helper can be wrong. "Undo" takes them all away again.`,
      });
    });

  const status = {
    REQUESTED: "New request",
    DRAFT: version.changeNote ? "Change asked for" : "Being prepared",
    WAITING_FOR_LAB: "Waiting for the laboratory",
    APPROVED: "In use",
    RETIRED: "Stopped",
  }[version.status];
  const uniqueProblems = [...new Set(problems.map((problem) => problem.message))];

  return (
    <main className="pf-builder ce">
      <header className="pf-head">
        <Link href="/platform/styles" className="gl-button-secondary">
          <ArrowLeft aria-hidden />
          All designs
        </Link>
        <div className="pf-head-text">
          <h1>
            {style.laboratory.name}: {style.name}
          </h1>
          <p className="pf-muted">
            {CERTIFICATE_TYPE_LABELS[style.certificateType]} · version {version.version} · {status}
            {!saved && " · not saved yet"}
          </p>
        </div>
        <div className="pf-actions">
          {!readOnly && (
            <>
              <button
                type="button"
                className="gl-button-secondary"
                disabled={undo.length === 0}
                onClick={() => {
                  setDesign(undo[undo.length - 1]);
                  setUndo(undo.slice(0, -1));
                  setSaved(false);
                }}
              >
                <Undo2 aria-hidden />
                Undo
              </button>
              <button type="button" className="gl-button-secondary" disabled={saved || busy !== null} onClick={save}>
                <Save aria-hidden />
                {busy === "save" ? "Saving…" : "Save"}
              </button>
              <button type="button" className="gl-button" disabled={busy !== null} onClick={send}>
                <Send aria-hidden />
                {busy === "send" ? "Sending…" : "Send to the laboratory"}
              </button>
            </>
          )}
          {version.status === "WAITING_FOR_LAB" && (
            <button
              type="button"
              className="gl-button-secondary"
              disabled={busy !== null}
              onClick={() => run("recall", async () => open(await recallStyle(style.id)))}
            >
              Take it back to change it
            </button>
          )}
          {(version.status === "APPROVED" || version.status === "RETIRED") && (
            <button
              type="button"
              className="gl-button"
              disabled={busy !== null}
              onClick={() => run("version", async () => open(await newStyleVersion(style.id)))}
            >
              Start a new version
            </button>
          )}
          {version.status !== "RETIRED" && (
            <button type="button" className="gl-button-secondary" disabled={busy !== null} onClick={() => setConfirm("stop")}>
              Stop this design
            </button>
          )}
        </div>
      </header>

      {confirm === "stop" && (
        <div className="ce-notice ce-notice-warn" role="alertdialog" aria-label="Stop this design">
          <AlertTriangle aria-hidden />
          <div>
            <p style={{ margin: "0 0 0.6rem" }}>
              {style.laboratory.name} can then no longer issue certificates in this design. Issued ones keep it.
            </p>
            <div className="pf-actions">
              <button
                type="button"
                className="gl-button"
                onClick={() =>
                  run("stop", async () => {
                    setConfirm(null);
                    open(await stopPlatformStyle(style.id));
                  })
                }
              >
                Stop it
              </button>
              <button type="button" className="gl-button-secondary" onClick={() => setConfirm(null)}>
                Keep it
              </button>
            </div>
          </div>
        </div>
      )}
      {version.changeNote && !readOnly && (
        <div className="ce-notice ce-notice-warn">
          <AlertTriangle aria-hidden />
          <span>
            The laboratory asks: <strong>{version.changeNote}</strong>
          </span>
        </div>
      )}
      {notice && (
        <div className={`ce-notice ce-notice-${notice.tone}`} role={notice.tone === "bad" ? "alert" : "status"}>
          <span>{notice.text}</span>
        </div>
      )}

      <div className="pf-columns">
        <div className="pf-side">
          <section className="gl-card">
            <h2>What the laboratory sent</h2>
            <div className="pf-thumbs">
              {labSamples.map((file) => (
                <a key={file.id} href={file.url} target="_blank" rel="noreferrer" title="Open in full size">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={file.url} alt="" />
                  {file.filename}
                </a>
              ))}
            </div>
            <dl className="pf-facts" style={{ marginTop: "0.9rem" }}>
              {style.notes && (
                <>
                  <dt>Notes</dt>
                  <dd>{style.notes}</dd>
                </>
              )}
              <dt>Confirmed by {style.ownership.confirmedBy ?? "a former user"}</dt>
              <dd>
                &ldquo;{style.ownership.statement}&rdquo; {new Date(style.ownership.confirmedAt).toLocaleDateString()}
              </dd>
            </dl>
          </section>

          <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <section className="gl-card">
              <h2>Paper and artwork</h2>
              <div className="gl-field">
                <label htmlFor="pf-paper">Paper size</label>
                <select
                  id="pf-paper"
                  value={PAPER_SIZES.find(([, w, h]) => w === design.widthMm && h === design.heightMm)?.[0] ?? ""}
                  onChange={(e) => {
                    const size = PAPER_SIZES.find(([name]) => name === e.target.value);
                    if (size) change(resized(size[1], size[2]));
                  }}
                >
                  <option value="">Other size</option>
                  {PAPER_SIZES.map(([name]) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </div>
              <div className="pf-numbers">
                <NumberBox
                  label="Width (mm)"
                  value={design.widthMm}
                  min={catalogue.limits.minPageMm}
                  max={catalogue.limits.maxPageMm}
                  onChange={(widthMm) => change(resized(widthMm, design.heightMm))}
                />
                <NumberBox
                  label="Height (mm)"
                  value={design.heightMm}
                  min={catalogue.limits.minPageMm}
                  max={catalogue.limits.maxPageMm}
                  onChange={(heightMm) => change(resized(design.widthMm, heightMm))}
                />
              </div>
              <div className="gl-field">
                <label htmlFor="pf-artwork">Artwork behind page {pageIndex + 1}</label>
                <select
                  id="pf-artwork"
                  value={page.backgroundFileId ?? ""}
                  onChange={(e) => change(replacePage({ backgroundFileId: e.target.value || null }))}
                >
                  <option value="">None, plain white</option>
                  {files.map((file) => (
                    <option key={file.id} value={file.id}>
                      {fileLabel(file)}
                    </option>
                  ))}
                </select>
              </div>
              {background && <ArtworkCheck file={background} design={design} onUseSize={(w, h) => change(resized(w, h))} />}
              <div className="pf-add">
                <UploadButton label="Upload artwork" busy={busy === "upload"} onFiles={(chosen) => upload("ARTWORK", chosen)} />
                <UploadButton label="Add a logo" busy={busy === "upload"} onFiles={(chosen) => upload("LOGO", chosen)} />
              </div>
              <p className="pf-muted" style={{ marginTop: "0.6rem" }}>
                Use artwork without a stone&apos;s details on it, at least 300 dots per inch.
              </p>
            </section>
          </fieldset>
        </div>

        <div ref={canvasColumn} style={{ minWidth: 0 }}>
          <div className="pf-canvas-bar">
            <div className="pf-pages" role="group" aria-label="Page">
              {design.pages.map((_, index) => (
                <button
                  key={index}
                  type="button"
                  aria-pressed={index === pageIndex}
                  aria-label={`Page ${index + 1}`}
                  onClick={() => {
                    setPageIndex(index);
                    setSelectedId(null);
                  }}
                >
                  {index + 1}
                </button>
              ))}
              {!readOnly && design.pages.length < catalogue.limits.maxPages && (
                <button
                  type="button"
                  aria-label="Add a page"
                  onClick={() => {
                    change({ ...design, pages: [...design.pages, { backgroundFileId: null, elements: [] }] });
                    setPageIndex(design.pages.length);
                    setSelectedId(null);
                  }}
                >
                  <Plus size={16} aria-hidden />
                </button>
              )}
              {!readOnly && design.pages.length > 1 && (
                <button
                  type="button"
                  style={{ padding: "0 0.7rem" }}
                  onClick={() => {
                    change({ ...design, pages: design.pages.filter((_, index) => index !== pageIndex) });
                    setPageIndex(Math.max(0, pageIndex - 1));
                    setSelectedId(null);
                  }}
                >
                  Remove page {pageIndex + 1}
                </button>
              )}
            </div>
            <div className="cs-switch" role="group" aria-label="Example to show">
              <button type="button" aria-pressed={sample === "normal"} onClick={() => setSample("normal")}>
                Ordinary stone
              </button>
              <button type="button" aria-pressed={sample === "long"} onClick={() => setSample("long")}>
                Very long text
              </button>
            </div>
            <select aria-label="Zoom" value={zoomChoice} onChange={(e) => setZoomChoice(e.target.value)}>
              <option value="fit">Fit to screen</option>
              <option value="1">True size</option>
              <option value="1.5">150 %</option>
              <option value="2">200 %</option>
              <option value="3">300 %</option>
            </select>
          </div>
          <div className="pf-canvas-bar">
            <select aria-label="Sample laid over the page" value={overlayId} onChange={(e) => setOverlayId(e.target.value)}>
              <option value="">No sample on top</option>
              {files.map((file) => (
                <option key={file.id} value={file.id}>
                  {fileLabel(file)}
                </option>
              ))}
            </select>
            {overlayFile && (
              <label className="pf-slider">
                Sample on top
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={opacity}
                  onChange={(e) => setOpacity(Number(e.target.value))}
                />
                {Math.round(opacity * 100)} %
              </label>
            )}
          </div>

          <DesignCanvas
            design={design}
            pageIndex={design.pages[pageIndex] ? pageIndex : 0}
            example={example}
            selectedId={selectedId}
            zoom={zoom}
            overlay={overlayFile ? { url: overlayFile.url, opacity } : null}
            readOnly={readOnly}
            minQrMm={catalogue.limits.minQrMm}
            problemIds={problemIds}
            labelOf={labelOf}
            onSelect={setSelectedId}
            onMoveStart={remember}
            onMove={(elementId, box) => {
              setDesign(patchElement(elementId, box));
              setSaved(false);
            }}
          />

          <div aria-live="polite" style={{ marginTop: "0.75rem" }}>
            {exampleError && <p className="gl-error">{exampleError}</p>}
            {uniqueProblems.length > 0 && (
              <ul className="pf-muted" style={{ paddingLeft: "1.1rem", color: "var(--gl-danger)" }}>
                {uniqueProblems.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            )}
            {!readOnly && example && example.missing.length > 0 && (
              <p className="pf-muted">Still needed: {example.missing.join(" ")}</p>
            )}
          </div>
        </div>

        <div className="pf-side">
          <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: "grid", gap: "1rem" }}>
            {selected && (
              <section className="gl-card" key={selected.id}>
                <ElementSettings
                  element={selected}
                  title={labelOf(selected)}
                  page={design}
                  catalogue={catalogue}
                  files={files}
                  problem={problems.find((problem) => problem.elementId === selected.id)?.message ?? null}
                  onChange={(part) => change(patchElement(selected.id, part))}
                  onDuplicate={() => add({ ...selected, id: newId(), y: selected.y + selected.h + 1 })}
                  onRemove={() => {
                    change(replacePage({ elements: page.elements.filter((element) => element.id !== selected.id) }));
                    setSelectedId(null);
                  }}
                />
              </section>
            )}
            <section className="gl-card">
              <h2>Place something</h2>
              <div className="gl-field">
                <label htmlFor="pf-field">Detail of the certificate</label>
                <select id="pf-field" value={fieldToAdd} onChange={(e) => setFieldToAdd(e.target.value)}>
                  {[...new Set(catalogue.fields.map((field) => field.group))].map((group) => (
                    <optgroup key={group} label={group}>
                      {catalogue.fields
                        .filter((field) => field.group === group)
                        .map((field) => (
                          <option key={field.key} value={field.key}>
                            {field.label}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              <div className="pf-add">
                <button type="button" className="gl-button-secondary" onClick={addField}>
                  <Plus aria-hidden />
                  Place this detail
                </button>
                <button type="button" className="gl-button-secondary" onClick={() => add({ ...place(24, 24), type: "qr" })}>
                  QR code
                </button>
                <button
                  type="button"
                  className="gl-button-secondary"
                  onClick={() => add({ ...place(40, 30), type: "photo", index: 0, shape: "rect", fit: "contain" })}
                >
                  Stone photo
                </button>
                <button type="button" className="gl-button-secondary" onClick={() => add({ ...place(40, 15), type: "signature" })}>
                  Signature
                </button>
                <button
                  type="button"
                  className="gl-button-secondary"
                  onClick={() => add({ ...place(60, 6), type: "text", ...DEFAULT_LOOK, text: "Your words" })}
                >
                  Fixed words
                </button>
              </div>
            </section>

            <section className="gl-card">
              <h2>On this page ({page.elements.length})</h2>
              {page.elements.length === 0 ? (
                <p className="pf-muted">Nothing placed yet.</p>
              ) : (
                <ul className="pf-items">
                  {page.elements.map((element) => (
                    <li key={element.id}>
                      <button
                        type="button"
                        aria-pressed={element.id === selectedId}
                        onClick={() => setSelectedId(element.id)}
                      >
                        {labelOf(element)}
                        {problemIds.has(element.id) && <span className="pf-warn">does not fit</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="gl-card">
              <h2>AI helper</h2>
              {style.aiAvailable ? (
                <>
                  <p className="pf-muted" style={{ marginBottom: "0.7rem" }}>
                    Reads the sample chosen above the page and places the details it finds. You then check and correct
                    them.
                  </p>
                  {confirm === "ai" ? (
                    <>
                      <p className="pf-muted" style={{ marginBottom: "0.7rem" }}>
                        This sends the picture &ldquo;{overlayFile?.filename}&rdquo; to Anthropic, the company behind the
                        AI. If a real client&apos;s name is on it, use another sample.
                      </p>
                      <div className="pf-actions">
                        <button type="button" className="gl-button" disabled={busy !== null} onClick={askAi}>
                          Send it
                        </button>
                        <button type="button" className="gl-button-secondary" onClick={() => setConfirm(null)}>
                          Cancel
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="gl-button-secondary"
                      disabled={busy !== null || !overlayFile}
                      onClick={() => setConfirm("ai")}
                    >
                      <Sparkles aria-hidden />
                      {busy === "ai" ? "Reading the sample, up to two minutes…" : "Suggest the places"}
                    </button>
                  )}
                  {!overlayFile && <p className="pf-muted">Choose a sample above the page first.</p>}
                </>
              ) : (
                <p className="pf-muted">
                  Not set up on this server. Everything can be placed by hand. To switch it on, see DEPLOY.md,
                  &quot;Laboratories&apos; own certificate designs&quot;.
                </p>
              )}
            </section>
          </fieldset>
        </div>
      </div>

      {signInFor && (
        <div className="pf-dialog" role="dialog" aria-modal="true" aria-label="Sign in again">
          <PlatformSignIn
            onSignedIn={() => {
              const next = signInFor;
              setSignInFor(null);
              next();
            }}
          >
            <h2 style={{ margin: "0 0 0.3rem", fontSize: "1.1rem" }}>Sign in again</h2>
            <p className="pf-muted" style={{ marginBottom: "1rem" }}>
              Your sign-in has ended. Your work is still here.
            </p>
          </PlatformSignIn>
        </div>
      )}
    </main>
  );
}

/** Tells when the artwork is a poor match for the paper. */
function ArtworkCheck({
  file,
  design,
  onUseSize,
}: {
  file: { widthPx: number; heightPx: number; widthMm: number | null; heightMm: number | null };
  design: Design;
  onUseSize: (widthMm: number, heightMm: number) => void;
}) {
  const dpi = Math.round(file.widthPx / (design.widthMm / 25.4));
  const stretched = Math.abs(file.widthPx / file.heightPx / (design.widthMm / design.heightMm) - 1) > 0.01;
  const own = file.widthMm && file.heightMm ? paperOf(file.widthMm, file.heightMm) : null;
  const differs = own && (Math.abs(own.widthMm - design.widthMm) > 0.5 || Math.abs(own.heightMm - design.heightMm) > 0.5);
  return (
    <div style={{ marginBottom: "0.75rem" }}>
      {stretched && (
        <p className="gl-error" style={{ margin: "0 0 0.4rem" }}>
          This artwork has another shape than the paper, so it is stretched. Correct the paper size.
        </p>
      )}
      <p className="pf-muted">
        {dpi} dots per inch on this paper{dpi < 200 ? ": it will look soft in print. Ask for a better file." : "."}
      </p>
      {own && differs && (
        <button type="button" className="gl-button-secondary" onClick={() => onUseSize(own.widthMm, own.heightMm)}>
          Use the PDF&apos;s size, {own.widthMm} × {own.heightMm} mm
        </button>
      )}
    </div>
  );
}

function UploadButton({ label, busy, onFiles }: { label: string; busy: boolean; onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,application/pdf"
        aria-label={label}
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
      <button type="button" className="gl-button-secondary" disabled={busy} onClick={() => input.current?.click()}>
        <FileUp aria-hidden />
        {busy ? "Sending…" : label}
      </button>
    </>
  );
}
