import { createI18n } from '@citizenrun/shared';
import type { FieldMeta, TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import type { PartyFacts } from '@/lib/view-models/depth.types';

import { presentPartyFacts, presentPartyProof, presentPartyTags } from './present-party';
import type { PartyTagsInput } from './present-party';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

const NO_INPUT: PartyTagsInput = { party: null, fusion: [], conflict: null, partisan: null };

function tagsOf(over: Partial<PartyTagsInput>) {
  return presentPartyTags({ ...NO_INPUT, ...over }, t);
}

// Every source here is invented.
const RESULTS = 'https://elections.wrencounty.example/results-2024';
const ROLL = 'https://voters.zz.example/officials';

const META: FieldMeta = {
  sourceUrl: RESULTS,
  quote: 'Ben Holloway (Democratic)',
  confidence: 'medium',
  checkedAt: '2026-11-09T15:00:00.000Z',
  ruleCitation: null,
  asOf: '2026-11-09',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

const FACTS: PartyFacts = {
  party: 'democratic',
  fusion: [],
  partisan: true,
  proof: null,
  disputed: false,
  sourceUrl: null,
};

const BIND = { onReport: null, onClose: (): void => undefined };

describe('presentPartyTags', () => {
  it('nonpartisan seat', () => {
    // The seat's ballot is read, not the person: the party is never shown against it.
    expect(tagsOf({ partisan: false, party: 'democratic' })).toEqual({
      tags: [{ text: 'Nonpartisan', variant: 'neutral' }],
      note: null,
    });
    // A conflict over the party changes nothing on a nonpartisan ballot.
    expect(
      tagsOf({ partisan: false, conflict: [{ party: 'democratic' }, { party: 'green' }] }),
    ).toEqual({ tags: [{ text: 'Nonpartisan', variant: 'neutral' }], note: null });
  });

  it('one party', () => {
    expect(tagsOf({ party: 'republican', partisan: true })).toEqual({
      tags: [{ text: 'Republican', variant: 'neutral' }],
      note: null,
    });
    // A party is known and nothing says how the ballot reads: the party is still a fact of the person.
    expect(tagsOf({ party: 'green', partisan: null }).tags).toEqual([
      { text: 'Green', variant: 'neutral' },
    ]);
  });

  it('fusion', () => {
    // The main party, then each other line in the order sent, in one tag.
    expect(tagsOf({ party: 'democratic', fusion: ['working_families'], partisan: true })).toEqual({
      tags: [{ text: 'Democratic, Working families', variant: 'neutral' }],
      note: null,
    });
    expect(
      tagsOf({ party: 'republican', fusion: ['libertarian', 'independent'], partisan: true }).tags,
    ).toEqual([{ text: 'Republican, Libertarian, Independent', variant: 'neutral' }]);
    // The main party named again among the lines is said once.
    expect(tagsOf({ party: 'democratic', fusion: ['democratic'], partisan: true }).tags).toEqual([
      { text: 'Democratic', variant: 'neutral' },
    ]);
  });

  it('sources differ', () => {
    const shown = tagsOf({
      party: 'democratic',
      conflict: [{ party: 'democratic' }, { party: 'independent' }],
      partisan: true,
    });
    // One neutral tag for each party named, in the order sent: never the unknown tag, never one picked.
    expect(shown.tags).toEqual([
      { text: 'Democratic', variant: 'neutral' },
      { text: 'Independent', variant: 'neutral' },
    ]);
    expect(shown.note).toBe('Sources differ on party.');
    // A party two sources agree on is one tag.
    expect(
      tagsOf({
        conflict: [{ party: 'green' }, { party: 'democratic' }, { party: 'green' }],
        partisan: true,
      }).tags,
    ).toEqual([
      { text: 'Green', variant: 'neutral' },
      { text: 'Democratic', variant: 'neutral' },
    ]);
  });

  it('a conflict with no party', () => {
    expect(
      tagsOf({ conflict: [{ party: 'democratic' }, { party: null }], partisan: true }),
    ).toEqual({
      tags: [
        { text: 'Democratic', variant: 'neutral' },
        { text: 'No party listed', variant: 'neutral' },
      ],
      note: 'Sources differ on party.',
    });
  });

  it('unknown in a partisan seat', () => {
    // Said once: the dashed tag, and no note saying it again.
    expect(tagsOf({ party: null, partisan: true })).toEqual({
      tags: [{ text: 'Party not known yet', variant: 'unknown' }],
      note: null,
    });
  });

  it('nothing said', () => {
    expect(tagsOf({ party: null, partisan: null })).toEqual({ tags: [], note: null });
    // An empty list of claims is no conflict.
    expect(tagsOf({ party: null, partisan: null, conflict: [] })).toEqual({ tags: [], note: null });
  });

  it('minor party', () => {
    // A key the catalog has no word for is stored data, shown in its own words with a first capital.
    expect(tagsOf({ party: 'zz_harvest_party', partisan: true }).tags).toEqual([
      { text: 'Zz harvest party', variant: 'neutral' },
    ]);
  });
});

describe('presentPartyFacts', () => {
  it('reads the facts of a page', () => {
    expect(presentPartyFacts(FACTS, t)).toEqual({
      tags: [{ text: 'Democratic', variant: 'neutral' }],
      note: null,
    });
    expect(presentPartyFacts({ ...FACTS, partisan: false }, t).tags).toEqual([
      { text: 'Nonpartisan', variant: 'neutral' },
    ]);
    expect(presentPartyFacts({ ...FACTS, fusion: ['working_families'] }, t).tags).toEqual([
      { text: 'Democratic, Working families', variant: 'neutral' },
    ]);
    expect(presentPartyFacts({ ...FACTS, party: null }, t).tags).toEqual([
      { text: 'Party not known yet', variant: 'unknown' },
    ]);
  });

  it('where sources differ, the party shown comes first and every other source after it', () => {
    const disputed: PartyFacts = {
      ...FACTS,
      disputed: true,
      proof: {
        meta: META,
        derivedFrom: null,
        cadence: null,
        conflict: [
          { value: 'independent', sourceUrl: ROLL, checkedAt: '2026-10-12T15:00:00.000Z' },
        ],
        asOf: '2026-11-09',
        stale: false,
      },
    };
    expect(presentPartyFacts(disputed, t)).toEqual({
      tags: [
        { text: 'Democratic', variant: 'neutral' },
        { text: 'Independent', variant: 'neutral' },
      ],
      note: 'Sources differ on party.',
    });
    // The sources are known to differ and what the other says is not sent: the note still says so.
    expect(presentPartyFacts({ ...FACTS, disputed: true }, t)).toEqual({
      tags: [{ text: 'Democratic', variant: 'neutral' }],
      note: 'Sources differ on party.',
    });
  });
});

describe('presentPartyProof', () => {
  it('names each source with the party it gives', () => {
    const shown = presentPartyProof(
      'Party',
      {
        ...FACTS,
        disputed: true,
        proof: {
          meta: META,
          derivedFrom: null,
          cadence: null,
          conflict: [
            { value: 'independent', sourceUrl: ROLL, checkedAt: '2026-10-12T15:00:00.000Z' },
          ],
          asOf: '2026-11-09',
          stale: false,
        },
      },
      t,
      ctx,
      BIND,
    );
    expect(shown?.label).toBe('Party');
    expect(shown?.value).toBe('Democratic and Independent');
    expect(shown?.sources).toEqual([
      {
        publisher: 'elections.wrencounty.example',
        url: RESULTS,
        quote: 'Ben Holloway (Democratic)',
        checked: 'Checked Nov 9, 2026',
        // What this source says, not the list of every party named.
        value: 'Democratic',
      },
      {
        publisher: 'voters.zz.example',
        url: ROLL,
        quote: null,
        checked: 'Checked Oct 12, 2026',
        // The other source's party as a word, not as the key it is stored under.
        value: 'Independent',
      },
    ]);
    expect(shown?.disputed).toBe('These sources disagree. We show both until one is corrected.');
  });

  it("a seat's label gives one source and no confidence", () => {
    const shown = presentPartyProof(
      'Party',
      {
        ...FACTS,
        sourceUrl: RESULTS,
        proof: {
          meta: null,
          derivedFrom: null,
          cadence: null,
          conflict: null,
          asOf: '2026-11-09',
          stale: false,
        },
      },
      t,
      ctx,
      BIND,
    );
    expect(shown?.sources).toEqual([
      {
        publisher: 'elections.wrencounty.example',
        url: RESULTS,
        quote: null,
        checked: 'Checked Nov 9, 2026',
        value: null,
      },
    ]);
    // Nothing states how sure the label is, so nothing is said of it.
    expect(shown?.confidence).toBeNull();
  });

  it('no proof, or no tag, gives none', () => {
    expect(presentPartyProof('Party', FACTS, t, ctx, BIND)).toBeNull();
    expect(
      presentPartyProof('Party', { ...FACTS, party: null, partisan: null }, t, ctx, BIND),
    ).toBeNull();
    // A label that names no place the party was read has nothing to show.
    expect(
      presentPartyProof(
        'Party',
        {
          ...FACTS,
          proof: {
            meta: null,
            derivedFrom: null,
            cadence: null,
            conflict: null,
            asOf: '2026-11-09',
            stale: false,
          },
        },
        t,
        ctx,
        BIND,
      ),
    ).toBeNull();
  });
});
