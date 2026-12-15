import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendDueMock = vi.hoisted(() => vi.fn());
vi.mock("@/services/whatsapp/whatsapp.service", () => ({ sendDueWhatsAppFollowUps: sendDueMock }));

const { GET } = await import("./route");

function request(secret?: string) {
  return new Request("http://localhost/api/cron/whatsapp-followups", {
    headers: secret ? { authorization: `Bearer ${secret}` } : {}
  });
}

beforeEach(() => {
  sendDueMock.mockReset();
  vi.stubEnv("CRON_SECRET", "cron-test-secret");
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/cron/whatsapp-followups", () => {
  it("rejects missing or incorrect cron authorization", async () => {
    expect((await GET(request())).status).toBe(401);
    expect((await GET(request("wrong"))).status).toBe(401);
    expect(sendDueMock).not.toHaveBeenCalled();
  });

  it("returns aggregate counts only", async () => {
    sendDueMock.mockResolvedValue({ sent: 2, skipped: 1, failed: 0 });
    const response = await GET(request("cron-test-secret"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ ok: true, sent: 2, skipped: 1, failed: 0 });
    expect(JSON.stringify(body)).not.toContain("cron-test-secret");
  });

  it("returns a safe error when the scheduled run fails", async () => {
    sendDueMock.mockRejectedValue(new Error("provider detail"));
    const response = await GET(request("cron-test-secret"));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, error: "WhatsApp follow-up run unavailable" });
  });
});
