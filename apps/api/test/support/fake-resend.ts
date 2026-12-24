import { createServer, Server } from "http";
import { AddressInfo } from "net";

export interface FakeEmail {
  from: string;
  to: string[];
  reply_to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
}

/** A small stand-in for the one Resend call the API makes (`POST /emails`),
 * so the client e-mails can be exercised without sending anything. It keeps
 * the two behaviours the design leans on: the key is checked, and the same
 * Idempotency-Key is delivered once. Test-only. */
export class FakeResend {
  readonly delivered: FakeEmail[] = [];
  requests = 0;
  private readonly seen = new Map<string, string>();
  private failures: Array<{ status: number; name: string }> = [];
  /** Accept the message but drop the connection, like a crash in between. */
  loseNextAnswer = false;
  private server: Server | null = null;

  constructor(private readonly apiKey: string) {}

  failNext(status: number, name: string, times = 1): void {
    for (let i = 0; i < times; i++) this.failures.push({ status, name });
  }

  reset(): void {
    this.delivered.length = 0;
    this.requests = 0;
    this.failures = [];
    this.loseNextAnswer = false;
  }

  async start(port = 0): Promise<string> {
    this.server = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        this.requests++;
        const answer = (status: number, body: unknown) => {
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(body));
        };
        if (req.method !== "POST" || req.url !== "/emails") return answer(404, { name: "not_found" });
        if (req.headers.authorization !== `Bearer ${this.apiKey}`) return answer(401, { name: "missing_api_key" });
        const failure = this.failures.shift();
        if (failure) return answer(failure.status, { name: failure.name, message: "injected" });
        const key = String(req.headers["idempotency-key"] ?? "");
        let id = this.seen.get(key);
        if (!id) {
          id = `fake-${this.seen.size + 1}`;
          this.seen.set(key, id);
          this.delivered.push({ ...JSON.parse(raw), idempotencyKey: key });
        }
        if (this.loseNextAnswer) {
          this.loseNextAnswer = false;
          return req.socket.destroy();
        }
        answer(200, { id });
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(port, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
  }
}
