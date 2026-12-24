import { PlatformAccessService } from "./platform-access.service";

const lab = { slug: "lab-a", name: "Lab A", status: "ACTIVE" };
const service = (row: object | null = lab) => new PlatformAccessService({ laboratory: { findUnique: async () => row } } as never);
const says = (body: object, status = 200) => ({ ok: status === 200, status, json: async () => body });

describe("PlatformAccessService", () => {
  const ask = jest.fn();
  const realFetch = global.fetch;
  beforeEach(() => {
    jest.useFakeTimers();
    ask.mockReset();
    global.fetch = ask as never;
    process.env.PLATFORM_ACCESS_URL = "https://erp.example/";
    process.env.PLATFORM_ACCESS_KEY = "test-key";
  });
  afterEach(() => {
    jest.useRealTimers();
    global.fetch = realFetch;
    delete process.env.PLATFORM_ACCESS_URL;
    delete process.env.PLATFORM_ACCESS_KEY;
  });

  it("a suspended or unknown laboratory is refused without asking anyone", async () => {
    expect(await service({ ...lab, status: "SUSPENDED" }).mayUse("x")).toBe(false);
    expect(await service(null).mayUse("x")).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });

  it("without a connection only the status counts", async () => {
    delete process.env.PLATFORM_ACCESS_KEY;
    expect(await service().mayUse("x")).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks for this laboratory, once per five minutes, and follows a change", async () => {
    const access = service();
    ask.mockResolvedValue(says({ allowed: true }));
    expect(await Promise.all([access.mayUse("x"), access.mayUse("x")])).toEqual([true, true]);
    expect(await access.mayUse("x")).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    const [url, init] = ask.mock.calls[0];
    expect(url).toBe("https://erp.example/api/platform/access");
    expect(JSON.parse(init.body)).toEqual({ account: "lab-a", name: "Lab A" });
    expect(init.headers.Authorization).toBe("Bearer test-key");

    ask.mockResolvedValue(says({ allowed: false }));
    jest.advanceTimersByTime(5 * 60 * 1000 + 1);
    expect(await access.mayUse("x")).toBe(false);
  });

  it("an ERP that is down changes nothing: on stays on, off stays off, never asked is let in", async () => {
    const access = service();
    ask.mockRejectedValue(new Error("down"));
    expect(await access.mayUse("x")).toBe(true);
    jest.advanceTimersByTime(31_000);
    ask.mockResolvedValue(says({ allowed: false }));
    expect(await access.mayUse("x")).toBe(false);
    for (const bad of [says({}, 401), says({}, 500), says({ allowed: "yes" })]) {
      jest.advanceTimersByTime(5 * 60 * 1000 + 1);
      ask.mockResolvedValue(bad);
      expect(await access.mayUse("x")).toBe(false);
    }
  });
});
