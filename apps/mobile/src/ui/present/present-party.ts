import { partyLabel } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

import type { PartyFacts } from '@/lib/view-models/depth.types';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import type { PersonRowTag } from '@/ui/components/person-row';

import { formatList } from './list';
import { presentFieldProof } from './present-field-proof';
import type { FieldProofBind } from './present-field-proof';
import { sourceDomain } from './present-sources';
import { sheetDayWords } from './proof-day';
import type { ProofCtx } from './proof-day';

/** A person's party as a seat's ballot reads it, and what each source says where they differ. */
export type PartyTagsInput = {
  party: string | null;
  /** A fusion candidate's other party lines, in ballot order. */
  fusion: readonly string[];
  /** What each source says, in the order sent, where the sources differ; null where they agree. */
  conflict: readonly { party: string | null }[] | null;
  /** Whether the seat's ballot is partisan; null when that is not known. */
  partisan: boolean | null;
};

export type PartyTags = { tags: readonly PersonRowTag[]; note: string | null };

const NONE: PartyTags = { tags: [], note: null };

/**
 * A holder's or candidate's party as words in neutral tags (D-944). A seat on a nonpartisan ballot
 * says so, whatever the person's party. Where sources differ every party named is a tag of its own
 * and the note says they differ: nothing picks one. A fusion candidate's parties share one tag. A
 * partisan seat with no party known takes the unknown tag, and says so once: it has no note. With
 * no party and no reading of the ballot there is nothing to say.
 */
export function presentPartyTags(input: PartyTagsInput, t: TFunction): PartyTags {
  if (input.partisan === false) {
    return { tags: [{ text: t('common:party.nonpartisan'), variant: 'neutral' }], note: null };
  }
  if (input.conflict !== null && input.conflict.length > 0) {
    const named = new Set<string | null>();
    const tags: PersonRowTag[] = [];
    for (const { party } of input.conflict) {
      if (named.has(party)) {
        continue;
      }
      named.add(party);
      tags.push({
        text: party === null ? t('common:party.noneListed') : partyLabel(party, t),
        variant: 'neutral',
      });
    }
    return { tags, note: t('common:party.sourcesDiffer') };
  }
  if (input.party !== null) {
    const main = input.party;
    const lines = [main, ...input.fusion.filter((line) => line !== main)];
    return {
      tags: [
        {
          text: t('common:party.lines', {
            parties: lines.map((line) => partyLabel(line, t)).join(t('common:party.fusionJoin')),
          }),
          variant: 'neutral',
        },
      ],
      note: null,
    };
  }
  if (input.partisan === true) {
    return { tags: [{ text: t('common:party.unknown'), variant: 'unknown' }], note: null };
  }
  return NONE;
}

/**
 * What each source says of a party whose sources differ: the party shown first, then every other
 * source's, in the order sent. Null where they agree, or where nothing names a party.
 */
function claimsOf(facts: PartyFacts): PartyTagsInput['conflict'] {
  if (!facts.disputed) {
    return null;
  }
  const claims = [
    ...(facts.party === null ? [] : [{ party: facts.party }]),
    ...(facts.proof?.conflict ?? []).map((claim) => ({ party: claim.value })),
  ];
  return claims.length === 0 ? null : claims;
}

/** The party tags of a holder or a candidate from the party facts of a page (D-944). */
export function presentPartyFacts(facts: PartyFacts, t: TFunction): PartyTags {
  return presentPartyTags(
    {
      party: facts.party,
      fusion: facts.fusion,
      conflict: claimsOf(facts),
      partisan: facts.partisan,
    },
    t,
  );
}

/**
 * The party of a holder or a candidate in words, for the line under the name: one party, or the
 * parties a fusion candidate runs under. Null where no party is known, where the sources name more
 * than one, and on a ballot that names none: the row then says nothing of it (D-1175).
 */
export function partyWords(facts: PartyFacts, t: TFunction): string | null {
  if (facts.partisan === false || facts.disputed) {
    return null;
  }
  const [tag] = presentPartyFacts(facts, t).tags;
  return tag === undefined || tag.variant === 'unknown' ? null : tag.text;
}

/** A party claim as a field proof prints it: the party's word, or that the source lists none. */
export function partyClaimText(value: string | null, t: TFunction): string {
  return value === null ? t('common:party.noneListed') : partyLabel(value, t);
}

/**
 * C-FieldProofSheet's props for a person's party (D-944): the words the tags print as the value,
 * and every source with the party it names. A seat's or a race's label carries only where the party
 * was read and the day: that is one source, with no quote and no confidence. Null where no tag is
 * drawn, and where nothing says where the party was read.
 */
export function presentPartyProof(
  label: string,
  facts: PartyFacts,
  t: TFunction,
  ctx: ProofCtx,
  bind: FieldProofBind,
): FieldProofProps | null {
  const { tags } = presentPartyFacts(facts, t);
  if (tags.length === 0 || facts.proof === null) {
    return null;
  }
  const shown = presentFieldProof(
    label,
    formatList(
      tags.map((tag) => tag.text),
      t,
    ),
    facts.proof,
    t,
    ctx,
    bind,
    (claim) => partyClaimText(claim, t),
  );
  if (facts.proof.meta !== null) {
    // Where sources differ, the first source says the party the person is shown under, not the
    // list of every party named.
    const [own, ...others] = shown.sources;
    return own === undefined || own.value === null
      ? shown
      : { ...shown, sources: [{ ...own, value: partyClaimText(facts.party, t) }, ...others] };
  }
  const host = sourceDomain(facts.sourceUrl);
  const day = facts.proof.asOf;
  if (host === null || day === null) {
    return shown.sources.length === 0 ? null : shown;
  }
  return {
    ...shown,
    stale: null,
    sources: [
      {
        publisher: host,
        url: facts.sourceUrl,
        quote: null,
        checked: sheetDayWords([day], facts.proof.stale, t, ctx),
        value: null,
      },
      ...shown.sources,
    ],
  };
}
