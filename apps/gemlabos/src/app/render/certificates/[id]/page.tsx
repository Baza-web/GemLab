import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { CertificatePreviewResponse, Laboratory } from "../../../../lib/types";
import { findPrintLayout, findStyleLayout, type PrintLayoutProps } from "../../printLayouts";
import { RenderReady } from "../../RenderReady";

/**
 * Render-only certificate page: exactly one printed layout's sheets, no
 * dashboard chrome, no controls. It exists for one caller — the API's
 * backup worker, whose headless browser prints it to PDF
 * (docs/drive-backup.md).
 *
 * There is no staff session here and none is needed: the page is usable
 * only with a short-lived render token, sent as the `X-Render-Token`
 * request header and passed straight through to the API's render-data
 * endpoint, which accepts nothing else. Without a valid token for THIS
 * certificate the API refuses and this page answers 404 — the same answer
 * as for a certificate that does not exist. The token is never put in the
 * page, a URL or a log.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Certificate",
  robots: { index: false, follow: false },
};

const RENDER_TOKEN_HEADER = "x-render-token";

/** Server-to-server address of the API. In a container deployment the
 * browser-facing NEXT_PUBLIC_ address may not be reachable from inside
 * the GemlabOS container, hence the separate optional setting. */
function apiBaseUrl(): string {
  return (
    process.env.GEMLABOS_INTERNAL_API_BASE_URL ??
    process.env.NEXT_PUBLIC_GEMLABOS_API_BASE_URL ??
    "http://localhost:4000/api/v1"
  ).replace(/\/+$/, "");
}

/** Everything the staff Preview gets for the same certificate, plus the
 * laboratory. Nothing is filtered out on the way to the layout: whatever
 * the layouts need for an issued certificate is handed on as the API sent
 * it: photos as short-lived signed URLs, the gemmologist's signature as
 * inline image data (see the API's RenderController for why). */
type RenderData = CertificatePreviewResponse & {
  laboratory: Laboratory | null;
  signatureUrl?: string | null;
};

async function loadRenderData(certificateId: string, token: string): Promise<RenderData | null> {
  try {
    const response = await fetch(`${apiBaseUrl()}/render/certificates/${encodeURIComponent(certificateId)}`, {
      headers: { [RENDER_TOKEN_HEADER]: token, Accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as RenderData;
  } catch {
    return null;
  }
}

/** Screen and print both start from a plain white sheet: the app's dark
 * theme must not be painted behind a certificate. `color-scheme` matters
 * as much as the backgrounds — with the app's `color-scheme: dark` the
 * browser paints the page margins (the area outside the document) dark
 * when backgrounds are printed. */
const BASE_CSS = `
  :root { color-scheme: light !important; }
  html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; }
  .cert-doc-screen-wrap { background: #fff !important; padding: 0 !important; display: block !important; }
`;

export default async function RenderCertificatePage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { layout?: string | string[] };
}) {
  const token = headers().get(RENDER_TOKEN_HEADER);
  if (!token) {
    notFound();
  }

  const data = await loadRenderData(params.id, token);
  if (!data) {
    notFound();
  }

  const layoutKey = Array.isArray(searchParams.layout) ? searchParams.layout[0] : searchParams.layout;
  const props: PrintLayoutProps = {
    certificate: data.certificate,
    subject: data.subject,
    laboratory: data.laboratory,
    signatureUrl: typeof data.signatureUrl === "string" && data.signatureUrl ? data.signatureUrl : undefined,
    styles: data.styles,
  };
  const layout = findStyleLayout(props, layoutKey) ?? findPrintLayout(data.certificate.type, layoutKey);
  if (!layout) {
    notFound();
  }

  if (layout.printedFor && !layout.printedFor(props)) {
    return <RenderReady expectQr={false} notPrinted />;
  }

  return (
    <>
      <style>{BASE_CSS}</style>
      <main data-render-layout={layout.key}>
        {layout.render(props)}
      </main>
      <RenderReady expectQr={layout.hasQr} />
    </>
  );
}
