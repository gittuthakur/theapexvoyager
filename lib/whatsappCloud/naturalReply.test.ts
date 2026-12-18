import { describe, expect, it } from 'vitest';
import { buildWhatsAppModelContext, isGroundedWhatsAppReply, WHATSAPP_CONVERSATION_SYSTEM_PROMPT } from './naturalReply';
import type { TravelPackage } from '@/types/package';

const spiti = {
  slug: 'spiti-expedition',
  name: 'Kinnaur Spiti Expedition',
  duration: '8 Days / 7 Nights',
  shortDescription: 'Explore Kinnaur and Spiti with curated stays.',
  price: 25000,
  highlights: ['High-altitude villages', 'Monastery visits'],
  inclusions: ['Hotel accommodation', 'Breakfast'],
  exclusions: ['Personal expenses'],
  stayOptions: [{ id: 'standard', label: 'Standard homestay', extraPrice: 0 }],
  addOns: [],
  itinerary: [
    { day: 1, title: 'Shimla to Kalpa', description: 'Drive through Kinnaur.' },
    { day: 2, title: 'Kalpa to Tabo', description: 'Visit the monastery.' },
    { day: 3, title: 'Tabo to Kaza', description: 'Continue to Spiti.' }
  ]
} as TravelPackage;

const approved = [
  'Dhanyavaad! Spiti Valley ke liye June 2027 ki aapki requirement note kar li hai (2 adults).',
  'Ye hamare published journeys mein se matching options hain:',
  '',
  '1. Kinnaur Spiti Expedition',
  'Spiti Valley · 8 Days / 7 Nights',
  'Day-wise itinerary preview: Day 1: Shimla to Kalpa | Day 2: Kalpa to Tabo | Day 3: Tabo to Kaza',
  'Details: https://www.theapexvoyager.in/journeys/spiti-expedition',
  '',
  'Aage badhne ke liye option number reply karein. Availability aur final pricing hamari team manually confirm karegi.'
].join('\n');

describe('WhatsApp grounded natural reply guard', () => {
  it('accepts a natural rewrite that preserves the published package facts and source links', () => {
    const reply = [
      'Samajh gaya—June 2027 mein Spiti ke liye 2 adults ka plan hai. Ye published option aap dekh sakte hain:',
      'Kinnaur Spiti Expedition',
      'Spiti Valley · 8 Days / 7 Nights',
      'Day-wise itinerary preview: Day 1: Shimla to Kalpa | Day 2: Kalpa to Tabo | Day 3: Tabo to Kaza',
      'Details: https://www.theapexvoyager.in/journeys/spiti-expedition',
      'Aap option number bhej sakte hain; availability aur final pricing team manually confirm karegi.'
    ].join('\n');
    expect(isGroundedWhatsAppReply(reply, approved, [spiti])).toBe(true);
  });

  it('rejects a rewrite that changes or adds a link', () => {
    const reply = approved.replace('https://www.theapexvoyager.in/journeys/spiti-expedition', 'https://example.com/fake');
    expect(isGroundedWhatsAppReply(reply, approved, [spiti])).toBe(false);
  });

  it('rejects invented numbers and prices', () => {
    const reply = approved.replace('2 adults', '2 adults at ₹9,999 per person');
    expect(isGroundedWhatsAppReply(reply, approved, [spiti])).toBe(false);
  });

  it('accepts a concise answer to a package-inclusions question without replaying the whole itinerary', () => {
    const reply = 'Is journey mein hotel accommodation aur breakfast included hain. Personal expenses included nahi hain.';
    expect(isGroundedWhatsAppReply(reply, approved, [spiti])).toBe(true);
  });

  it('rejects a price or discount that is not approved by the owner', () => {
    expect(isGroundedWhatsAppReply('Aapko 20% discount mil jayega.', approved, [spiti])).toBe(false);
    expect(isGroundedWhatsAppReply('Package ₹25,000 mein available hai.', approved, [spiti])).toBe(false);
  });

  it('removes price and availability wording embedded in package prose before it reaches the model', () => {
    const riskyPackage = {
      ...spiti,
      shortDescription: 'Luxury route with price INR 25,000 per person and rooms available now.',
      highlights: ['Best price', 'Monastery visit'],
      itinerary: [
        { day: 1, title: 'Arrival', description: 'Hotel package costs ₹25,000.' }
      ],
      inclusions: ['Breakfast', 'Discount coupon included'],
      importantNotes: ['Availability is guaranteed']
    } as TravelPackage;
    const context = buildWhatsAppModelContext(
      [{ role: 'user', content: 'Tell me about Spiti.' }],
      'I can share the package details.',
      [riskyPackage]
    );
    const serialized = JSON.stringify(context);
    expect(serialized).not.toContain('25,000');
    expect(serialized).not.toContain('available now');
    expect(serialized).not.toContain('Discount coupon');
    expect(serialized).not.toContain('Availability is guaranteed');
    expect(serialized).toContain('Monastery visit');
    expect(serialized).toContain('Breakfast');
  });

  it('builds a model context from active conversation and published facts without exposing package prices', () => {
    const context = buildWhatsAppModelContext(
      [{ role: 'user', content: 'Spiti Valley June 2027 for 2 adults' }],
      approved,
      [spiti],
      { destination: 'Spiti Valley', monthYear: 'June 2027', adults: 2 }
    );
    const serialized = JSON.stringify(context);
    expect(serialized).toContain('Kinnaur Spiti Expedition');
    expect(serialized).toContain('Hotel accommodation');
    expect(serialized).toContain('activeTrip');
    expect(serialized).not.toContain('"price"');
    expect(serialized).not.toContain('25000');
  });

  it('rejects a claim that the assistant is human', () => {
    const reply = approved.replace('Dhanyavaad!', 'I am a real person. Dhanyavaad!');
    expect(isGroundedWhatsAppReply(reply, approved, [spiti])).toBe(false);
  });

  it('keeps an explicit AI disclosure when the customer directly asks about identity', () => {
    const identitySource = 'Main The Apex Voyager ka AI-powered travel assistant hoon. Main aapki trip planning mein madad kar sakta hoon.';
    expect(isGroundedWhatsAppReply('Main The Apex Voyager ki travel team hoon.', identitySource)).toBe(false);
    expect(isGroundedWhatsAppReply('Main The Apex Voyager ka AI assistant hoon aur aapki trip planning mein madad kar sakta hoon.', identitySource)).toBe(true);
  });

  it('includes clear rules for truthful identity, memory and natural language matching', () => {
    expect(WHATSAPP_CONVERSATION_SYSTEM_PROMPT).toContain('answer honestly');
    expect(WHATSAPP_CONVERSATION_SYSTEM_PROMPT).toContain('Never ask again');
    expect(WHATSAPP_CONVERSATION_SYSTEM_PROMPT).toContain('Match the language and level of formality used in the latest customer message');
  });
});
