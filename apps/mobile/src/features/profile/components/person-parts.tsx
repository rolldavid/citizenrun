import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';

import {
  PERSON_SECTION_PARTS,
  hasMoney,
  hasVotes,
  opensOnPage,
} from '@/features/profile/view-models/person-parts';
import type { PersonPartId, PersonSection } from '@/features/profile/view-models/person-parts';
import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { QuietRow } from '@/ui/components/quiet-row';
import { joinDots } from '@/ui/present/present-over-time';

import { CandidacyTimeline } from './candidacy-timeline';
import { PersonOffices } from './person-offices';
import { PersonFunding, PersonRecord } from './person-sections';
import { PERSON_TEST_IDS } from './person-test-ids';
import { PersonWhere } from './person-where';
import { backgroundLines, filingsLine, moneyLine, officesLine, votesLine } from './present-parts';
import type { PresentCtx } from './present-person';

/** One part of the page behind its row: its name, what it says in one line, and the part itself. */
export type PersonPart = {
  id: PersonPartId;
  title: string;
  /** Null for a part that says nothing shorter than itself. */
  line: string | null;
} & (
  | { draw: () => JSX.Element }
  /** The part has a screen of its own, on a page that asks for help for the person (D-948). */
  | { href: string; testID: string }
);

/** The parts an address opens on this page; none where the section is not on it. */
export function openedBy(
  data: PersonReadyData,
  section: PersonSection | null,
): readonly PersonPartId[] {
  return section === null || !opensOnPage(data, section) ? [] : PERSON_SECTION_PARTS[section];
}

/**
 * The parts of a person's page, in their one order: votes, money, filings, the offices held, the
 * record of an office that casts no votes, what else is known, and where the office is. A part with
 * nothing in it has no row, and nothing says that it is missing. The part an address names is there
 * whatever it holds: it says so itself.
 */
export function personParts(input: {
  data: PersonReadyData;
  section: PersonSection | null;
  /** The record of a person whose office casts no votes was read, and holds something. */
  holdsRecord: boolean;
  /** The map of the place stands beside the page. */
  placeBeside: boolean;
  t: TFunction;
  ctx: PresentCtx;
}): PersonPart[] {
  const { data, section, holdsRecord, placeBeside, t, ctx } = input;
  const { record, funding, person, where } = data;
  const asked = openedBy(data, section);
  const parts: PersonPart[] = [];
  const votesPart = hasVotes(data);
  if (record !== null && (record.section === null ? data.soliciting : votesPart)) {
    const title = votesPart ? t('profile:person.votes') : t('profile:person.onRecord');
    const id = votesPart ? ('votes' as const) : ('record' as const);
    parts.push(
      record.section === null
        ? { id, title, line: null, href: record.href, testID: PERSON_TEST_IDS.recordEntry }
        : {
            id,
            title,
            line: votesLine(data, t),
            draw: () => <PersonRecord data={data} t={t} />,
          },
    );
  }
  if (
    funding !== null &&
    (hasMoney(data) || asked.includes('money')) &&
    (funding.section !== null || data.soliciting)
  ) {
    const title = t('profile:person.money');
    parts.push(
      funding.section === null
        ? {
            id: 'money',
            title,
            line: null,
            href: funding.href,
            testID: PERSON_TEST_IDS.fundingEntry,
          }
        : {
            id: 'money',
            title,
            line: moneyLine(data, t, ctx),
            draw: () => <PersonFunding data={data} t={t} />,
          },
    );
  }
  if (person.candidacies.length > 0) {
    parts.push({
      id: 'filings',
      title: t('profile:person.tabFilings'),
      line: filingsLine(data, t, ctx),
      draw: () => <CandidacyTimeline data={data} t={t} ctx={ctx} />,
    });
  }
  const offices = officesLine(data, t, ctx);
  if (offices !== null) {
    parts.push({
      id: 'offices',
      title: t('profile:person.seats'),
      line: offices,
      draw: () => <PersonOffices data={data} t={t} ctx={ctx} />,
    });
  }
  // An office that casts no votes: what is on file of the person there, once it is known to be something.
  if (
    record !== null &&
    record.section !== null &&
    !votesPart &&
    (holdsRecord || asked.includes('record'))
  ) {
    parts.push({
      id: 'record',
      title: t('profile:person.onRecord'),
      line: null,
      draw: () => <PersonRecord data={data} t={t} />,
    });
  }
  const background = backgroundLines(data, t, ctx.locale);
  if (background.length > 0) {
    parts.push({
      id: 'background',
      title: t('profile:person.background'),
      line: joinDots(
        background.map(({ label }) => label),
        t,
      ),
      draw: () => (
        <View testID={PERSON_TEST_IDS.about}>
          {background.map(({ kind, label, text, testID }) => (
            <QuietRow key={kind} label={label} text={text} testID={testID} />
          ))}
        </View>
      ),
    });
  }
  if (where !== null && !placeBeside) {
    parts.push({
      id: 'where',
      title: t('office:section.whereOffice'),
      line: where.status === 'ready' ? where.map.district.name : null,
      draw: () => <PersonWhere where={where} t={t} />,
    });
  }
  return parts;
}
