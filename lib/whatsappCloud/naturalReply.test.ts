import { describe, expect, it } from 'vitest';
import { isGroundedWhatsAppReply, WHATSAPP_CONVERSATION_SYSTEM_PROMPT } from './naturalReply';
import type { TravelPackage } from '@/types/package';

const spiti = {
  slug: 'spiti-expedition',
  name: 'Kinnaur Spiti Expedition',
  destination: 'Spiti Valley, Himachal Pradesh',
  image: '/test.jpg',
  duration: '8 Days / 7 Nights',
  price: 25000,
  category: 'Adventure',
  shortDescription: 'Published Spiti journey',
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
    expect(WHATSAPP_CONVERSATION_SYSTEM_PROMPT).toContain('Match the customer language');
  });
});
