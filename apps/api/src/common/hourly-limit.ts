import { HttpException, HttpStatus } from "@nestjs/common";

const WINDOW_MS = 60 * 60 * 1000;

/** One person often holds a whole IPv6 /64, so that counts as one address. */
function network(address: string): string {
  if (!address.includes(":") || address.toLowerCase().startsWith("::ffff:")) return address;
  const [head, tail = ""] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = address.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return groups.slice(0, 4).map((group) => parseInt(group || "0", 16).toString(16)).join(":");
}

/** At most `max` calls an hour from one address. In-process, like
 * PartnerRateLimiter: correct while one API container runs. */
export class HourlyLimit {
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly message: string,
  ) {}

  /** Throws 429 when the address has used up its calls. */
  take(from: string, now = Date.now()): void {
    const address = network(from);
    for (const [key, times] of this.recent) {
      const kept = times.filter((at) => at > now - WINDOW_MS);
      if (kept.length) this.recent.set(key, kept);
      else this.recent.delete(key);
    }
    const times = this.recent.get(address) ?? [];
    if (times.length >= this.max) throw new HttpException(this.message, HttpStatus.TOO_MANY_REQUESTS);
    this.recent.set(address, [...times, now]);
  }
}
