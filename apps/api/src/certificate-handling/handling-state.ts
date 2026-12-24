import { CertificateHandlingEventType } from "@prisma/client";

interface HandlingEventLike {
  type: CertificateHandlingEventType;
  createdAt: Date;
}

/** A problem is "open" when the newest PROBLEM_REPORTED event is more
 * recent than the newest CHECKED event (or there's no CHECKED event at
 * all yet) — i.e. nobody has looked at the certificate again since the
 * problem was reported. `handlingEvents` must be ordered newest-first, so
 * the first match of each type is the latest one. Deliberately independent
 * of the stage: a problem reported after dispatch still shows as open until
 * it's checked, even though that doesn't change the certificate's stage. */
export function getOpenProblem<T extends HandlingEventLike>(handlingEvents: T[]): T | null {
  const latestProblem = handlingEvents.find((e) => e.type === CertificateHandlingEventType.PROBLEM_REPORTED);
  if (!latestProblem) return null;
  const latestCheck = handlingEvents.find((e) => e.type === CertificateHandlingEventType.CHECKED);
  if (latestCheck && latestCheck.createdAt.getTime() > latestProblem.createdAt.getTime()) return null;
  return latestProblem;
}
