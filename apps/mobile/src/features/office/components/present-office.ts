import { buildOfficeHeroModel, illustrationFor } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import { formatNumber } from '@citizenrun/shared';
import type { CandidacyView, Issue, OfficeDetail, TFunction } from '@citizenrun/shared';
import { deadlineDate } from '@citizenrun/shared/pages/filing-words';
import { words } from '@citizenrun/shared/pages/office-about';
import { holderWords } from '@citizenrun/shared/pages/office-holder';
import type { HolderWords } from '@citizenrun/shared/pages/office-holder';
import { electoralSaid } from '@citizenrun/shared/pages/office-parts';
import type { OfficeDetailId } from '@citizenrun/shared/pages/office-parts';
import { officePlaceLine } from '@citizenrun/shared/pages/office-top';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import type { DiscussSubject } from '@/lib/discuss-slot';
import type { PersonEntry } from '@/lib/view-models/common.types';
import { DEPTH_TEST_IDS, officeDepthOf } from '@/lib/view-models/depth';
import type { OfficeDepth, PartyFacts } from '@/lib/view-models/depth.types';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';
import type { ActionRowProps } from '@/ui/components/action-row';
import type { BigNumberProps } from '@/ui/components/big-number';
import type { PersonRowProps } from '@/ui/components/person-row';
import type { PillProps } from '@/ui/components/pill';
import {
  issueShortName,
  presentOfficeToggles,
  presentPersonRow,
  presentRunSlot,
} from '@/ui/present';

import { OFFICE_TEST_IDS } from './office-test-ids';

// SCR-office-slug: one presenter per block of the page. The page says the facts, and nothing about
// how sure they are, when they were checked or how they were gathered (D-1175). Each turns the
// office into the props its block lays out; none reads a clock, a hook or the screen. The depth
// facts (D-944) are read from the page's `depth`, which a presenter works out from the office where
// it is not given.

/** The blocks of the page an address can open or the page can move to. */
export type OfficeBlockId =
  | 'hero'
  | 'now'
  | 'notices'
  | 'about'
  | 'holders'
  | 'running'
  | 'lastBallot'
  | 'more'
  | OfficeDetailId;

// ---------------------------------------------------------------------------------------------------
// Block 1: the hero

/** The office as the sign-up prompt shows it: its title, its place and the day filing closes. */
export function presentSignUpSubject(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): SignUpSubject {
  const place = officePlaceLine(office, t);
  // The office's own day: null while its sources give two.
  const due = office.filingDeadline;
  const closes =
    due === null || office.filingStatus !== 'open'
      ? null
      : t('common:ui.closingPart.closes', {
          date: deadlineDate(due.date, due.timezone ?? office.jurisdiction.timezone, ctx),
        });
  return {
    kind: 'office',
    title: office.title,
    detail:
      place !== null && closes !== null ? t('office:lead.placeAndDate', { place, closes }) : place,
    illustration: illustrationFor(office.officeTypeId),
  };
}

export type HeroProps = {
  /** The lead issue behind its tile, or the office's level alone. */
  pill: PillProps;
  /** The office's title as written: the page's heading. */
  title: string;
  /** The place; none where it is not known. */
  lines: string[];
  illustrationId: string;
};

/** Block 1: the hero. What the office is and where, with its drawing, and nothing else. */
export function presentHero(office: OfficeDetail, t: TFunction, ctx: CardContext): HeroProps {
  // The top of the office's canvas says the same things, so its words are read from the same model.
  const model = buildOfficeHeroModel(
    { office, featuredPerson: office.featuredOfficeholder, lastResult: null },
    t,
    ctx,
    { stickerAllowed: false, photoHrefFor: () => null },
  );
  const place = officePlaceLine(office, t);
  return {
    pill: { label: model.kicker.label, issueId: model.kicker.issueId },
    title: office.title,
    lines: place === null ? [] : [place],
    illustrationId: model.illustrationId,
  };
}

