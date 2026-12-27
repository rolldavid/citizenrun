import type { CardContext } from '@citizenrun/cards';
import { assertNever, formatDate } from '@citizenrun/shared';
import type { Issue, TFunction } from '@citizenrun/shared';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { WIN_TEST_IDS } from '@/lib/view-models/win';
import type {
  PositionView,
  SupportLink,
  SupportLinks,
  WinPartKey,
} from '@/lib/view-models/win.types';
import type { PositionSummaryProps } from '@/ui/components/position-summary';
import type { WinPathProps } from '@/ui/components/win-path';
import { issueShortName, presentPosition, presentWinPath, sourceDomain } from '@/ui/present';
import { recordSentences } from '@/ui/present/present-win';

import { OFFICE_TEST_IDS } from './office-test-ids';
import type { OfficePageActions } from './present-office';

// SCR-office-slug: "What it takes to win", the positions and campaign links of the people the page
// lists, and the holder's record in the Impact panel (D-943, D-945, D-948). Every sentence is the
// shared templates' or the catalog's, rendered from what the API sends; a model's words are passed
// on as sent. Nothing here ranks, tints or scores a person.

/** The most positions a person's row opens to; the rest are on the person's page. */
const POSITIONS_SHOWN = 3;

// ---------------------------------------------------------------------------------------------------
// Block 3c: what it takes to win

/**
 * Whether the money part names a committee by its kind. Those names stand in the funding catalog,
 * which loads on demand, so the block asks for it only when this holds.
 */
export function winNamesCommittees({ path }: OfficeReadyData['win']): boolean {
  return (
    path.money.status === 'known' &&
    path.money.holders.some((holder) => (holder.kinds?.committees.length ?? 0) > 0)
  );
}

/** The same facts with no committee in them, for the time before their names have loaded. */
function withoutCommittees(win: OfficeReadyData['win']): OfficeReadyData['win'] {
  const holders = win.path.money.holders.map((holder) =>
    holder.kinds === null ? holder : { ...holder, kinds: { ...holder.kinds, committees: [] } },
  );
  return { ...win, path: { ...win.path, money: { ...win.path.money, holders } } };
}

/**
 * The block's card: the headline, then the parts the API sends, each one sentence with its detail
 * one press down. Null for an office with no part to draw: every part switched off is no block.
 * `committeesNamed` is false until the names of the committees' kinds have loaded: their sentence
 * waits for them, and so does a money part that says nothing else.
 */
export function presentWin(
  data: Pick<OfficeReadyData, 'win' | 'onOpenSource'>,
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'proofBind'>,
  committeesNamed = true,
  /** Whether the filing section states the deadline: the way onto the ballot is then said there. */
  filingSaid = false,
): WinPathProps | null {
  // A part nobody knows is named in the page's last card, so this card holds the known ones.
  const win = { ...data.win, parts: data.win.parts.filter((part) => part.state === 'known') };
  if (win.parts.length === 0) {
    return null;
  }
  const partTestIDs: NonNullable<WinPathProps['partTestIDs']> = {};
  for (const part of win.parts) {
    partTestIDs[part.key] = `${WIN_TEST_IDS.officeWinPart}-${part.key}`;
  }
  const bind = {
    title: t('office:section.win'),
    openPart: win.openPart,
    onTogglePart: win.onTogglePart,
    onOpenLink: data.onOpenSource,
    // The card shows a footing in a sheet of its own, so a report is not started from it: the
    // page's report sheet would open over that one.
    proof: { ...page.proofBind(null), onReport: null },
    testID: WIN_TEST_IDS.officeWinPath,
  };
  // The part said in Filing is worded with the rest, so its sentence is not left in the headline.
  const drawn = (part: { key: WinPartKey }): boolean => !(filingSaid && part.key === 'ballot');
  const whole = presentWinPath(win, t, ctx, bind);
  const card = { ...whole, parts: whole.parts.filter(drawn) };
  if (card.parts.length === 0) {
    return null;
  }
  if (committeesNamed) {
    return { ...card, partTestIDs };
  }
  // The headline names no committee, so it stands as it is.
  const { parts } = presentWinPath(withoutCommittees(win), t, ctx, bind);
  return {
    ...card,
    parts: parts
      .filter(drawn)
      .filter((part) => part.key !== 'money' || part.summary !== null),
    partTestIDs,
  };
}

