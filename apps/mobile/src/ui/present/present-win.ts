import { assertNever, formatDate } from '@citizenrun/shared';
import type { TFunction, WinPath, WinRecordTopic } from '@citizenrun/shared';
import { winLineText, winPathSentences } from '@citizenrun/shared/win-path';
import type { WinPathText } from '@citizenrun/shared/win-path';
import type { CardContext } from '@citizenrun/cards';

import type {
  WinFacts,
  WinLineView,
  WinPartKey,
  WinPartView,
  WinSource,
} from '@/lib/view-models/win.types';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import type { WinPathProps } from '@/ui/components/win-path';

import { presentFactMark, presentFieldProof } from './present-field-proof';
import type { FieldProofBind } from './present-field-proof';
import { sourceDomain } from './present-sources';

// "What it takes to win" as C-WinPath draws it (D-943, D-948). Every sentence is L-win-path's: the
// shared templates render the facts the API sends, and nothing here words a value of its own.

type WinPart = WinPathProps['parts'][number];

/** What the block's sentences are rendered with. */
export type WinContext = CardContext & {
  /** A donor category's name by its code; a category with no name is left out of its sentence. */
  industryNames?: ReadonlyMap<string, string>;
};

/** What a page binds the block to. */
export type WinPathBind = {
  /** The block's head: "What it takes to win". */
  title: string;
  /** The part whose detail is open; null when none is. */
  openPart: WinPartKey | null;
  onTogglePart: (key: WinPartKey) => void;
  onOpenLink: (url: string) => void;
  /** How a part's proof sheet closes, and how a mistake in it is reported. */
  proof: FieldProofBind;
  testID: string;
};

/** The win path with only its record part, so L-win-path renders that part's sentences alone. */
function recordOnly(name: string | null, topic: WinRecordTopic): WinPath {
  const none = { sourceUrl: null, checkedAt: null };
  return {
    result: {
      status: 'not_shown',
      general: null,
      retention: null,
      turnout: null,
      conflict: false,
      checkUrl: null,
    },
    votes: {
      status: 'not_shown',
      votesToWin: null,
      votesLow: null,
      votesHigh: null,
      estimated: null,
      basis: null,
      ease: null,
      easeConfidence: null,
      decidedIn: null,
      openSeat: null,
      electionDate: null,
      electionKind: null,
      proof: none,
      checkUrl: null,
    },
    money: { status: 'not_shown', holders: [], benchmark: null, checkUrl: null },
    record: {
      status: 'known',
      personId: null,
      name,
      topics: [topic],
      recordHref: null,
      checkUrl: null,
    },
    ballot: {
      status: 'not_shown',
      electionDate: null,
      electionKind: null,
      deadline: null,
      filingStatus: 'dates_not_known',
      feeCents: null,
      signatures: null,
      whereToFile: null,
      conflict: false,
      proof: none,
      runPlanHref: null,
      obligations: [],
      support: [],
      checkUrl: null,
    },
  };
}

/**
 * L-win-path's record sentences for one person on one topic, as the block's record part reads
 * them: how many items are listed (with a name to say it of), the newest ones, and the person's
 * own words.
 */
export function recordSentences(
  name: string | null,
  topic: WinRecordTopic,
  t: TFunction,
  locale: string,
): string[] {
  return winPathSentences(
    recordOnly(name, topic),
    { seats: 1, seatsKnown: true, title: '' },
    t,
    locale,
  ).record;
}

/** The eyebrow of a part, in sentence case: the eyebrow role sets the capitals. */
function labelOf(key: WinPartKey, t: TFunction): string {
  switch (key) {
    case 'last_result':
      return t('office:win.label.lastResult');
    case 'votes_to_win':
      return t('office:win.label.votesToWin');
    case 'money':
      return t('office:win.label.money');
    case 'record':
      return t('office:win.label.record');
    case 'ballot':
      return t('office:win.label.ballot');
    default:
      return assertNever(key);
  }
}

function sentencesOf(key: WinPartKey, text: WinPathText): readonly string[] {
  switch (key) {
    case 'last_result':
      return text.result;
    case 'votes_to_win':
      return text.votes;
    case 'money':
      return text.money;
    case 'record':
      return text.record;
    case 'ballot':
      return text.ballot;
    default:
      return assertNever(key);
  }
}

/**
 * The proof of a sentence that carries a source and the time it was read, and no more: the page's
 * host and the day it was checked. Null where either is missing, or the page is not https.
 */
