import { describe, expect, it } from "vitest";
import {
  composeWhatsAppPackageReply,
  resolveWhatsAppPackageSelection,
  isWhatsAppPricingQuestion,
  type WhatsAppRecommendedPackage
} from "@/lib/whatsapp/sales";

const one: WhatsAppRecommendedPackage = {
  slug: "kinnaur-spiti-expedition",
  name: "Kinnaur–Spiti Expedition",
  destination: "Kinnaur and Spiti",
  duration: "7 nights / 8 days",
  shortDescription: "Explore the high-altitude Himalayan valleys.",
  highlights: ["Keylong", "Kaza", "Tabo"],
  itinerary: [{ day: 1, title: "Shimla to Kalpa", description: "Drive through the Sutlej valley." }],
  inclusions: ["Accommodation", "Local transport"]
};
const two: WhatsAppRecommendedPackage = {
  slug: "shimla-manali-family",
  name: "Shimla Manali Family Holiday",
  destination: "Shimla and Manali",
  duration: "5 nights / 6 days"
};

describe("WhatsApp package selection", () => {
  it("selects a single offered package on a clear affirmative", () => {
    expect(resolveWhatsAppPackageSelection("Haan, yahi wala", [one]).selected?.slug).toBe(one.slug);
    expect(resolveWhatsAppPackageSelection("YES", [one]).selected?.slug).toBe(one.slug);
  });

  it("selects by exact package name regardless of case", () => {
    expect(resolveWhatsAppPackageSelection("I choose Kinnaur–Spiti Expedition", [one, two]).selected?.slug).toBe(one.slug);
  });

  it("supports an explicit option number", () => {
    expect(resolveWhatsAppPackageSelection("option 2 please", [one, two]).selected?.slug).toBe(two.slug);
  });

  it("asks which package when an affirmative is ambiguous across options", () => {
    expect(resolveWhatsAppPackageSelection("yes", [one, two])).toEqual({ needsClarification: true });
  });

  it("accepts exact package name but not an information question about the name", () => {
    expect(resolveWhatsAppPackageSelection("Kinnaur–Spiti Expedition", [one]).selected?.slug).toBe(one.slug);
    expect(resolveWhatsAppPackageSelection("what is included in Kinnaur–Spiti Expedition?", [one])).toEqual({ needsClarification: false });
    expect(resolveWhatsAppPackageSelection("I want details for Kinnaur–Spiti Expedition", [one])).toEqual({ needsClarification: false });
    expect(resolveWhatsAppPackageSelection("I choose Kinnaur–Spiti Expedition", [one]).selected?.slug).toBe(one.slug);
  });

  it("does not select a package when the customer rejects it", () => {
    expect(resolveWhatsAppPackageSelection("not interested in this package", [one])).toEqual({ needsClarification: false });
  });

  it("does not treat affirmative follow-up consent wording as a package selection with multiple offers", () => {
    expect(resolveWhatsAppPackageSelection("yes", [one, two])).toEqual({ needsClarification: true });
  });

  it("does not mistake a request for details or alternatives for selection", () => {
    expect(resolveWhatsAppPackageSelection("show me more options", [one])).toEqual({ needsClarification: false });
    expect(resolveWhatsAppPackageSelection("send itinerary", [one])).toEqual({ needsClarification: false });
  });
});

describe("WhatsApp price boundary", () => {
  it("recognizes price and quotation questions before package selection", () => {
    expect(isWhatsAppPricingQuestion("I want the Kinnaur–Spiti Expedition price")).toBe(true);
    expect(isWhatsAppPricingQuestion("What is the cost of Spiti?")).toBe(true);
    expect(isWhatsAppPricingQuestion("इसकी कीमत कितनी है?")).toBe(true);
    expect(isWhatsAppPricingQuestion("Show me the itinerary")).toBe(false);
  });
});

describe("WhatsApp package reply", () => {
  it("shows package facts but never any price", () => {
    const reply = composeWhatsAppPackageReply([one], "https://www.theapexvoyager.in/");
    expect(reply).toContain(one.name);
    expect(reply).toContain("Accommodation");
    expect(reply).toContain("Explore the high-altitude Himalayan valleys");
    expect(reply).toContain("Highlights: Keylong; Kaza; Tabo");
    expect(reply).toContain("Day 1: Shimla to Kalpa");
    expect(reply).toContain("/journeys/kinnaur-spiti-expedition");
    expect(reply).toContain("final quotation");
    expect(reply).not.toMatch(/₹|\bINR\b|\bRs\.?\s*\d|\d+\s*\/-/i);
  });
});
