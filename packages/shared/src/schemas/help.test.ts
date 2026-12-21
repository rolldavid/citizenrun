import { describe, expect, it } from 'vitest';
import {
  HelpOfferViewSchema,
  ListHelpOffersQuerySchema,
  ListHelpOffersResponseSchema,
  OfferHelpResponseSchema,
  WithdrawHelpResponseSchema,
} from './help.ts';

const USER_ID = '0195d2c4-7a10-7c3e-9a51-2f4c8b6d1e07';
const CONVERSATION_ID = '0195d2c4-7a10-7c3e-9a51-2f4c8b6d1e08';

const VIEW = {
  user: {
    id: USER_ID,
    handle: 'fixture_user',
    name: null,
    avatar: null,
    claimedPerson: null,
    viewer: { following: false },
  },
  offeredAt: '2027-03-05T18:00:00.000Z',
  conversationId: null,
};

describe('help schemas', () => {
  it('a help offer view parses with a null conversation', () => {
    expect(HelpOfferViewSchema.parse(VIEW)).toEqual(VIEW);
    const withThread = { ...VIEW, conversationId: CONVERSATION_ID };
    expect(HelpOfferViewSchema.parse(withThread)).toEqual(withThread);
    // Every key is present: an unknown conversation is null, never missing.
    const missing = { user: VIEW.user, offeredAt: VIEW.offeredAt };
    expect(HelpOfferViewSchema.safeParse(missing).success).toBe(false);
    expect(ListHelpOffersResponseSchema.parse({ items: [VIEW], nextCursor: null })).toEqual({
      items: [VIEW],
      nextCursor: null,
    });
  });

  it('direction defaults to received and limit to 50', () => {
    expect(ListHelpOffersQuerySchema.parse({})).toEqual({ direction: 'received', limit: 50 });
    expect(ListHelpOffersQuerySchema.parse({ direction: 'made', limit: '10' })).toEqual({
      direction: 'made',
      limit: 10,
    });
  });

  it('limit 51 is refused', () => {
    expect(ListHelpOffersQuerySchema.safeParse({ limit: '51' }).success).toBe(false);
    expect(ListHelpOffersQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(ListHelpOffersQuerySchema.safeParse({ limit: '50' }).success).toBe(true);
  });

  it('an unknown direction is refused', () => {
    expect(ListHelpOffersQuerySchema.safeParse({ direction: 'all' }).success).toBe(false);
  });

  it('the offer answers carry their fixed state', () => {
    expect(OfferHelpResponseSchema.parse({ offered: true, conversationId: null })).toEqual({
      offered: true,
      conversationId: null,
    });
    expect(
      OfferHelpResponseSchema.safeParse({ offered: false, conversationId: null }).success,
    ).toBe(false);
    expect(WithdrawHelpResponseSchema.parse({ offered: false })).toEqual({ offered: false });
    expect(WithdrawHelpResponseSchema.safeParse({ offered: true }).success).toBe(false);
  });
});
