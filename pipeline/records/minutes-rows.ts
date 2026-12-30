// The rows of one minutes body (PIPE-records-minutes step 7, D-942 O-Q): per kept item a measure,
// a `passage` roll call read from the minutes with its grounded vote sentence, the version tied to
// the item's paragraph with its tag document when the item is selected (PIPE-records-select rule
// 4: a recorded dissent or a salience match), and a member vote for each printed name rule P1
// links. Lists only (L-19): no row carries a direction, a count line or a category. Pure.
import { createHash } from 'node:crypto';
import { tagDocument } from '@citizenrun/ai';
import { textVersionCode } from '@citizenrun/shared/record';
import { z } from 'zod';
import type { LocalSalienceFile, RecordsAliasesFile } from '../lib/data-files.ts';
import { digitsId } from '../sources/legistar-model.ts';
import type { MemberOption } from '../sources/legistar-model.ts';
import type { AssembledItem } from './minutes-assemble.ts';
import { cleanText } from './congress-rows.ts';
import { MINUTES_TITLE_MAX, SOURCE_QUOTE_MAX, SOURCE_QUOTE_MIN } from './minutes-assemble.ts';
import { linkMinutesName } from './minutes-people.ts';
import type { MinutesHolder, MinutesLinkBasis } from './minutes-people.ts';
import { MINUTES_RULE_ID } from './minutes-policy.ts';
import { proposeLocalMatches } from './local-people.ts';
import type { MemberVoteRow } from './local-people.ts';
import { contestOf } from './motion-rules.ts';
import { cutChars } from './openstates-build.ts';
import {
  BodyKeySchema,
  PersonMatchProposalRowSchema,
  RecordsMeasureRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsRollCallRowSchema,
  RecordsVersionRowSchema,
  SelectionRowSchema,
  localMeasureKey,
  localRollCallKey,
  localVersionKey,
} from './rows.ts';
import type { PersonMatchProposalRow, RecordsMeasureRow } from './rows.ts';
import { rollCallStoredReason } from './select.ts';
import type { SelectionRow, VersionRow } from './types.ts';
import { localLabelText } from './versions.ts';
import { PersonKeySchema } from '../lib/data-files-funding.ts';
import { LEGISTAR_CLIENT_NAME } from '../lib/data-files-local.ts';

/**
 * A minutes roll call as the stage writes it: the records roll-call row with `cross_check`
 * `minutes`, `read_from: 'minutes'` and its grounded vote sentence (12a T-roll_calls).
 */
export const MinutesRollCallRowSchema = RecordsRollCallRowSchema.omit({ cross_check: true }).extend(
  {
    cross_check: z.literal('minutes'),
    read_from: z.literal('minutes'),
    source_quote: z.string().min(SOURCE_QUOTE_MIN).max(SOURCE_QUOTE_MAX),
  },
);
export type MinutesRollCallRow = z.infer<typeof MinutesRollCallRowSchema>;

// Stage 9 also creates local people from Legistar office records. The minutes body can
// differ from the holder’s source client. Keep the original key chosen by rule P1.
const LegistarHolderKeySchema = z.string().refine((key) => {
  const [source, client, id, extra] = key.split(':');
  return (
    source === 'legistar' &&
    client !== undefined &&
    LEGISTAR_CLIENT_NAME.test(client) &&
    id !== undefined &&
    /^[0-9]{1,15}$/.test(id) &&
    extra === undefined
  );
});

/** An automatic or reviewed link of a printed name to a person, with its basis (D-942 O-Q). */
export const MinutesPersonLinkRowSchema = z.strictObject({
  body_key: BodyKeySchema,
  source_name: z.string().min(1).max(200),
  person_key: PersonKeySchema.or(LegistarHolderKeySchema),
  basis: z.enum(['alias', 'minutes_unique_surname']),
  votes: z.int().min(1),
});
export type MinutesPersonLinkRow = z.infer<typeof MinutesPersonLinkRowSchema>;

const IDENTIFIER_MAX = 80;
const MOTION_MAX = 1000;
const QUESTION_MAX = 300;
const RESULT_MAX = 200;
const ROLL_NUMBER_MAX = 40;
const NAME_MAX = 200;

