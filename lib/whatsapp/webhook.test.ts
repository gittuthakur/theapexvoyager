import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseWhatsAppWebhook, verifyMetaChallenge, verifyMetaSignature } from "./webhook";

const phoneNumberId = "1234567890123";
const wamid = "wamid.HBgMOTE5ODc2NTQzMjEwFQIAERgSQUJDREVGR0hJSktMTU5PUA==";
const payload = (field: string, value: Record<string, unknown>) => ({
  object: "whatsapp_business_account",
  entry: [{ changes: [{ field, value: { metadata: { phone_number_id: phoneNumberId }, ...value } }] }]
});

describe("WhatsApp webhook helpers", () => {
  it("validates the GET subscription challenge with constant-time token comparison", () => {
    const params = new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "secret", "hub.challenge": "challenge" });
    expect(verifyMetaChallenge(params, "secret")).toBe("challenge");
    expect(verifyMetaChallenge(params, "wrong")).toBeNull();
  });

  it("verifies the HMAC over the exact raw body", () => {
    const raw = '{"object":"whatsapp_business_account"}';
    const signature = `sha256=${createHmac("sha256", "app-secret").update(raw).digest("hex")}`;
    expect(verifyMetaSignature(raw, signature, "app-secret")).toBe(true);
    expect(verifyMetaSignature(raw + " ", signature, "app-secret")).toBe(false);
    expect(verifyMetaSignature(raw, signature, undefined)).toBe(false);
  });

  it("extracts customer text messages and ignores delivery status events", () => {
    const parsed = parseWhatsAppWebhook(payload("messages", {
      contacts: [{ profile: { name: "Customer" } }],
      messages: [{
        id: wamid, from: "919876543210", timestamp: "1797330000",
        type: "text", text: { body: "Need a Spiti family trip" }
      }],
      statuses: [{ id: wamid, status: "delivered" }]
    }));
    expect(parsed).toMatchObject({
      ok: true,
      messages: [{
        id: wamid, from: "919876543210", phoneNumberId, profileName: "Customer",
        type: "text", text: "Need a Spiti family trip"
      }]
    });
  });

  it("extracts Business App echoes separately so the service can pause AI replies", () => {
    const parsed = parseWhatsAppWebhook(payload("smb_message_echoes", {
      message_echoes: [{
        id: wamid, to: "919876543210", timestamp: "1797330000",
        type: "text", text: { body: "Our team will help you." }
      }]
    }));
    expect(parsed).toMatchObject({
      ok: true,
      echoes: [{
        id: wamid, to: "919876543210", phoneNumberId,
        type: "text", text: "Our team will help you."
      }]
    });
  });

  it("rejects unrelated payloads and ignores unsupported interactive message content", () => {
    expect(parseWhatsAppWebhook({ object: "page", entry: [] })).toEqual({ ok: false });
    const parsed = parseWhatsAppWebhook(payload("messages", {
      messages: [{
        id: wamid, from: "919876543210", timestamp: "1797330000",
        type: "image", image: { id: "media-id" }
      }]
    }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.messages[0]).toMatchObject({ type: "image", text: undefined });
  });
});