// ---------------------------------------------------------------------------------------------------
// Blocks 10 and 15: a person's positions and the ways to help

type SupportKind = keyof SupportLinks;

export type SupportProps = {
  /** "Ways to help", where the opened area also holds positions; null where the control says it. */
  head: string | null;
  /** The campaign's own pages, in one order for every candidate: site, donations, volunteering. */
  links: readonly { key: SupportKind; label: string; url: string; host: string; testID: string }[];
  /** Where the links were read and when; a source with a page to open opens it. */
  sources: readonly { text: string; onPress: (() => void) | null; testID: string }[];
  testID: string;
};

export type PersonDepthProps = {
  /** The control under the person's row that opens their positions and links. */
  control: { label: string; open: boolean; onPress: () => void; testID: string };
  /** "On your issues", where the opened area also holds links; null where the control says it. */
  positionsHead: string | null;
  /** At most three, the viewer's starred issues first. */
  positions: readonly PositionSummaryProps[];
  /** The way to the rest, on the person's page; null when every position is shown. */
  allPositions: { label: string; href: string; testID: string } | null;
  support: SupportProps | null;
};

export type PersonDepthInput = {
  /** The row's place among the holders and then the candidates of the page, from 0. */
  index: number;
  person: { id: string; name: string };
  /** The person's page; null for a person who has none. */
  href: string | null;
  /** The person's positions on the viewer's issues; none for a person with nothing to summarize. */
  positions: readonly PositionView[] | undefined;
  /** A candidate's campaign links; none for a holder's row and for a campaign that publishes none. */
  support: SupportLinks | undefined;
  issues: readonly Issue[];
};

export type PersonDepthBind = {
  /** The person whose row is open; one at a time. */
  openPerson: string | null;
  onTogglePerson: (personId: string) => void;
  /** The issue whose quotes are open in the open row. */
  openQuotes: string | null;
  onToggleQuotes: (issueId: string) => void;
  onOpenLink: (url: string) => void;
};

/** One order for every candidate: the site, then donations, then volunteering. */
const SUPPORT_ORDER: readonly SupportKind[] = ['site', 'donate', 'volunteer'];

function supportLabel(kind: SupportKind, t: TFunction): string {
  switch (kind) {
    case 'site':
      return t('office:support.site');
    case 'donate':
      return t('office:support.donate');
    case 'volunteer':
      return t('office:support.volunteer');
    default:
      return assertNever(kind);
  }
}

/** Where a campaign's links were read: on its own site, or on an official filing or list. */
function supportSources(
  shown: readonly SupportLink[],
  t: TFunction,
  ctx: CardContext,
  onOpenLink: (url: string) => void,
  testID: string,
): SupportProps['sources'] {
  // One line per page the links were read on, dated by the oldest check of that page.
  const pages = new Map<string, { own: boolean; day: string }>();
  for (const link of shown) {
    const day = link.checkedAt.slice(0, 10);
    const known = pages.get(link.sourceUrl);
    if (known === undefined) {
      pages.set(link.sourceUrl, { own: link.sourceKind === 'campaign_site', day });
    } else if (day < known.day) {
      known.day = day;
    }
  }
  return [...pages].map(([sourceUrl, { own, day }], index) => {
    const date = formatDate(day, ctx.locale, 'medium');
    return {
      text: own ? t('office:support.source', { date }) : t('office:support.sourceFiling', { date }),
      onPress:
        sourceDomain(sourceUrl) === null
          ? null
          : () => {
              onOpenLink(sourceUrl);
            },
      testID: `${testID}-source-${String(index + 1)}`,
    };
  });
}

