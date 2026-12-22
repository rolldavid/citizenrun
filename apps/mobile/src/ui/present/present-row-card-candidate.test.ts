import { createI18n } from '@citizenrun/shared';
import type { CandidacyView, PersonSummary, TFunction } from '@citizenrun/shared';
import { isValidElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Avatar } from '@/ui/components/avatar';
import { OfficeTile } from '@/ui/components/office-tile';

import { FIXTURE_NOW, OFFICE_FIXTURES } from './office-summary.fixtures';
import { presentRowCard } from './present-row-card';
import { presentCandidateRowCard } from './present-row-card-candidate';

// The words are pure. The parts that draw a card's picture and an office's closing line load
// modules only a page or a phone can, and this project has neither; the presenters only name the
// avatar and the tile, and the words need none of them.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));
vi.mock('@/ui/components/avatar', () => ({ Avatar: (): null => null }));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: FIXTURE_NOW };

// Every person here is invented.
const LEE: PersonSummary = {
  id: '01890000-0000-7000-8000-000000001901',
  slug: 'fixture-candidate-lee',
  name: 'Fixture Candidate Lee',
  party: null,
  partyLabel: {
    kind: 'unknown',
    key: null,
    name: null,
    lines: [],
    sourceUrl: null,
    asOf: null,
    stale: false,
    conflict: false,
  },
  photo: null,
  photoCredit: null,
  claimed: false,
  rosterOnly: false,
  retiredAt: null,
  viewer: { following: false },
};

const OFFICE = OFFICE_FIXTURES.known;

/** A candidacy of Lee's for the fixture office, in the last status of its history unless one is given. */
function candidacyOf(
  history: readonly (readonly [CandidacyView['status'], string])[],
  over: Partial<CandidacyView> = {},
): CandidacyView {
  const statusHistory = history.map(([status, on]) => ({ status, on, sourceUrl: null }));
  return {
    id: '01890000-0000-7000-8000-000000001911',
    person: LEE,
    office: {
      id: OFFICE.id,
      slug: OFFICE.slug,
      title: OFFICE.title,
      state: OFFICE.state,
      jurisdictionName: OFFICE.jurisdiction.name,
      retiredAt: null,
    },
    electionId: '01890000-0000-7000-8000-000000001920',
    electionDate: '2027-04-06',
    electionKind: 'general',
    electionParty: null,
    party: null,
    partyLabel: LEE.partyLabel,
    status: statusHistory.at(-1)?.status ?? 'filed',
    statusHistory,
    filedOn: statusHistory[0]?.on ?? null,
    sourceUrl: null,
    campaignLinks: [],
    ...over,
  };
}

function linesOf(candidacy: CandidacyView): readonly string[] {
  return presentCandidateRowCard({ candidacy, office: OFFICE }, t, ctx).lines;
}

describe('presentCandidateRowCard', () => {
  it('draws a candidate as a person row card', () => {
    const candidacy = candidacyOf([['filed', '2027-03-02']]);
    const card = presentCandidateRowCard({ candidacy, office: OFFICE }, t, ctx);
    expect(card.kind).toBe('person');
    expect(card.title).toBe('Fixture Candidate Lee');
    expect(card.lines).toEqual(['County Treasurer', 'Filed Mar 2']);
    expect(card.href).toBe('/c/fixture-candidate-lee');
    expect(Object.keys(card)).not.toContain('testID');
    expect(card.unavailableText).toBeUndefined();
    // The leading element is the person's avatar, hidden beside the name; no photo draws the initials.
    expect(isValidElement(card.leading)).toBe(true);
    expect(card.leading.type).toBe(Avatar);
    expect(card.leading.props).toEqual({
      size: 'md',
      image: null,
      name: 'Fixture Candidate Lee',
      handle: null,
      decorative: true,
    });
  });

  it("leads with the person's photo where there is one", () => {
    const photo: NonNullable<PersonSummary['photo']> = {
      kind: 'image',
      key: 'people/fixture/lee.jpg',
      url: 'https://media.example/people/fixture/lee.jpg',
      width: 640,
      height: 640,
      blurhash: null,
      thumb: null,
      poster: null,
      durationMs: null,
    };
    const candidacy = candidacyOf([['filed', '2027-03-02']], {
      person: { ...LEE, photo },
    });
    const { leading } = presentCandidateRowCard({ candidacy, office: OFFICE }, t, ctx);
    expect(leading.props).toMatchObject({
      image: {
        key: 'people/fixture/lee.jpg',
        url: 'https://media.example/people/fixture/lee.jpg',
      },
    });
  });

  it('dates the current status from its history', () => {
    const candidacy = candidacyOf([
      ['filed', '2027-02-20'],
      ['qualified', '2027-03-01'],
    ]);
    expect(linesOf(candidacy)).toEqual(['County Treasurer', 'Qualified Mar 1']);
    // Of two entries with the status, the newer one, wherever it stands in the list.
    const twice = candidacyOf(
      [
        ['filed', '2027-03-09'],
        ['withdrawn', '2027-02-25'],
        ['filed', '2027-02-20'],
      ],
      { status: 'filed', filedOn: '2027-02-20' },
    );
    expect(linesOf(twice)[1]).toBe('Filed Mar 9');
    // A filed candidacy with no such entry takes the day it was filed.
    const bare = candidacyOf([], { status: 'filed', filedOn: '2027-03-02' });
    expect(linesOf(bare)[1]).toBe('Filed Mar 2');
  });

  it('words each status with its date as one sentence', () => {
    const worded = [
      ['committee_registered', 'Registered a committee Mar 2', 'Registered a campaign committee'],
      ['filed', 'Filed Mar 2', 'Filed'],
      ['qualified', 'Qualified Mar 2', 'Qualified'],
      ['on_ballot', 'On the ballot since Mar 2', 'On the ballot'],
      ['advanced', 'Advanced Mar 2', 'Advanced'],
    ] as const;
    for (const [status, dated, undated] of worded) {
      expect(linesOf(candidacyOf([[status, '2027-03-02']]))[1], status).toBe(dated);
      expect(linesOf(candidacyOf([], { status, filedOn: null }))[1], status).toBe(undated);
    }
    // The filing day dates a filing only: no other status borrows it.
    expect(linesOf(candidacyOf([], { status: 'qualified', filedOn: '2027-03-02' }))[1]).toBe(
      'Qualified',
    );
  });

  it('drops the date when none is known', () => {
    const candidacy = candidacyOf([], { status: 'filed', filedOn: null });
    expect(linesOf(candidacy)).toEqual(['County Treasurer', 'Filed']);
  });

  it('leaves the status line out for a status Explore never sends', () => {
    for (const status of ['won', 'lost', 'withdrawn', 'disqualified'] as const) {
      expect(linesOf(candidacyOf([[status, '2027-03-02']])), status).toEqual(['County Treasurer']);
    }
  });

  it('never shows a day count', () => {
    for (const line of linesOf(candidacyOf([['filed', '2027-03-02']]))) {
      expect(line).not.toMatch(/\d+ days?\b/);
    }
  });

  it('keeps the office form unchanged', () => {
    const card = presentRowCard(OFFICE, t, ctx);
    expect(card.kind).toBe('office');
    expect(card.leading.type).toBe(OfficeTile);
    expect(card.title).toBe('County Treasurer');
    expect(card.lines).toEqual([
      'Fixture Wren County, ZZ · pays $52,900 a year',
      'closes Fri, Nov 27',
    ]);
    expect(card.href).toBe(`/office/${OFFICE.slug}`);
  });
});
