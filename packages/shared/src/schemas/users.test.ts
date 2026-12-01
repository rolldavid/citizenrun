import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { UserSummarySchema } from './users.ts';
import { userSummaryFixture, userSummaryWithAvatarFixture } from './civic.fixtures.ts';

describe('UserSummary', () => {
  it('user summary', () => {
    expect(UserSummarySchema.parse(userSummaryFixture)).toEqual(userSummaryFixture);
    expect(userSummaryFixture.avatar).toBeNull();
    expect(userSummaryFixture.claimedPerson).toBeNull();
    expect(UserSummarySchema.parse(userSummaryWithAvatarFixture)).toEqual(
      userSummaryWithAvatarFixture,
    );
  });

  it('every key is present and the email is never kept', () => {
    const withoutViewer = Object.fromEntries(
      Object.entries(userSummaryFixture).filter(([key]) => key !== 'viewer'),
    );
    expect(UserSummarySchema.safeParse(withoutViewer).success).toBe(false);
    const parsed = UserSummarySchema.parse({ ...userSummaryFixture, email: 'x@example.test' });
    expect(Object.keys(parsed)).not.toContain('email');
    expect(z.globalRegistry.get(UserSummarySchema)?.id).toBe('UserSummary');
  });
});
