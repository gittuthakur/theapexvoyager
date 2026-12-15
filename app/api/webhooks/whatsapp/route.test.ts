import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const processMocks = vi.hoisted(() => ({
  inbound: vi.fn(),
  echo: vi.fn()
}));
vi.mock("@/services/whatsapp/whatsapp.service", () => ({
  processWhatsAppInbound: processMocks.inbound,
  processWhatsAppBusinessAppEcho: processMocks.echo
}));

const { GET, POST } = await import("./route");

const phoneNumberId = "1234567890123";
const inboundId = "wamid.HBgMOTE5ODc2NTQzMjEwFQIAERgSQUJDREVGR0hJSktMTU5PUA==";
const echoId = "wamid.HBgMOTE5ODc2NTQzMjEwFQIAERgSQUJDREVGR0hJSktMTU5PUQ==";
const payload = {
  object: "whatsapp_business_account",
  entry: [{
    changes: [
      {
        field: "messages",
        value: {
          metadata: { phone_number_id: phoneNumberId },
          messages: [{ id: inboundId, from: "919876543210", timestamp: "1797330000", type: "text", text: { body: "Spiti trip please" } }]
        }
      },
      {
        field: "smb_message_echoes",
        value: {
          metadata: { phone_number_id: phoneNumberId },
          message_echoes: [{ id: echoId, to: "919876543210", timestamp: "1797330001", type: "text", text: { body: "Our team will assist." } }]
        }
      }
    ]
  }]
};

function signedRequest(body: string, secret = "app-secret") {
  const signature = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  return new Request("https://example.test/api/webhooks/whatsapp", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-hub-signature-256": signature },
    body
  });
}

beforeEach(() => {
  processMocks.inbound.mockReset().mockResolvedValue("processed");
  processMocks.echo.mockReset().mockResolvedValue(undefined);
  vi.stubEnv("WHATSAPP_APP_SECRET", "app-secret");
  vi.stubEnv("WHATSAPP_WEBHOOK_VERIFY_TOKEN", "verify-secret");
  vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", phoneNumberId);
});
afterEach(() => vi.unstubAllEnvs());

describe("WhatsApp Cloud API webhook route", () => {
  it("answers Meta's verification challenge only for the configured token", async () => {
    const url = "https://example.test/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-secret&hub.challenge=abc123";
    expect((await GET(new Request(url))).status).toBe(200);
    expect(await (await GET(new Request(url))).text()).toBe("abc123");
    const bad = new Request(url.replace("verify-secret", "wrong"));
    expect((await GET(bad)).status).toBe(403);
  });

  it("rejects requests without a valid signature", async () => {
    const response = await POST(new Request("https://example.test/api/webhooks/whatsapp", {
      method: "POST", headers: { "Content-Type": "application/json", "x-hub-signature-256": "sha256=bad" }, body: JSON.stringify(payload)
    }));
    expect(response.status).toBe(403);
    expect(processMocks.inbound).not.toHaveBeenCalled();
  });

  it("dispatches inbound messages and Business App echoes separately", async () => {
    const raw = JSON.stringify(payload);
    const response = await POST(signedRequest(raw));
    expect(response.status).toBe(200);
    expect(processMocks.inbound).toHaveBeenCalledTimes(1);
    expect(processMocks.echo).toHaveBeenCalledTimes(1);
    expect(await response.json()).toMatchObject({ received: true, processed: 2, duplicates: 0 });
  });

  it("returns a retryable status when a duplicate delivery is still processing", async () => {
    processMocks.inbound.mockResolvedValueOnce("busy");
    const raw = JSON.stringify({ ...payload, entry: [payload.entry[0]] });
    const response = await POST(signedRequest(raw));
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ received: false, retry: true });
  });

  it("acknowledges already processed duplicate deliveries without sending twice", async () => {
    processMocks.inbound.mockResolvedValueOnce("duplicate");
    const inboundOnly = {
      object: payload.object,
      entry: [{ changes: [payload.entry[0].changes[0]] }]
    };
    const raw = JSON.stringify(inboundOnly);
    const response = await POST(signedRequest(raw));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ received: true, duplicates: 1, processed: 0 });
    expect(processMocks.inbound).toHaveBeenCalledTimes(1);
    expect(processMocks.echo).not.toHaveBeenCalled();
  });

  it("rejects oversized bodies before parsing or database work", async () => {
    const large = "x".repeat(64_001);
    const response = await POST(new Request("https://example.test/api/webhooks/whatsapp", {
      method: "POST", headers: {}, body: large
    }));
    expect(response.status).toBe(413);
    expect(processMocks.inbound).not.toHaveBeenCalled();
  });
});
