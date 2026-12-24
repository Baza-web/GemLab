import { Injectable, Logger } from "@nestjs/common";
import { LaboratoryStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";

const FRESH_MS = 5 * 60 * 1000;
const RETRY_MS = 30 * 1000;
const TIMEOUT_MS = 3000;

type Answer = { allowed: boolean; askAgainAt: number };

export const SWITCHED_OFF_MESSAGE =
  "This laboratory can't use the system at the moment. Nothing has been deleted, and issued certificates can still be checked. Please contact your provider.";

/**
 * May this laboratory's staff use the system? Two switches, either can say no:
 * the laboratory's own status here, and the platform owner's list of clients
 * in the ERP (docs/platform-access.md). It covers staff sign-in and staff
 * requests only: the public certificate check never asks.
 */
@Injectable()
export class PlatformAccessService {
  private readonly logger = new Logger(PlatformAccessService.name);
  private readonly answers = new Map<string, Answer>();
  private readonly asking = new Map<string, Promise<boolean>>();

  constructor(private readonly prisma: PrismaService) {}

  async mayUse(laboratoryId: string): Promise<boolean> {
    const laboratory = await this.prisma.laboratory.findUnique({
      where: { id: laboratoryId },
      select: { slug: true, name: true, status: true },
    });
    if (!laboratory || laboratory.status === LaboratoryStatus.SUSPENDED) return false;
    return this.onList(laboratory.slug, laboratory.name);
  }

  private get address(): string {
    return process.env.PLATFORM_ACCESS_URL?.trim().replace(/\/+$/, "") ?? "";
  }

  private get key(): string {
    return process.env.PLATFORM_ACCESS_KEY?.trim() ?? "";
  }

  private async onList(slug: string, name: string): Promise<boolean> {
    if (!this.address || !this.key) return true; // not connected: only the status above counts
    const known = this.answers.get(slug);
    if (known && known.askAgainAt > Date.now()) return known.allowed;

    let question = this.asking.get(slug);
    if (!question) {
      question = this.ask(slug, name).finally(() => this.asking.delete(slug));
      this.asking.set(slug, question);
    }
    return question;
  }

  /** An ERP that doesn't answer changes nothing: the last answer stands, and a laboratory never asked about is let in. */
  private async ask(slug: string, name: string): Promise<boolean> {
    try {
      const response = await fetch(`${this.address}/api/platform/access`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.key}` },
        body: JSON.stringify({ account: slug, name }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: "error", // never carry the key to another address
      });
      if (!response.ok) throw new Error(`answered ${response.status}`);
      const { allowed } = (await response.json()) as { allowed?: unknown };
      if (typeof allowed !== "boolean") throw new Error("gave no answer");
      this.answers.set(slug, { allowed, askAgainAt: Date.now() + FRESH_MS });
      return allowed;
    } catch (error) {
      const allowed = this.answers.get(slug)?.allowed ?? true;
      this.answers.set(slug, { allowed, askAgainAt: Date.now() + RETRY_MS });
      this.logger.warn(`The list of clients didn't answer (${error instanceof Error ? error.message : "unknown"}); keeping the last answer.`);
      return allowed;
    }
  }
}
