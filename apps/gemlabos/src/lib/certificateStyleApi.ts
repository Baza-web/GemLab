/**
 * Client for a laboratory's own certificate designs
 * (docs/certificate-engine.md, "A laboratory's own certificate style"):
 * the laboratory's side, and the platform owner's side with its own sign-in.
 */
import { ApiError, getToken } from "./api";
import type { CertificateType, LaidOutStyle } from "./types";

const API_BASE_URL = process.env.NEXT_PUBLIC_GEMLABOS_API_BASE_URL ?? "http://localhost:4000/api/v1";
const PLATFORM_TOKEN_KEY = "gemlabos.platformToken";

export type StyleStatus = "REQUESTED" | "DRAFT" | "WAITING_FOR_LAB" | "APPROVED" | "RETIRED";
export type StyleFileKind = "SAMPLE" | "ARTWORK" | "LOGO" | "IMAGE" | "PAGE";
export type ExampleKind = "normal" | "long";

export interface StyleVersion {
  id: string;
  version: number;
  status: StyleStatus;
  revision: number;
  changeNote: string | null;
  sentAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  updatedAt: string;
  page: { widthMm: number; heightMm: number; count: number } | null;
}

export interface StyleFile {
  id: string;
  kind: StyleFileKind;
  uploadedByPlatform: boolean;
  filename: string;
  pageNumber: number | null;
  sourceKind: StyleFileKind | null;
  widthPx: number;
  heightPx: number;
  widthMm: number | null;
  heightMm: number | null;
  createdAt: string;
  url: string;
}

export interface LabStyle {
  id: string;
  name: string;
  certificateType: CertificateType;
  notes: string | null;
  createdAt: string;
  versions: StyleVersion[];
  files: StyleFile[];
}

export interface LabStylesResponse {
  ownershipStatement: string;
  limit: number;
  inUse: number;
  styles: LabStyle[];
}

export interface StyleExample {
  layout: LaidOutStyle;
  pictures: Record<string, string>;
}

export interface UsableStyle {
  styleId: string;
  name: string;
  certificateType: CertificateType;
  widthMm: number | null;
  heightMm: number | null;
  pageCount: number | null;
}

export interface StyleTextProblem {
  code: "TOO_LONG" | "UNPRINTABLE";
  field: string | null;
  label: string;
  message: string;
  styleName: string;
}

// --- The design itself, as the builder edits it (mirrors the API's design.ts) ---

export interface TextLook {
  font: string;
  sizePt: number;
  minSizePt: number;
  bold: boolean;
  italic: boolean;
  color: string;
  align: "left" | "center" | "right";
  valign: "top" | "middle" | "bottom";
  lineHeight: number;
  fit: "SHRINK" | "WRAP";
  uppercase: boolean;
}

export interface DesignBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type DesignElement = DesignBox &
  (
    | ({
        type: "field";
        field: string;
        prefix: string;
        suffix: string;
        emptyText: string;
        dateFormat: string;
        decimals: number | null;
      } & TextLook)
    | ({ type: "text"; text: string } & TextLook)
    | { type: "photo"; index: number; shape: "rect" | "round"; fit: "contain" | "cover" }
    | { type: "image"; fileId: string }
    | { type: "signature" }
    | { type: "qr" }
  );

export interface DesignPage {
  backgroundFileId: string | null;
  elements: DesignElement[];
}

export interface Design {
  widthMm: number;
  heightMm: number;
  pages: DesignPage[];
}

export interface StyleCatalogue {
  fields: Array<{ key: string; label: string; group: string; kind: "text" | "number" | "date"; unit: string }>;
  fonts: Array<{ key: string; label: string; italic: boolean }>;
  dateFormats: string[];
  limits: { minPageMm: number; maxPageMm: number; maxPages: number; minQrMm: number };
}

export interface PlatformStyleRow {
  id: string;
  name: string;
  certificateType: CertificateType;
  notes: string | null;
  createdAt: string;
  laboratory: { id: string; name: string };
  versions: StyleVersion[];
}

export interface PlatformStyle extends Omit<PlatformStyleRow, "laboratory" | "versions"> {
  laboratory: { id: string; name: string; legalName: string | null; logoUrl: string | null };
  ownership: { statement: string; confirmedAt: string; confirmedBy: string | null };
  versions: Array<StyleVersion & { design: Design | null }>;
  files: StyleFile[];
  catalogue: StyleCatalogue;
  aiAvailable: boolean;
}