function presentSupport(
  links: SupportLinks,
  head: string | null,
  t: TFunction,
  ctx: CardContext,
  onOpenLink: (url: string) => void,
  testID: string,
): SupportProps | null {
  const shown: SupportLink[] = [];
  const rows: SupportProps['links'][number][] = [];
  for (const key of SUPPORT_ORDER) {
    const link = links[key];
    if (link !== null) {
      shown.push(link);
      rows.push({
        key,
        label: supportLabel(key, t),
        url: link.url,
        host: link.host,
        testID: `${testID}-${key}`,
      });
    }
  }
  if (rows.length === 0) {
    return null;
  }
  return { head, links: rows, sources: supportSources(shown, t, ctx, onOpenLink, testID), testID };
}

/**
 * What a holder's or a candidate's row opens to: their positions on the viewer's issues, one
 * sentence each with its basis, and for a candidate the campaign's own links with where they were
 * read. Every person with either gets the same control and the same layout, holder or challenger;
 * null for a person with neither, whose row has no control.
 */
export function presentPersonDepth(
  input: PersonDepthInput,
  t: TFunction,
  ctx: CardContext,
  bind: PersonDepthBind,
): PersonDepthProps | null {
  const { person, index } = input;
  const row = String(index);
  const views = input.positions ?? [];
  const hasPositions = views.length > 0;
  const supportID = `${WIN_TEST_IDS.officeSupport}-${row}`;
  const support =
    input.support === undefined
      ? null
      : presentSupport(
          input.support,
          hasPositions ? t('office:support.title') : null,
          t,
          ctx,
          bind.onOpenLink,
          supportID,
        );
  if (!hasPositions && support === null) {
    return null;
  }
  const open = bind.openPerson === person.id;
  let label = t('office:person.open');
  if (support === null) {
    label = t('office:person.positions');
  } else if (!hasPositions) {
    label = t('office:support.title');
  }
  const positions = views.slice(0, POSITIONS_SHOWN).map((view) => {
    const name =
      issueShortName(view.issueId, t) ??
      input.issues.find((issue) => issue.id === view.issueId)?.name ??
      null;
    return presentPosition(
      view,
      name === null ? null : { name },
      t,
      { ...ctx, personName: person.name },
      {
        open: open && bind.openQuotes === view.issueId,
        onToggle: () => {
          bind.onToggleQuotes(view.issueId);
        },
        onOpenLink: bind.onOpenLink,
        testID: `${WIN_TEST_IDS.officePosition}-${row}-${view.issueId}`,
      },
    );
  });
  return {
    control: {
      label,
      open,
      onPress: () => {
        bind.onTogglePerson(person.id);
      },
      testID: `${WIN_TEST_IDS.officePersonOpen}-${row}`,
    },
    positionsHead: hasPositions && support !== null ? t('office:person.positions') : null,
    positions,
    allPositions:
      views.length > POSITIONS_SHOWN && input.href !== null
        ? {
            label: t('office:person.allPositions'),
            href: input.href,
            testID: `${WIN_TEST_IDS.officePosition}-${row}-all`,
          }
        : null,
    support,
  };
}

// ---------------------------------------------------------------------------------------------------
// Block 13: the holder's record in the Impact panel

export type HolderRecordProps = {
  /** "The holder's record:" */
  lead: string;
  /** One sentence per issue of the viewer the holder has a record on, each a link to that record. */
  items: readonly { key: string; text: string; href: string; testID: string }[];
};

/**
 * The holder's record on each of the viewer's issues, as the win path's record part words it: the
 * first sentence of each issue, linked to the record it counts. Null while the record does not
 * show, and when no issue has a sentence.
 */
export function presentHolderRecord(
  win: Pick<OfficeReadyData['win'], 'holderRecord' | 'path'>,
  t: TFunction,
  ctx: CardContext,
): HolderRecordProps | null {
  if (win.holderRecord === null) {
    return null;
  }
  const { name } = win.path.record;
  const items: HolderRecordProps['items'][number][] = [];
  for (const topic of win.holderRecord) {
    const [text] = recordSentences(name, topic, t, ctx.locale);
    if (text !== undefined) {
      items.push({
        key: topic.issueId,
        text,
        href: topic.votesHref,
        testID: `${OFFICE_TEST_IDS.impactRecord}-${topic.issueId}`,
      });
    }
  }
  return items.length === 0 ? null : { lead: t('office:impact.holderRecord'), items };
}
