import { describe, expect, it } from 'vitest';
import { firstCustomerThankYouText, shouldSendFirstCustomerThankYou } from './welcome';

describe('first-time WhatsApp customer welcome', () => {
  it('sends a thank-you for a genuinely new customer conversation', () => {
    expect(shouldSendFirstCustomerThankYou({ history: [] })).toBe(true);
    expect(firstCustomerThankYouText('I want a Spiti tour in June')).toBe('Thank you for contacting The Apex Voyager India! 😊');
  });

  it('uses a Hindi thank-you for Hindi/Hinglish customers', () => {
    expect(firstCustomerThankYouText('Mujhe Spiti Valley jana hai')).toBe('The Apex Voyager India se judne ke liye dhanyavaad! 😊');
    expect(firstCustomerThankYouText('मुझे स्पीति जाना है')).toBe('The Apex Voyager India se judne ke liye dhanyavaad! 😊');
  });

  it('does not repeat the thank-you after it has already been sent', () => {
    expect(shouldSendFirstCustomerThankYou({ welcomeMessageSentAt: new Date(), history: [] })).toBe(false);
  });

  it('does not send a first-time welcome to an existing lead or an existing AI conversation', () => {
    expect(shouldSendFirstCustomerThankYou({ leadId: 'lead-123', history: [] })).toBe(false);
    expect(shouldSendFirstCustomerThankYou({ history: [{ role: 'assistant', content: 'Namaste' }] })).toBe(false);
  });
});