/** The office as its discussion knows it: one for the office, however many seats it has. */
export function discussSubjectOf(office: OfficeDetail, t: TFunction): DiscussSubject {
  return {
    kind: 'office',
    id: office.id,
    slug: office.slug,
    name: office.title,
    place: officePlaceLine(office, t),
  };
}

// ---------------------------------------------------------------------------------------------------
// The pay

/** The name an issue is shown by: its short name, else the name it is stored with, else its id. */
export function issueName(issueId: string, issues: readonly Issue[], t: TFunction): string {
  return (
    issueShortName(issueId, t) ??
    issues.find((issue) => issue.id === issueId)?.name ??
    issueId.replaceAll('-', ' ')
  );
}

// ---------------------------------------------------------------------------------------------------
// Block 3b: how it is won

export type ElectoralProps = {
  number: BigNumberProps;
  /** The Vice President's line: elected on one ticket with the President. */
  jointTicket: { text: string; href: string | null } | null;
};

/** The office type of the Vice President, who is elected on the President's ticket. */
const VICE_PRESIDENT = 'us-vice-president';

/**
 * Block 3b: the electoral votes that win the office, of how many (D-943). Null for every office
 * that is not won by electoral votes. The Vice President's page says the two are elected on one
 * ticket, and links to the President where the office is sent.
 */
export function presentElectoral(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  depth: OfficeDepth = officeDepthOf(office),
): ElectoralProps | null {
  const { electoral } = depth;
  if (electoral === null) {
    return null;
  }
  const count = formatNumber(electoral.votesToWin, ctx.locale);
  const total = formatNumber(electoral.total, ctx.locale);
  const ticket = electoral.jointTicketWith;
  return {
    number: {
      value: words(count),
      label: t('office:electoral.ofTotal', { total }),
      size: 'display',
      itemKey: `office:${office.id}:electoral`,
      accessibilityLabel: electoralSaid(electoral, t, ctx),
      testID: DEPTH_TEST_IDS.officeElectoral,
    },
    jointTicket:
      office.officeTypeId === VICE_PRESIDENT
        ? {
            text: t('office:electoral.jointTicket'),
            href: ticket === null ? null : `/office/${ticket.slug}`,
          }
        : null,
  };
}

// ---------------------------------------------------------------------------------------------------
// Blocks 10 and 11: who holds it, and the board

export type HolderRow = {
  person: PersonRowProps;
  /** "Faces a retention vote on Nov 7, 2028."; null where the holder faces none. */
  retention: string | null;
  /** That the holder is not in the next race for the seat; null where nothing says so. */
  leaving: string | null;
};

/** Every holder has their words: the two lists are as long as each other. */
const NOTHING_SAID: HolderWords = { line: '', duty: null, leaving: null, retention: null };

/** Every holder as the same row, in the order sent. */
export function presentHolders(
  office: OfficeDetail,
  officeholders: OfficeReadyData['officeholders'],
  t: TFunction,
  ctx: CardContext,
  depth: OfficeDepth = officeDepthOf(office),
  roles: OfficeReadyData['roles'] = {},
): HolderRow[] {
  const said = holderWords(office, officeholders, depth, roles, t, ctx);
  return officeholders.map(({ holder, entry }, index): HolderRow => {
    const { line, duty, leaving, retention } = said[index] ?? NOTHING_SAID;
    const { person } = entry;
    const row: PersonRowProps = {
      image: person.photo === null ? null : { key: person.photo.key, url: person.photo.url },
      name: person.name,
      handle: null,
      tag: null,
      action: null,
      href: entry.href,
      testID: `${OFFICE_TEST_IDS.holder}-${holder.person.id}`,
      line,
      note: null,
    };
    return { person: duty === null ? row : { ...row, duty }, leaving, retention };
  });
}

// ---------------------------------------------------------------------------------------------------
// Who is running

