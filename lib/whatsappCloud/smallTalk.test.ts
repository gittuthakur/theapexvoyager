import { describe, expect, it } from 'vitest';
import { buildWhatsAppSmallTalkReply } from './smallTalk';

describe('WhatsApp small-talk replies', () => {
  it('replies briefly to a Hinglish question without repeating old package lists', () => {
    const reply = buildWhatsAppSmallTalkReply('tum is waqt kya kr rhe ho', true);
    expect(reply).toContain('Main yahin hoon');
    expect(reply).not.toContain('Spiti');
    expect(reply).not.toContain('journey options');
  });

  it('answers a greeting in an active customer chat without replaying the itinerary', () => {
    const reply = buildWhatsAppSmallTalkReply('Hello', true);
    expect(reply).toContain('journey options');
    expect(reply).not.toContain('Day 1');
    expect(reply).not.toContain('Spiti Circuit Expedition');
  });

  it('keeps a first greeting short when there are no previous options', () => {
    expect(buildWhatsAppSmallTalkReply('Hello', false)).toBe('Hello! How can I help you today?');
  });

  it('handles thanks naturally', () => {
    expect(buildWhatsAppSmallTalkReply('Thank you')).toContain("You're welcome");
    expect(buildWhatsAppSmallTalkReply('Shukriya')).toContain('Aapka swagat hai');
  });

  it('does not claim to be human', () => {
    expect(buildWhatsAppSmallTalkReply('tum is waqt kya kr rhe ho')).not.toMatch(/human|real person/i);
  });
});