// The bundle's single-line labels have UTF-16 limits. Keep valid fields as printed and
// clean only their display copies, never the vote sentence, paragraph or tag input.
function displayText(value: string, max: number): string | null {
  if (value.length <= max && value.trim() !== '' && !/\p{Cc}/u.test(value)) return value;
  return cleanText(value, max);
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** `legistar:minutes-…` without its `legistar:` prefix: the body's client slug. */
export function minutesClient(bodyKey: string): string {
  return bodyKey.replace(/^legistar:/, '');
}

/** The digits an item enters its keys with: `digitsId('minutes', '<text_sha256>:<ordinal>')` (12a 1.3). */
export function minutesItemId(textSha256: string, ordinal: number): string {
  return digitsId('minutes', `${textSha256}:${String(ordinal)}`);
}

/** One document unit's kept items, with what the rows need of it. */
export type MinutesUnitItems = {
  readonly textSha256: string;
  readonly documentUrl: string;
  readonly items: readonly AssembledItem[];
};

export type MinutesHeldBackRow = {
  readonly kind: 'member_vote' | 'person_link';
  readonly bodyKey: string;
  readonly personKey: string;
  readonly prefix: string;
};

export type MinutesBodyRows = {
  readonly rollCalls: readonly MinutesRollCallRow[];
  readonly memberVotes: readonly MemberVoteRow[];
  readonly measures: readonly RecordsMeasureRow[];
  readonly versions: readonly VersionRow[];
  readonly selection: readonly SelectionRow[];
  readonly personLinks: readonly MinutesPersonLinkRow[];
  readonly personMatches: readonly PersonMatchProposalRow[];
  /** Texts to store before the output's `_meta.json`: the items' paragraphs and tag documents. */
  readonly texts: readonly string[];
  readonly counts: Readonly<Record<string, number>>;
  readonly heldBackRows?: readonly MinutesHeldBackRow[];
};

function keyPrefix(value: string): string {
  const colon = value.indexOf(':');
  return colon === -1 ? '<none>' : value.slice(0, colon + 1);
}

function optionCounts(votes: readonly { option: MemberOption }[]) {
  const count = (wanted: readonly MemberOption[]) =>
    votes.filter((vote) => wanted.includes(vote.option)).length;
  return {
    yes: count(['yes']),
    no: count(['no']),
    present: count(['present', 'abstain']),
    notVoting: count(['absent', 'excused', 'not_voting']),
  };
}

/**
 * Every row of one minutes body from its units' kept items: each item a measure and a roll call
 * keyed by its text's hash and ordinal; the selection; for a selected item, its paragraph as the
 * version's text and its tag document; member votes through rule P1, unlinked names to the queue.
 */
export function buildMinutesBodyRows(input: {
  readonly bodyKey: string;
  readonly scope: string;
  readonly units: readonly MinutesUnitItems[];
  readonly holders: readonly MinutesHolder[];
  readonly aliases: RecordsAliasesFile | null;
  readonly salience: LocalSalienceFile;
  readonly checkedAt: string;
  readonly today: string;
  readonly onBadRow?: (row: MinutesHeldBackRow) => void;
}): MinutesBodyRows {
  const client = minutesClient(input.bodyKey);
  const counts: Record<string, number> = {};
  const heldBackRows: MinutesHeldBackRow[] = [];
  const patterns = input.salience.flatMap((entry) =>
    entry.patterns.map((pattern) => new RegExp(pattern, 'iu')),
  );
  const rollCalls: MinutesRollCallRow[] = [];
  const measures: RecordsMeasureRow[] = [];
  const versions: VersionRow[] = [];
  const selection: SelectionRow[] = [];
  const texts: string[] = [];
  const votesRows = new Map<string, MemberVoteRow>();
  const links = new Map<string, { person: string; basis: MinutesLinkBasis; votes: number }>();
  const unlinked = new Map<string, { votes: number; from: string; to: string }>();

  for (const unit of input.units) {
    for (const item of unit.items) {
      const title = displayText(item.title, MINUTES_TITLE_MAX);
      const motion = displayText(item.motionQuote, MOTION_MAX);
      const result = displayText(item.outcomeQuote, RESULT_MAX);
      if (title === null || motion === null || result === null) {
        // Reject the entire item before recording any selection, measure or votes.
        bump(counts, 'dropped_empty_display_text');
        continue;
      }
      if (title !== item.title) bump(counts, 'title_cleaned');
      const identifier = displayText(item.itemLabel ?? '', IDENTIFIER_MAX) ?? String(item.ordinal);
      const id = minutesItemId(unit.textSha256, item.ordinal);
      const measureKey = localMeasureKey(client, id);
      const rollCallKey = localRollCallKey(client, id);
      const tally = optionCounts(item.votes);
      const contest = contestOf(tally.yes, tally.no);
      const dissent = contest !== 'unanimous';
      const salient = patterns.some((pattern) => pattern.test(item.titleWhole));
      const basis: SelectionRow['basis'] = dissent
        ? 'local_dissent'
        : salient
          ? 'local_salience'
          : null;
      selection.push(
        SelectionRowSchema.parse({
          body_key: input.bodyKey,
          measure_key: measureKey,
          selected: basis !== null,
          basis,
          lopsided_only: false,
          screen: null,
        }),
      );
      measures.push(
        RecordsMeasureRowSchema.parse({
          source_key: measureKey,
          scope: input.scope,
          body_key: input.bodyKey,
          session: item.meetingDate.slice(0, 4),
          identifier,
          measure_type: 'local_matter',
          title,
          source_url: unit.documentUrl,
          policy_area: null,
          subjects: [],
          summary_source: null,
          summary_sha256: null,
          checked_at: input.checkedAt,
        }),
      );
      // The version: the item's paragraph, tied only for a selected item (PIPE-version-match rule 5).
      let version: VersionRow | null = null;
      if (basis !== null) {
        const label = localLabelText(item.paragraph.normalize('NFC'));
        const kept = label.parts[0]?.text;
        if (kept !== undefined && label.basis !== 'title') {
          const fullSha = sha256Text(item.paragraph);
          const document = tagDocument({ title: item.titleWhole, text: kept });
          texts.push(item.paragraph, document);
          version = RecordsVersionRowSchema.parse({
            source_key: localVersionKey(measureKey, textVersionCode(fullSha)),
            measure_key: measureKey,
            version_code: textVersionCode(fullSha),
            version_date: null,
            dated_versions: [],
            source_url: unit.documentUrl,
            raw_sha256: null,
            full_text_sha256: fullSha,
            full_text_chars: Array.from(item.paragraph).length,
            text_basis: label.basis,
            text_sha256: sha256Text(document),
            text_chars: Array.from(document).length,
            division_text_sha256: [],
            units_from_summary: false,
            code_half: null,
          });
          versions.push(version);
        }
      }
      const itemVoteBasis = item.voteBasis ?? 'named';
      rollCalls.push(
        MinutesRollCallRowSchema.parse({
          source_key: rollCallKey,
          body_key: input.bodyKey,
          session: item.meetingDate.slice(0, 4),
          roll_number: displayText(identifier, ROLL_NUMBER_MAX),
          vote_date: item.meetingDate,
          motion_text: motion,
          question: displayText(motion, QUESTION_MAX),
          procedure: [],
          measure_key: measureKey,
          measure_type: 'local_matter',
          measure_title: title,
          yes_count: tally.yes,
          no_count: tally.no,
          present_count: tally.present,
          not_voting_count: tally.notVoting,
          party_tallies: null,
          tally_only: false,
          result,
          passed: item.outcome === 'passed' ? true : item.outcome === 'failed' ? false : null,
          source_url: unit.documentUrl,
          cross_check: 'minutes',
          checked_at: input.checkedAt,
          kind: 'passage',
          yes_relation: 'for_measure',
          fast_track_statute: null,
          rule_id: MINUTES_RULE_ID,
          contest,
          version_key: version?.source_key ?? null,
          not_counted_reason: rollCallStoredReason({
            kind: 'passage',
            isDecidingVote: true,
            twoDecidingKinds: false,
            yes: tally.yes,
            no: tally.no,
            versionTied: version !== null,
          }),
          read_from: 'minutes',
          source_quote: item.sourceQuote,
          ...(itemVoteBasis === 'tally_derived' ? { vote_basis: 'tally_derived' as const } : {}),
        }),
      );
      bump(
        counts,
        itemVoteBasis === 'tally_derived' ? 'roll_calls_tally_derived' : 'roll_calls_named',
      );
      // Member votes through rule P1 only.
      for (const vote of item.votes) {
        const voteBasis = vote.voteBasis ?? itemVoteBasis;
        const name = cutChars(vote.name.normalize('NFC').replace(/\s+/gu, ' ').trim(), NAME_MAX);
        const link = linkMinutesName({
          name,
          meetingDate: item.meetingDate,
          today: input.today,
          holders: input.holders,
          aliases: input.aliases,
        });
        if (link.kind === 'queued') {
          bump(counts, `name_${link.reason}`);
          const had = unlinked.get(name);
          unlinked.set(name, {
            votes: (had?.votes ?? 0) + 1,
            from: had === undefined || item.meetingDate < had.from ? item.meetingDate : had.from,
            to: had === undefined || item.meetingDate > had.to ? item.meetingDate : had.to,
          });
          continue;
        }
        const key = `${rollCallKey}|${link.person}`;
        if (votesRows.has(key)) {
          bump(counts, 'duplicate_person_row');
          continue;
        }
        const validPersonKey = MinutesPersonLinkRowSchema.shape.person_key.safeParse(link.person);
        if (!validPersonKey.success) {
          bump(counts, 'held_back_bad_person_key');
          const detail: MinutesHeldBackRow = {
            kind: 'member_vote',
            bodyKey: input.bodyKey,
            personKey: link.person,
            prefix: keyPrefix(link.person),
          };
          heldBackRows.push(detail);
          input.onBadRow?.(detail);
          continue;
        }
        const parsedVote = RecordsMemberVoteRowSchema.safeParse({
          source_key: key,
          roll_call_key: rollCallKey,
          person_key: link.person,
          option: vote.option,
          ...(voteBasis === 'tally_derived'
            ? { vote_basis: 'tally_derived' as const }
            : itemVoteBasis === 'tally_derived'
              ? { vote_basis: 'named' as const }
              : {}),
        });
        if (!parsedVote.success) {
          bump(counts, 'held_back_bad_person_key');
          const detail: MinutesHeldBackRow = {
            kind: 'member_vote',
            bodyKey: input.bodyKey,
            personKey: link.person,
            prefix: keyPrefix(link.person),
          };
          heldBackRows.push(detail);
          input.onBadRow?.(detail);
          continue;
        }
        votesRows.set(key, parsedVote.data);
        const had = links.get(name);
        links.set(name, { person: link.person, basis: link.basis, votes: (had?.votes ?? 0) + 1 });
      }
    }
  }

  const personLinks: MinutesPersonLinkRow[] = [];
  for (const [name, link] of links.entries()) {
    const parsedLink = MinutesPersonLinkRowSchema.safeParse({
      body_key: input.bodyKey,
      source_name: name,
      person_key: link.person,
      basis: link.basis,
      votes: link.votes,
    });
    if (!parsedLink.success) {
      bump(counts, 'held_back_bad_person_key');
      const detail: MinutesHeldBackRow = {
        kind: 'person_link',
        bodyKey: input.bodyKey,
        personKey: link.person,
        prefix: keyPrefix(link.person),
      };
      heldBackRows.push(detail);
      input.onBadRow?.(detail);
      continue;
    }
    personLinks.push(parsedLink.data);
  }
  personLinks.sort((a, b) => byteOrder(a.source_name, b.source_name));
  const personMatches = proposeLocalMatches({
    bodyKey: input.bodyKey,
    unlinked: [...unlinked.entries()].map(([name, entry]) => ({
      name,
      personId: null,
      votes: entry.votes,
      service: { from: entry.from, to: entry.to },
    })),
    holders: input.holders.flatMap((holder) =>
      holder.office === null
        ? []
        : [
            {
              person: holder.person,
              office: holder.office,
              name: holder.name,
            },
          ],
    ),
  }).map((row) => PersonMatchProposalRowSchema.parse(row));
  bump(counts, 'roll_calls', rollCalls.length);
  bump(counts, 'member_votes', votesRows.size);
  bump(counts, 'names_linked', links.size);
  bump(counts, 'names_unlinked', unlinked.size);
  bump(
    counts,
    'names_linked_unique_surname',
    personLinks.filter((row) => row.basis === 'minutes_unique_surname').length,
  );
  bump(counts, 'selected', selection.filter((row) => row.selected).length);
  return {
    rollCalls: rollCalls.sort((a, b) => byteOrder(a.source_key, b.source_key)),
    memberVotes: [...votesRows.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    measures: measures.sort((a, b) => byteOrder(a.source_key, b.source_key)),
    versions: versions.sort((a, b) => byteOrder(a.source_key, b.source_key)),
    selection: selection.sort((a, b) => byteOrder(a.measure_key, b.measure_key)),
    personLinks,
    personMatches,
    texts,
    counts,
    ...(heldBackRows.length > 0 ? { heldBackRows } : {}),
  };
}
