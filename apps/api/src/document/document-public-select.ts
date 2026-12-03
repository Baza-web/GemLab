/** Fields safe to return to clients for a Document. Always excludes
 * `storageKey` — clients get a fresh signed URL per document instead
 * (docs/security-plan.md). Shared by DocumentService and any other module
 * (Gemstone, JewelleryItem) that includes a Document relation. */
export const DOCUMENT_PUBLIC_SELECT = {
  id: true,
  laboratoryId: true,
  category: true,
  originalFilename: true,
  contentType: true,
  sizeBytes: true,
  uploadedByUserId: true,
  previousVersionId: true,
  createdAt: true,
} as const;
