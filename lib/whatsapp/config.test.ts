import { afterEach, describe, expect, it, vi } from "vitest";
import { isWhatsAppFollowUpReady, isWhatsAppSendReady, isWhatsAppWebhookReady, readWhatsAppConfig } from "./config";

afterEach(() => vi.unstubAllEnvs());

describe("WhatsApp config", () => {
  it("is disabled by default and never sends without credentials", () => {
    const config = readWhatsAppConfig({});
    expect(config.enabled).toBe(false);
    expect(config.graphApiVersion).toBe("v27.0");
    expect(isWhatsAppWebhookReady(config)).toBe(false);
    expect(isWhatsAppSendReady(config)).toBe(false);
    expect(isWhatsAppFollowUpReady(config)).toBe(false);
  });

  it("enables webhook verification only when its secret and verify token exist", () => {
    const config = readWhatsAppConfig({
      WHATSAPP_APP_SECRET: "app-secret",
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: "verify-token"
    });
    expect(isWhatsAppWebhookReady(config)).toBe(true);
    expect(isWhatsAppSendReady(config)).toBe(false);
  });

  it("requires the explicit flag, token and phone number ID before any outbound message", () => {
    const common = {
      WHATSAPP_ACCESS_TOKEN: "access-token",
      WHATSAPP_PHONE_NUMBER_ID: "12345678901"
    };
    expect(isWhatsAppSendReady(readWhatsAppConfig(common))).toBe(false);
    expect(isWhatsAppSendReady(readWhatsAppConfig({ ...common, WHATSAPP_AI_ENABLED: "true" }))).toBe(true);
    expect(isWhatsAppSendReady(readWhatsAppConfig({ ...common, WHATSAPP_AI_ENABLED: "TRUE" }))).toBe(false);
  });

  it("requires both approved template names and a locale for scheduled follow-ups", () => {
    const base = {
      WHATSAPP_AI_ENABLED: "true",
      WHATSAPP_ACCESS_TOKEN: "access-token",
      WHATSAPP_PHONE_NUMBER_ID: "12345678901"
    };
    expect(isWhatsAppFollowUpReady(readWhatsAppConfig(base))).toBe(false);
    expect(isWhatsAppFollowUpReady(readWhatsAppConfig({
      ...base,
      WHATSAPP_FOLLOWUP_TEMPLATE_1: "apex_travel_followup_1",
      WHATSAPP_FOLLOWUP_TEMPLATE_2: "apex_travel_followup_2",
      WHATSAPP_FOLLOWUP_TEMPLATE_LANGUAGE: "en_US"
    }))).toBe(true);
    expect(isWhatsAppFollowUpReady(readWhatsAppConfig({
      ...base,
      WHATSAPP_FOLLOWUP_TEMPLATE_1: "apex_travel_followup_1",
      WHATSAPP_FOLLOWUP_TEMPLATE_2: "apex_travel_followup_2",
      WHATSAPP_FOLLOWUP_TEMPLATE_LANGUAGE: "hi"
    }))).toBe(true);
  });
});