async function call<T>(path: string, token: string | null, init: { method?: string; json?: unknown; form?: FormData } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: init.method ?? (init.json !== undefined || init.form ? "POST" : "GET"),
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "No connection to the server. Check your internet and try again.");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[]; code?: string };
    const message = Array.isArray(body.message) ? body.message.join(". ") : body.message;
    throw new ApiError(
      response.status,
      response.status === 413 ? "A file is larger than 15 MB. Send a smaller one." : (message ?? "Something went wrong. Try again."),
      body.code,
    );
  }
  return (await response.json()) as T;
}

// --- Laboratory ---

const lab = <T,>(path: string, init?: Parameters<typeof call>[2]) => call<T>(`/certificate-styles${path}`, getToken(), init);

export const fetchLabStyles = () => lab<LabStylesResponse>("");

export function requestLabStyle(input: { name: string; certificateType: CertificateType; notes: string; files: File[] }) {
  const form = new FormData();
  form.append("name", input.name);
  form.append("certificateType", input.certificateType);
  if (input.notes) form.append("notes", input.notes);
  form.append("ownershipConfirmed", "true");
  input.files.forEach((file) => form.append("files", file));
  return lab<LabStylesResponse>("", { form });
}

export function addLabStyleFiles(id: string, files: File[]) {
  const form = new FormData();
  files.forEach((file) => form.append("files", file));
  return lab<LabStylesResponse>(`/${id}/files`, { form });
}

export const fetchLabStyleExample = (id: string, sample: ExampleKind) =>
  lab<StyleExample & { version: StyleVersion; name: string }>(`/${id}/preview?sample=${sample}`);
export const approveLabStyle = (id: string, revision: number) =>
  lab<LabStylesResponse>(`/${id}/approve`, { json: { revision } });
export const requestLabStyleChange = (id: string, revision: number, note: string) =>
  lab<LabStylesResponse>(`/${id}/request-change`, { json: { revision, note } });
export const stopLabStyle = (id: string) => lab<LabStylesResponse>(`/${id}/stop`, { json: {} });
export const fetchUsableStyles = () => lab<UsableStyle[]>("/approved");
export const checkStyleText = (input: {
  type: CertificateType;
  gemstoneId?: string;
  jewelleryItemId?: string;
  data: Record<string, unknown>;
}) => lab<{ problems: StyleTextProblem[] }>("/check", { json: input });

// --- Platform owner ---

/** Kept for this browser tab only: this sign-in can open every laboratory's
 * designs. */
export function getPlatformToken(): string | null {
  try {
    return sessionStorage.getItem(PLATFORM_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function clearPlatformToken(): void {
  try {
    sessionStorage.removeItem(PLATFORM_TOKEN_KEY);
  } catch {
    // Nothing was kept.
  }
}

export async function platformLogin(email: string, password: string): Promise<void> {
  const { accessToken } = await call<{ accessToken: string }>("/platform/auth/login", null, { json: { email, password } });
  sessionStorage.setItem(PLATFORM_TOKEN_KEY, accessToken);
}

const platform = <T,>(path: string, init?: Parameters<typeof call>[2]) =>
  call<T>(`/platform/certificate-styles${path}`, getPlatformToken(), init);

export const fetchPlatformStyles = () => platform<PlatformStyleRow[]>("");
export const fetchPlatformStyle = (id: string) => platform<PlatformStyle>(`/${id}`);

export function uploadPlatformStyleFiles(id: string, kind: "ARTWORK" | "LOGO" | "IMAGE", files: File[]) {
  const form = new FormData();
  form.append("kind", kind);
  files.forEach((file) => form.append("files", file));
  return platform<{ added: string[]; files: StyleFile[] }>(`/${id}/files`, { form });
}

export const saveStyleDesign = (id: string, design: Design, revision: number) =>
  platform<StyleVersion & { design: Design }>(`/${id}/design`, { method: "PUT", json: { design, revision } });
export const previewStyleDesign = (id: string, design: Design, sample: ExampleKind) =>
  platform<StyleExample & { missing: string[] }>(`/${id}/preview`, { json: { design, sample } });
export const suggestStyleDesign = (
  id: string,
  input: { fileId: string; widthMm: number; heightMm: number; includeFixedText: boolean },
) => platform<{ elements: DesignElement[]; skipped: number }>(`/${id}/suggest`, { json: input });
export const sendStyle = (id: string, revision: number) => platform<PlatformStyle>(`/${id}/send`, { json: { revision } });
export const recallStyle = (id: string) => platform<PlatformStyle>(`/${id}/recall`, { json: {} });
export const newStyleVersion = (id: string) => platform<PlatformStyle>(`/${id}/versions`, { json: {} });
export const stopPlatformStyle = (id: string) => platform<PlatformStyle>(`/${id}/stop`, { json: {} });
