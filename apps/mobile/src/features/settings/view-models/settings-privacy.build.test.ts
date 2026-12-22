import type { UserProfile } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureUserProfile } from '@/lib/view-models/__fixtures__/social';

import { showAcceptsHelpFor } from './settings-privacy.build';

const NEITHER: UserProfile = fixtureUserProfile({ claimedPerson: null, running: [], isSelf: true });

describe('showAcceptsHelpFor', () => {
  it('showAcceptsHelpFor is false for null', () => {
    expect(showAcceptsHelpFor(null)).toBe(false);
  });

  it('showAcceptsHelpFor is true for a claimed user', () => {
    expect(
      showAcceptsHelpFor({
        ...NEITHER,
        claimedPerson: { id: '01890000-0000-7000-8000-0000000000f1', slug: 'dana-okafor' },
      }),
    ).toBe(true);
  });

  it('showAcceptsHelpFor is true with one public running entry', () => {
    expect(
      showAcceptsHelpFor({
        ...NEITHER,
        running: [
          {
            declarationId: '01890000-0000-7000-8000-0000000000f2',
            office: fixtureOfficeSummary(),
            filed: false,
          },
        ],
      }),
    ).toBe(true);
  });

  it('showAcceptsHelpFor is false with neither', () => {
    expect(showAcceptsHelpFor(NEITHER)).toBe(false);
  });
});
