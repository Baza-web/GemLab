import { ConflictException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";

/** A capital letter, then 1 to 5 more capitals or digits. */
export const NUMBER_PREFIX_PATTERN = /^[A-Z][A-Z0-9]{1,5}$/;

/** Prefixes to try for a laboratory of this name, best first: its initials,
 * then the start of its name, then the same with a number added. */
export function* prefixCandidates(name: string): Generator<string> {
  const words = name
    .normalize("NFKD")
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
  const letters = words.join("").replace(/^[0-9]+/, "");
  const initials = words.map((word) => word[0]).join("").replace(/^[0-9]+/, "");

  const bases = [initials.slice(0, 4), letters.slice(0, 3), letters.slice(0, 4), "LAB"].filter(
    (base) => base.length >= 3,
  );
  yield* new Set(bases);
  for (let n = 2; n < 1000; n++) {
    yield `${bases[0].slice(0, 3)}${n}`;
  }
}

/**
 * Certificate numbers are looked up publicly with no laboratory given
 * (docs/qr-verification.md), so two laboratories must never number under the
 * same prefix. The unique index on `laboratories.certificateNumberPrefix`
 * decides; this also steps around a prefix that already appears on another
 * laboratory's certificates.
 */
async function isUsedByAnother(prisma: PrismaService, prefix: string, laboratoryId?: string): Promise<boolean> {
  const [laboratory, certificate] = await Promise.all([
    prisma.laboratory.findFirst({
      where: { certificateNumberPrefix: prefix, NOT: { id: laboratoryId } },
      select: { id: true },
    }),
    prisma.certificate.findFirst({
      where: { certificateNumber: { startsWith: `${prefix}-` }, NOT: { laboratoryId } },
      select: { id: true },
    }),
  ]);
  return !!laboratory || !!certificate;
}

function isPrefixCollision(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002" &&
    JSON.stringify(error.meta?.target ?? "").includes("certificateNumberPrefix")
  );
}

/** Runs `save` with a prefix no other laboratory uses: `requested` when
 * given (409 if taken), otherwise the first free one for `name`. */
export async function withFreePrefix<T>(
  prisma: PrismaService,
  options: { name: string; requested?: string; laboratoryId?: string },
  save: (prefix: string) => Promise<T>,
): Promise<T> {
  const candidates = options.requested ? [options.requested] : prefixCandidates(options.name);
  for (const prefix of candidates) {
    if (await isUsedByAnother(prisma, prefix, options.laboratoryId)) continue;
    try {
      return await save(prefix);
    } catch (error) {
      if (!isPrefixCollision(error)) throw error;
    }
  }
  throw new ConflictException(
    options.requested
      ? `The number prefix "${options.requested}" is already used by another laboratory`
      : "Could not find a free number prefix. Please choose one.",
  );
}
