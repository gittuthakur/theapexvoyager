import { describe, expect, it } from 'vitest';
import type { TravelPackage } from '@/types/package';
import { buildWhatsAppRuleAnswer, getWhatsAppActiveTripConversationHistory } from './rules';

function pkg(overrides: Partial<TravelPackage> = {}): TravelPackage {
  return {
    slug: 'spiti-expedition',
    name: 'Kinnaur Spiti Expedition',
    destination: 'Spiti Valley, Himachal Pradesh',
    destinationSlugs: ['spiti-valley', 'kinnaur'],
    image: '/test.jpg',
    duration: '8 Days / 7 Nights',
    price: 25000,
    category: 'Adventure',
    shortDescription: 'Published Spiti journey',
    highlights: ['Spiti Valley'],
    itinerary: [
      { day: 1, title: 'Shimla to Kalpa', description: 'Drive through the scenic Kinnaur valley.' },
      { day: 2, title: 'Kalpa to Tabo', description: 'Visit the high-altitude villages and monastery.' },
      { day: 3, title: 'Tabo to Kaza', description: 'Continue into the Spiti valley.' }
    ],
    inclusions: [],
    exclusions: [],
    stayOptions: [],
    addOns: [],
    featured: true,
    status: 'published',
    ...overrides
  } as TravelPackage;
}

const user = (...messages: string[]) => messages.map(content => ({ role: 'user', content }));

function shimlaManaliPackage(): TravelPackage {
  return pkg({
    slug: 'shimla-manali-holiday',
    name: 'Shimla Manali Holiday',
    destination: 'Shimla and Manali, Himachal Pradesh',
    destinationSlugs: ['shimla', 'manali'],
    highlights: ['Shimla', 'Manali', 'Mall Road', 'Solang Valley'],
    duration: '6 Days / 5 Nights',
    itinerary: [
      { day: 1, title: 'Arrival in Shimla', description: 'Check in and explore Shimla.' },
      { day: 2, title: 'Shimla Sightseeing', description: 'Visit local attractions.' },
      { day: 3, title: 'Shimla to Manali', description: 'Drive to Manali.' }
    ]
  });
}