function sourceProof(
  label: string,
  value: string,
  source: WinSource | null,
  t: TFunction,
  ctx: CardContext,
  bind: FieldProofBind,
): FieldProofProps | null {
  if (source === null || source.checkedAt === null) {
    return null;
  }
  const host = sourceDomain(source.sourceUrl);
  if (host === null || Number.isNaN(Date.parse(source.checkedAt))) {
    return null;
  }
  const day = source.checkedAt.slice(0, 10);
  return {
    label,
    value,
    sources: [
      {
        publisher: host,
        url: source.sourceUrl,
        quote: null,
        checked: t('common:proof.checked', { date: formatDate(day, ctx.locale, 'medium') }),
        value: null,
      },
    ],
    confidence: null,
    cadence: null,
    derived: null,
    ruleCitation: null,
    disputed: null,
    stale: null,
    ...bind,
  };
}

type Footing = Pick<WinPartView, 'proof' | 'source'>;

/** The footing of a sentence: the value's full proof where the office has one, else its source. */
function proofOf(
  label: string,
  value: string,
  footing: Footing,
  t: TFunction,
  ctx: CardContext,
  bind: FieldProofBind,
): FieldProofProps | null {
  return footing.proof === null
    ? sourceProof(label, value, footing.source, t, ctx, bind)
    : presentFieldProof(label, value, footing.proof, t, ctx, bind);
}

/** The record part's links, each named by the measure it belongs to. */
function linkNames(part: WinPartView): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  if (part.key !== 'record') {
    return names;
  }
  for (const topic of part.facts.topics) {
    for (const row of topic.latest) {
      for (const link of row.links) {
        if (!names.has(link.url)) {
          names.set(link.url, row.identifier);
        }
      }
    }
  }
  return names;
}

/** The mark under a part's sentence: its proof's, else that its sources differ (D-944). */
function markOf(part: WinPartView, t: TFunction, ctx: CardContext): WinPart['mark'] {
  const mark = presentFactMark(part.proof, t, ctx);
  if (mark !== null) {
    return mark;
  }
  return part.conflict ? { kind: 'disputed', text: t('common:mark.disputed') } : null;
}

function presentPart(
  part: WinPartView,
  sentences: readonly string[],
  t: TFunction,
  ctx: CardContext,
  bind: WinPathBind,
): WinPart {
  const label = labelOf(part.key, t);
  const [summary, ...details] = part.state === 'known' ? sentences : [];
  const onToggle = (): void => {
    bind.onTogglePart(part.key);
  };
  // A part with no sentence to say is drawn as not known, never as a blank row.
  if (summary === undefined) {
    const host = sourceDomain(part.whereWeLook);
    return {
      key: part.key,
      label,
      summary: null,
      details: [],
      links: [],
      unknown: {
        text: t('common:notKnownYet'),
        whereWeLook:
          host === null || part.whereWeLook === null
            ? null
            : { label: host, url: part.whereWeLook },
      },
      mark: null,
      proof: null,
      open: false,
      onToggle,
    };
  }
  const names = linkNames(part);
  return {
    key: part.key,
    label,
    summary,
    details,
    links: part.links.map((link) => ({
      label: names.get(link.url) ?? link.host,
      url: link.url,
      host: link.host,
    })),
    unknown: null,
    mark: markOf(part, t, ctx),
    proof: proofOf(label, summary, part, t, ctx, bind.proof),
    open: bind.openPart === part.key,
    onToggle,
  };
}

/**
 * C-WinPath's props for an office: the headline's sentences, each with the footing of the part it
 * comes from, then the shown parts in the API's order. A sentence that a part under it says at a
 * glance stands in that part alone, with its proof. A part's first sentence is what it says at
 * a glance and the rest are its detail. A part the API sends switched off is not in `win.parts`
 * and is not drawn; a part with nothing known says so and names where we look.
 */
export function presentWinPath(
  win: WinFacts,
  t: TFunction,
  ctx: WinContext,
  bind: WinPathBind,
): WinPathProps {
  const text = winPathSentences(win.path, win.office, t, ctx.locale, ctx.industryNames);
  const parts = win.parts.map((part) =>
    presentPart(part, sentencesOf(part.key, text), t, ctx, bind),
  );
  const atAGlance = new Set(parts.map(({ summary }) => summary));
  const headline = text.headline.flatMap((sentence, index) => {
    if (atAGlance.has(sentence)) {
      return [];
    }
    const entry = win.headline[index];
    return [
      {
        text: sentence,
        proof:
          entry === undefined
            ? null
            : proofOf(labelOf(entry.key, t), sentence, entry, t, ctx, bind.proof),
      },
    ];
  });
  return {
    title: bind.title,
    headline,
    parts,
    onOpenLink: bind.onOpenLink,
    testID: bind.testID,
  };
}

/**
 * The one line of a card or a row (L-win-path), the money and record clauses included where the
 * API sends them (D-948); null for an office whose line says nothing.
 */
export function presentWinLine(
  view: WinLineView | null,
  t: TFunction,
  locale: string,
): string | null {
  return view === null ? null : winLineText(view.line, view.seats, t, locale);
}
