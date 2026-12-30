import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { backgroundLines, personPartHeads } from '@citizenrun/shared/pages/person-parts';
import type { PersonPartHead } from '@citizenrun/shared/pages/person-parts';
import type { JSX } from 'react';
import { View } from 'react-native';

import type { PersonPartId, PersonSection } from '@/features/profile/view-models/person-parts';
import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { QuietRow } from '@/ui/components/quiet-row';

import { CandidacyTimeline } from './candidacy-timeline';
import { PersonOffices } from './person-offices';
import { PersonFunding, PersonRecord } from './person-sections';
import { PERSON_TEST_IDS } from './person-test-ids';
import { PersonWhere } from './person-where';
import type { PresentCtx } from './present-person';

export { openedBy } from '@/features/profile/view-models/person-parts';

/** One part of the page behind its row: its name, what it says in one line, and the part itself. */
export type PersonPart = Omit<PersonPartHead, 'href'> &
  (
    | { draw: () => JSX.Element }
    /** The part has a screen of its own, on a page that asks for help for the person (D-948). */
    | { href: string; testID: string }
  );

type PartsInput = {
  data: PersonReadyData;
  section: PersonSection | null;
  /** The record of a person whose office casts no votes was read, and holds something. */
  holdsRecord: boolean;
  /** The map of the place stands beside the page. */
  placeBeside: boolean;
  t: TFunction;
  ctx: PresentCtx;
};

function drawPart(id: PersonPartId, { data, t, ctx }: PartsInput): JSX.Element {
  switch (id) {
    case 'votes':
    case 'record':
      return <PersonRecord data={data} t={t} />;
    case 'money':
      return <PersonFunding data={data} t={t} />;
    case 'filings':
      return <CandidacyTimeline data={data} t={t} ctx={ctx} />;
    case 'offices':
      return <PersonOffices data={data} t={t} ctx={ctx} />;
    case 'background':
      return (
        <View testID={PERSON_TEST_IDS.about}>
          {backgroundLines(data, t, ctx.locale).map(({ kind, label, text }) => (
            <QuietRow
              key={kind}
              label={label}
              text={text}
              testID={`${PERSON_TEST_IDS.about}-${kind}`}
            />
          ))}
        </View>
      );
    case 'where':
      return <PersonWhere where={data.where} t={t} />;
    default:
      return assertNever(id);
  }
}

/** The parts of a person's page in their one order, each with what it draws once it is open. */
export function personParts(input: PartsInput): PersonPart[] {
  const { data, section, holdsRecord, placeBeside, t, ctx } = input;
  const { where } = data;
  const place =
    where === null || placeBeside
      ? null
      : { name: where.status === 'ready' ? where.map.district.name : (where.name ?? null) };
  return personPartHeads({ data, section, holdsRecord, where: place }, t, ctx).map(
    ({ href, ...head }) =>
      href === null
        ? { ...head, draw: () => drawPart(head.id, input) }
        : {
            ...head,
            href,
            testID:
              head.id === 'money' ? PERSON_TEST_IDS.fundingEntry : PERSON_TEST_IDS.recordEntry,
          },
  );
}
