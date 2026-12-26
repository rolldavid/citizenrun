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
  const filedOn = over.filedOn === undefined ? (history[0]?.[1] ?? null) : over.filedOn;
  const statusHistory = history.map(([status, on], index) => ({
    status,
    on,
    // As the server says it: the list states the day of the filing it is seen with, and no other.
    dayKnown:
      index === 0 && on === filedOn && (status === 'filed' || status === 'committee_registered'),
    sourceUrl: null,
  }));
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
    filedOn,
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

  it('dates a filing by the day it was filed', () => {
    const candidacy = candidacyOf([['filed', '2027-03-02']]);
    expect(linesOf(candidacy)).toEqual(['County Treasurer', 'Filed Mar 2']);
    const bare = candidacyOf([], { status: 'filed', filedOn: '2027-03-02' });
    expect(linesOf(bare)[1]).toBe('Filed Mar 2');
    // Filed again after a withdrawal: the day of the filing, never the day the list was read.
    const again = candidacyOf([
      ['filed', '2027-02-20'],
      ['withdrawn', '2027-03-09'],
      ['filed', '2027-03-20'],
    ]);
    expect(linesOf(again)[1]).toBe('Filed Feb 20');
  });

  it('says a status alone where its day is only the day the list was read', () => {
    const candidacy = candidacyOf([
      ['filed', '2027-02-20'],
      ['qualified', '2027-03-01'],
    ]);
    expect(linesOf(candidacy)).toEqual(['County Treasurer', 'Qualified']);
    // Filed, by a list that names no day.
    expect(linesOf(candidacyOf([['filed', '2027-03-02']], { filedOn: null }))[1]).toBe('Filed');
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
      const known = { status, on: '2027-03-02', dayKnown: true, sourceUrl: null };
      expect(linesOf(candidacyOf([[status, known.on]], { statusHistory: [known] }))[1]).toBe(dated);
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
