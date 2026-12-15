import { describe, expect, it } from "vitest";
import { isInsideWhatsAppServiceWindow, serviceWindowExpiry, WHATSAPP_SERVICE_WINDOW_MS } from "./service-window";

describe("WhatsApp customer service window", () => {
  it("expires exactly 24 hours after the latest customer inbound message", () => {
    const inbound = new Date("2026-12-15T10:00:00.000Z");
    const expiry = serviceWindowExpiry(inbound);
    expect(expiry.getTime() - inbound.getTime()).toBe(WHATSAPP_SERVICE_WINDOW_MS);
    expect(isInsideWhatsAppServiceWindow(expiry, new Date("2026-12-16T09:59:59.999Z"))).toBe(true);
    expect(isInsideWhatsAppServiceWindow(expiry, new Date("2026-12-16T10:00:00.000Z"))).toBe(false);
  });

  it("fails closed when there is no expiry timestamp", () => {
    expect(isInsideWhatsAppServiceWindow(undefined)).toBe(false);
    expect(isInsideWhatsAppServiceWindow(null)).toBe(false);
  });
});