export type RunningProps = {
  /** The number of people who filed or say they are running, for the section's head. */
  count: string;
  /** The people who filed, one row each in the order they were sent; every row has the same id. */
  rows: PersonRowProps[];
  showAll: { label: string; onPress: () => void; testID: string } | null;
  /** The people who say they are running, under their own head; null where nobody does. */
  declared: {
    head: string;
    rows: PersonRowProps[];
    showAll: { label: string; onPress: () => void; testID: string } | null;
  } | null;
};

/** The rows of the people who say they are running: plain person rows, marked as not verified. */
function presentDeclared(
  declaredRunners: OfficeReadyData['declaredRunners'],
  t: TFunction,
  ctx: CardContext,
): RunningProps['declared'] {
  if (declaredRunners.total === 0) {
    return null;
  }
  const { onShowAll } = declaredRunners;
  return {
    head: t('office:running.says'),
    rows: declaredRunners.entries.map(({ declaration, entry }, index) =>
      presentPersonRow(
        {
          kind: 'declaration',
          declaration,
          // The account's page, or the page of the person the account owns.
          href: entry.href,
          testID: `${OFFICE_TEST_IDS.declaredRunner}-${String(index)}`,
        },
        t,
        ctx,
      ),
    ),
    showAll:
      onShowAll === null
        ? null
        : {
            label: t('office:running.showAll', {
              count: formatNumber(declaredRunners.total, ctx.locale),
            }),
            onPress: onShowAll,
            testID: OFFICE_TEST_IDS.declaredShowAll,
          },
  };
}

/**
 * One filed candidate as C-PersonRow props. With `party`, the party as the race's ballot reads it
 * follows the status (D-944).
 */
export function presentCandidateRow(
  item: { candidacy: CandidacyView; entry: PersonEntry },
  t: TFunction,
  ctx: CardContext,
  party?: PartyFacts,
): PersonRowProps {
  return presentPersonRow(
    {
      kind: 'candidate',
      entry: item.entry,
      candidacy: item.candidacy,
      ...(party === undefined ? {} : { party }),
      testID: OFFICE_TEST_IDS.candidateRow,
    },
    t,
    ctx,
  );
}

/** The people who filed, then the people who say they are running. */
export function presentRunning(
  candidates: OfficeReadyData['candidates'],
  declaredRunners: OfficeReadyData['declaredRunners'],
  t: TFunction,
  ctx: CardContext,
  partyOf: (candidacy: CandidacyView) => PartyFacts | undefined = () => undefined,
): RunningProps {
  const count = formatNumber(candidates.total, ctx.locale);
  const { onShowAll } = candidates;
  return {
    count: formatNumber(candidates.total + declaredRunners.total, ctx.locale),
    rows: candidates.entries.map((item) =>
      presentCandidateRow(item, t, ctx, partyOf(item.candidacy)),
    ),
    showAll:
      onShowAll === null
        ? null
        : {
            label: t('office:running.showAll', { count }),
            onPress: onShowAll,
            testID: OFFICE_TEST_IDS.runningShowAll,
          },
    declared: presentDeclared(declaredRunners, t, ctx),
  };
}

// ---------------------------------------------------------------------------------------------------
// The actions, the action card and an error's sentence

/** The action row of the office, the same in the sticky bar and in the action card. */
export function presentActions(
  office: OfficeDetail,
  actions: OfficeReadyData['actions'],
  t: TFunction,
): Omit<Extract<ActionRowProps, { kind: 'office' }>, 'layout'> {
  return {
    kind: 'office',
    run: presentRunSlot(actions, t),
    ...presentOfficeToggles(office, actions),
    // Save stands with Share on the hero.
    onToggleBookmark: null,
    onRun: actions.onRun,
    itemKey: `office:${office.id}`,
    partTestIDs: {
      run: OFFICE_TEST_IDS.runButton,
      follow: OFFICE_TEST_IDS.followButton,
    },
    testID: OFFICE_TEST_IDS.actions,
  };
}
