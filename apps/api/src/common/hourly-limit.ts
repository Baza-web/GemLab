import { HttpException, HttpStatus } from "@nestjs/common";

const WINDOW_MS = 60 * 60 * 1000;

/** At most `max` calls an hour from one address. In-process, like
 * PartnerRateLimiter: correct while one API container runs. */
export class HourlyLimit {
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly message: string,
  ) {}

  /** Throws 429 when the address has used up its calls. */
  take(address: string, now = Date.now()): void {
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
