import { fetchPhotoUrl, verifyByCertificateNumber } from "../../../lib/verify-api";
import { VerificationView } from "../VerificationView";

// Never statically cache a verification result — every visit re-checks
// the live record (docs/qr-verification.md).
export const dynamic = "force-dynamic";

export default async function VerifyByCertificateNumberPage({
  params,
}: {
  params: { certificateNumber: string };
}) {
  const result = await verifyByCertificateNumber(params.certificateNumber);

  const photos =
    result.certificateNumber && result.photos
      ? await Promise.all(
          result.photos.map(async (photo) => ({
            ...photo,
            url: await fetchPhotoUrl(result.certificateNumber!, photo.id),
          })),
        )
      : [];

  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: "2.5rem 1.5rem" }}>
      <VerificationView result={result} photos={photos} />
    </main>
  );
}
