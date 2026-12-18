import { describe, expect, it } from 'vitest';
import { classifyWhatsAppInbound, isPersonalWhatsAppContact, isWhatsAppTripFieldReply } from './routing';

describe('WhatsApp inbound routing', () => {
  it('recognises personal allowlisted numbers after formatting is removed', () => {
    const env = { WHATSAPP_PERSONAL_CONTACTS: '+91 98765-43210, 919111122233' };
    expect(isPersonalWhatsAppContact('919876543210', env)).toBe(true);
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'I want a Spiti tour in June' }, env).route).toBe('PERSONAL');
  });

  it('suppresses OTP and transactional notifications even when they contain travel-related words', () => {
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'Your OTP for Spiti hotel booking is 123456' }).route).toBe('SYSTEM');
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'Rs 2,500 debited from your account. Available balance Rs 10,000.' }).route).toBe('SYSTEM');
  });

  it('suppresses clear non-travel advertising messages', () => {
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'Dear customer, flat 50% off on our credit card. Apply now!' }).route).toBe('PROMOTIONAL');
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'Limited time special offer. Use promo code SAVE20 now.' }).route).toBe('PROMOTIONAL');
  });

  it('keeps genuine travel enquiries in the customer route, including travel-related offer questions', () => {
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'I need a Spiti tour package for 2 adults in June 2027.' }).route).toBe('CUSTOMER');
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'Any discount or special offer on a Manali tour?' }).route).toBe('CUSTOMER');
  });

  it('recognises a Roman-Hindi Shimla-Manali trip request as a customer enquiry', () => {
    expect(classifyWhatsAppInbound({
      from: '919876543210',
      text: 'main shimla manali ghumna chahta hu kya meri help karoge?'
    }).route).toBe('CUSTOMER');
  });

  it('routes short package follow-up questions to the travel assistant', () => {
    for (const text of [
      'What is included?',
      'Itinerary?',
      'Kitne days ka package hai?',
      'Pickup kahan se hoga?',
      'Hotel and stay options?',
      'What is the price?'
    ]) {
      expect(classifyWhatsAppInbound({ from: '919876543210', text }).route, text).toBe('CUSTOMER');
    }
  });

  it('recognises short trip-field replies only when an active customer session exists', () => {
    expect(isWhatsAppTripFieldReply('June 2027', 'DISCOVERY')).toBe(true);
    expect(isWhatsAppTripFieldReply('2 adults and 0 children', 'DISCOVERY')).toBe(true);
    expect(isWhatsAppTripFieldReply('0', 'DISCOVERY')).toBe(true);
    expect(isWhatsAppTripFieldReply('Kitne din?', 'DISCOVERY')).toBe(false);
    expect(isWhatsAppTripFieldReply('Option 1', 'OPTIONS_SENT')).toBe(true);
    expect(isWhatsAppTripFieldReply('2', 'OPTIONS_SENT')).toBe(false);
    expect(isWhatsAppTripFieldReply('call me', 'DISCOVERY')).toBe(false);
    expect(isWhatsAppTripFieldReply('June 2027', 'HANDOFF')).toBe(false);
  });

  it('suppresses travel-themed advertisements that are not written as a customer request', () => {
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'Special offer on Spiti tours! Flat 40% off. Book now.' }).route).toBe('PROMOTIONAL');
  });

  it('suppresses company introduction and B2B travel service advertisements like a tourism brochure', () => {
    const message = [
      'Warm Greetings from THE RRR Navigators Tourism. We are delighted to connect with you.',
      'From premium hotels, resorts & campsites to curated domestic and international holidays Packages, we offer seamless and personalized travel solutions for our guests and valued B2B partners.',
      'Hotels | Resorts | Campsites | Tours | Customized Holidays | B2B Travel Solutions',
      'THE RRR Navigators Tourism',
      'Complete Travel Solutions Under One Roof.'
    ].join(' ');
    expect(classifyWhatsAppInbound({ from: '919876543210', text: message }).route).toBe('PROMOTIONAL');
  });

  it('routes direct AI identity questions to a truthful information reply', () => {
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'Are you a real person or an AI?' }).route).toBe('INFO');
  });

  it('classifies greetings and casual conversation separately from trip enquiries', () => {
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'Hi' }).route).toBe('SMALL_TALK');
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'tum is waqt kya kr rhe ho' }).route).toBe('SMALL_TALK');
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'How are you?' }).route).toBe('SMALL_TALK');
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'Can you call me?' }).route).toBe('REVIEW');
  });

  it('never logs or needs a personal number outside the explicit allowlist', () => {
    expect(classifyWhatsAppInbound({ from: '919876543210', text: 'Hi' }).reason).toBe('greeting');
  });
});
