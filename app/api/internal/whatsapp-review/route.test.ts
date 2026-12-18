import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  connectDB: vi.fn(),
  find: vi.fn(),
  updateOne: vi.fn()
}));

vi.mock('@/lib/adminGuard', () => ({ requireAdmin: (...args: unknown[]) => mocks.requireAdmin(...args) }));
vi.mock('@/lib/mongodb', () => ({ connectDB: (...args: unknown[]) => mocks.connectDB(...args) }));
vi.mock('@/models/WhatsAppConversation', () => ({
  WhatsAppConversation: { find: (...args: unknown[]) => mocks.find(...args), updateOne: (...args: unknown[]) => mocks.updateOne(...args) }
}));

import { GET, POST } from './route';

const owner = { identity: { email: 'owner@example.test', role: 'OWNER' } };
const row = {
  waId: '919876543210',
  profileName: 'Test Contact',
  history: [{ role: 'user', content: 'Hi, can you call me?', at: new Date('2026-12-19T00:00:00.000Z') }],
  lastInboundAt: new Date('2026-12-19T00:00:00.000Z'),
  updatedAt: new Date('2026-12-19T00:00:00.000Z'),
  routingReason: 'intent_unclear'
};

beforeEach(() => {
  mocks.requireAdmin.mockResolvedValue(owner);
  mocks.connectDB.mockResolvedValue(undefined);
  mocks.find.mockImplementation((filter: Record<string, unknown>) => ({
    sort: () => ({
      limit: () => ({
        lean: async () => filter.routingStatus === 'PERSONAL' ? [] : [row]
      })
    })
  }));
  mocks.updateOne.mockResolvedValue({ matchedCount: 1 });
});

afterEach(() => vi.clearAllMocks());

describe('owner-only WhatsApp review queue', () => {
  it('returns only review metadata and the latest inbound message', async () => {
    const response = await GET(new Request('https://example.test/api/internal/whatsapp-review'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.items).toEqual([{
      waId: '919876543210',
      profileName: 'Test Contact',
      message: 'Hi, can you call me?',
      receivedAt: '2026-12-19T00:00:00.000Z',
      reason: 'intent_unclear'
    }]);
    expect(body.personalContacts).toEqual([]);
    expect(mocks.requireAdmin).toHaveBeenCalledWith(expect.any(Request), ['OWNER']);
  });

  it('lets the owner approve a reviewed contact as a customer', async () => {
    const response = await POST(new Request('https://example.test/api/internal/whatsapp-review', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ waId: '+91 98765 43210', action: 'approve' })
    }));
    expect(response.status).toBe(200);
    expect(mocks.updateOne).toHaveBeenCalledWith(
      { waId: '919876543210', routingStatus: 'REVIEW', reviewedAt: { $exists: false } },
      expect.objectContaining({ $set: expect.objectContaining({ routingStatus: 'CUSTOMER', stage: 'DISCOVERY' }) })
    );
  });

  it('lets the owner mark a reviewed contact as personal', async () => {
    const response = await POST(new Request('https://example.test/api/internal/whatsapp-review', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ waId: '919876543210', action: 'personal' })
    }));
    expect(response.status).toBe(200);
    expect(mocks.updateOne).toHaveBeenCalledWith(
      { waId: '919876543210', routingStatus: 'REVIEW', reviewedAt: { $exists: false } },
      expect.objectContaining({ $set: expect.objectContaining({ routingStatus: 'PERSONAL', stage: 'STOPPED' }) })
    );
  });

  it('lets the owner unmark a personal contact', async () => {
    const response = await POST(new Request('https://example.test/api/internal/whatsapp-review', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ waId: '919876543210', action: 'unmark_personal' })
    }));
    expect(response.status).toBe(200);
    expect(mocks.updateOne).toHaveBeenCalledWith(
      { waId: '919876543210', routingStatus: 'PERSONAL' },
      expect.objectContaining({ $set: expect.objectContaining({ routingStatus: 'REVIEW', stage: 'HANDOFF' }) })
    );
  });

  it('lets the owner dismiss a reviewed contact', async () => {
    const response = await POST(new Request('https://example.test/api/internal/whatsapp-review', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ waId: '919876543210', action: 'dismiss' })
    }));
    expect(response.status).toBe(200);
    expect(mocks.updateOne).toHaveBeenCalledWith(
      { waId: '919876543210', routingStatus: 'REVIEW', reviewedAt: { $exists: false } },
      expect.objectContaining({ $set: expect.objectContaining({ routingStatus: 'DISMISSED', stage: 'STOPPED' }) })
    );
  });

  it('rejects non-owner access and invalid actions', async () => {
    mocks.requireAdmin.mockResolvedValueOnce({ response: new Response('forbidden', { status: 403 }) });
    expect((await GET(new Request('https://example.test/api/internal/whatsapp-review'))).status).toBe(403);
    expect((await POST(new Request('https://example.test/api/internal/whatsapp-review', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ waId: '123', action: 'delete' })
    }))).status).toBe(400);
  });
});