describe('WhatsApp no-cost package discovery rules', () => {
  it('answers honestly when a customer directly asks whether this is an AI or human', () => {
    const answer = buildWhatsAppRuleAnswer(user('Are you a real person or an AI?'), [pkg()]);
    expect(answer.text).toContain('AI-powered travel assistant');
    expect(answer.text).not.toMatch(/I am human|real person/i);
  });

  it('remembers already supplied trip facts in the latest WhatsApp conversation', () => {
    const answer = buildWhatsAppRuleAnswer(
      user('Spiti Valley', 'June 2027', '2 adults'),
      [pkg()]
    );
    expect(answer.preferences).toMatchObject({ destination: 'Spiti Valley', monthYear: 'June 2027', adults: 2 });
    expect(answer.text).toContain('2 adults');
    expect(answer.text).toContain('Kya children bhi saath honge?');
  });

  it('asks only for the missing trip details', () => {
    const answer = buildWhatsAppRuleAnswer(user('Namaste, trip plan karni hai'), [pkg()]);
    expect(answer.handoff).toBe(false);
    expect(answer.packages).toEqual([]);
    expect(answer.text).toContain('destination');
    expect(answer.text).toContain('travel month aur year bata dein');
    expect(answer.text).not.toContain('adults aur kitne children');
  });

  it('offers published package options once destination and month/year are known, before asking party details', () => {
    const answer = buildWhatsAppRuleAnswer(user('Spiti Valley', 'June 2027'), [pkg()]);
    expect(answer.packages.map(item => item.slug)).toEqual(['spiti-expedition']);
    expect(answer.text).toContain('Kinnaur Spiti Expedition');
    expect(answer.text).toContain('Day-wise itinerary preview');
    expect(answer.text).toContain('Day 1: Shimla to Kalpa');
    expect(answer.text).toContain('adults ki sankhya');
    expect(answer.text).not.toContain('destination');
    expect(answer.text).not.toContain('travel month aur year');
  });

  it('preserves a known adult count and asks only whether children are travelling', () => {
    const answer = buildWhatsAppRuleAnswer(
      user('I want to visit Spiti Valley in June 2027. We are 2 adults. Please suggest your available published tour packages with duration and itinerary.'),
      [pkg()]
    );
    expect(answer.preferences).toMatchObject({ destination: 'Spiti Valley', monthYear: 'June 2027', adults: 2 });
    expect(answer.preferences.children).toBeUndefined();
    expect(answer.packages.map(item => item.slug)).toEqual(['spiti-expedition']);
    expect(answer.text).toContain('2 adults');
    expect(answer.text).toContain('Kya children bhi saath honge?');
    expect(answer.text).not.toContain('kitne adults aur kitne children');
  });

  it('uses the shared Apex destination knowledge for local aliases', () => {
    const answer = buildWhatsAppRuleAnswer(user('Jibhi', 'June 2027', '2 adults and 0 children'), [pkg()]);
    expect(answer.preferences.destination).toBe('Tirthan Valley');
    expect(answer.handoff).toBe(true);
    expect(answer.text).toContain('Tirthan Valley');
  });

  it('offers a published Tirthan itinerary when the destination-specific alias exists', () => {
    const tirthan = pkg({
      slug: 'tirthan-escape',
      name: 'Jibhi Tirthan Escape',
      destination: 'Tirthan Valley, Himachal Pradesh',
      destinationSlugs: ['tirthan-valley', 'jibhi']
    });
    const answer = buildWhatsAppRuleAnswer(user('Jibhi', 'June 2027', '2 adults and 0 children'), [tirthan]);
    expect(answer.handoff).toBe(false);
    expect(answer.packages.map(item => item.slug)).toEqual(['tirthan-escape']);
  });

  it('resets old trip facts when a customer switches from Spiti to Shimla and Manali', () => {
    const answer = buildWhatsAppRuleAnswer(
      user(
        'I want to visit Spiti Valley in June 2027. We are 2 adults.',
        'main shimla manali ghumna chahta hu kya meri help karoge?'
      ),
      [pkg(), shimlaManaliPackage()]
    );

    expect(answer.preferences.destination).toBe('Shimla + Manali');
    expect(answer.preferences.monthYear).toBeUndefined();
    expect(answer.preferences.adults).toBeUndefined();
    expect(answer.packages).toEqual([]);
    expect(answer.text).toContain('kis month aur year mein travel karna chahte hain');
    expect(answer.text).not.toContain('Spiti');
    expect(answer.text).not.toContain('June 2027');
    expect(answer.text).not.toContain('2 adults');
  });

  it('removes the previous trip conversation from model context after a destination switch', () => {
    const history = [
      { role: 'user', content: 'I want to visit Spiti Valley in June 2027 for 2 adults.' },
      { role: 'assistant', content: 'Here is the Spiti Circuit Expedition.' },
      { role: 'user', content: 'main shimla manali ghumna chahta hu' },
      { role: 'assistant', content: 'Bilkul, Shimla + Manali trip plan karne mein madad karunga.' },
      { role: 'user', content: 'January 2027' }
    ];
    const active = getWhatsAppActiveTripConversationHistory(history);
    expect(active.map(item => item.content).join(' ')).toContain('Shimla');
    expect(active.map(item => item.content).join(' ')).toContain('January 2027');
    expect(active.map(item => item.content).join(' ')).not.toContain('Spiti');
    expect(active.map(item => item.content).join(' ')).not.toContain('June 2027');
  });

  it('hands off a new Shimla-Manali request instead of reusing an old Spiti package', () => {
    const answer = buildWhatsAppRuleAnswer(
      user(
        'I want a Spiti Valley trip in June 2027 for 2 adults.',
        'main shimla manali ghumna chahta hu',
        'January 2027'
      ),
      [pkg()]
    );

    expect(answer.preferences.destination).toBe('Shimla + Manali');
    expect(answer.packages).toEqual([]);
    expect(answer.handoff).toBe(true);
    expect(answer.text).toContain('Shimla + Manali');
    expect(answer.text).not.toContain('Spiti');
    expect(answer.text).not.toContain('June 2027');
  });

  it('matches a multi-stop published journey only when every requested destination is covered', () => {
    const answer = buildWhatsAppRuleAnswer(
      user(
        'I want a Spiti Valley trip in June 2027 for 2 adults.',
        'main shimla manali ghumna chahta hu',
        'January 2027',
        '2 adults and 0 children'
      ),
      [pkg(), shimlaManaliPackage()]
    );

    expect(answer.preferences).toMatchObject({
      destination: 'Shimla + Manali',
      monthYear: 'January 2027',
      adults: 2,
      children: 0,
      travellers: 2
    });
    expect(answer.packages.map(item => item.slug)).toEqual(['shimla-manali-holiday']);
    expect(answer.text).toContain('Shimla Manali Holiday');
    expect(answer.text).not.toContain('Spiti Circuit');
    expect(answer.text).not.toContain('Kinnaur Spiti');
  });

  it('uses the latest corrected month and party size within the active trip', () => {
    const answer = buildWhatsAppRuleAnswer(
      user(
        'Spiti Valley June 2027, 2 adults and 1 child',
        'Actually travel in July 2027',
        'Correction: 3 adults'
      ),
      [pkg()]
    );

    expect(answer.preferences.monthYear).toBe('July 2027');
    expect(answer.preferences.adults).toBe(3);
    expect(answer.preferences.children).toBe(1);
  });

  it('inherits the active trip year when the customer corrects only the month and later says no children', () => {
    const answer = buildWhatsAppRuleAnswer(
      user(
        'Spiti Valley June 2027, 2 adults and 1 child',
        'Actually July',
        'No children will travel'
      ),
      [pkg()]
    );

    expect(answer.preferences.monthYear).toBe('July 2027');
    expect(answer.preferences.adults).toBe(2);
    expect(answer.preferences.children).toBe(0);
    expect(answer.preferences.travellers).toBe(2);
  });

  it('interprets a standalone zero as no children when the previous assistant question requested 0', () => {
    const history = [
      { role: 'user', content: 'I want to visit Spiti Valley in June 2027. We are 2 adults.' },
      { role: 'assistant', content: 'Aapne 2 adults bataye hain. Kya children bhi saath honge? Agar nahi, 0 reply karein.' },
      { role: 'user', content: '0' }
    ];
    const answer = buildWhatsAppRuleAnswer(history, [pkg()]);

    expect(answer.preferences).toMatchObject({
      destination: 'Spiti Valley',
      monthYear: 'June 2027',
      adults: 2,
      children: 0,
      travellers: 2
    });
    expect(answer.text).not.toContain('Kya children bhi saath honge?');
  });

  it('collects destination, month/year, adults and children across separate messages', () => {
    const answer = buildWhatsAppRuleAnswer(user('Spiti Valley', 'June 2027', '2 adults and 1 child'), [pkg()]);
    expect(answer.preferences).toMatchObject({
      destination: 'Spiti Valley',
      monthYear: 'June 2027',
      adults: 2,
      children: 1,
      travellers: 3
    });
    expect(answer.packages).toHaveLength(1);
  });

  it('understands Hinglish adult/child counts and explicitly stated zero children', () => {
    const answer = buildWhatsAppRuleAnswer(user('Kinnaur', 'June 2027', '2 bade log aur 0 children'), [pkg()]);
    expect(answer.preferences.adults).toBe(2);
    expect(answer.preferences.children).toBe(0);
  });

  it('does not offer draft journeys even if a caller accidentally includes one', () => {
    const draft = pkg({ slug: 'draft-spiti', name: 'Spiti draft journey', status: 'draft' });
    const answer = buildWhatsAppRuleAnswer(user('Spiti', 'June 2027', '2 adults and 1 child'), [draft]);
    expect(answer.packages).toEqual([]);
    expect(answer.handoff).toBe(true);
    expect(answer.text).toContain('custom-trip enquiry');
  });

  it('hands unmatched destinations to the owner without inventing price or availability', () => {
    const answer = buildWhatsAppRuleAnswer(user('Kashmir', 'June 2027', '2 adults and 0 children'), [pkg()]);
    expect(answer.packages).toEqual([]);
    expect(answer.handoff).toBe(true);
    expect(answer.text).toContain('manually confirm');
    expect(answer.text).not.toMatch(/₹\s?\d|available rooms|confirmed availability/i);
  });

  it('returns only published package facts and never shows a guessed rate', () => {
    const answer = buildWhatsAppRuleAnswer(user('Spiti Valley', 'June 2027', '2 adults and 1 child'), [pkg()]);
    expect(answer.text).toContain('Kinnaur Spiti Expedition');
    expect(answer.text).toContain('8 Days / 7 Nights');
    expect(answer.text).toContain('/journeys/spiti-expedition');
    expect(answer.text).not.toMatch(/₹\s?25,?000|per person|price is/i);
  });
});
