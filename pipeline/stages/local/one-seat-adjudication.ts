// Single-seat holder adjudication and spelling normalization applied before `mergeRosterHolders`.
//
// Order of operations for single-seat offices (`seats === 1`, never multi-seat boards):
// 1. Drop rows carrying an ended term when at least one non-ended candidate remains, without ever
//    emptying a seat solely because an appointment expired with no replacement.
// 2. Join common given-name variants and near spellings of one person (e.g., Andy/Andrew) with
//    the same surname, strictly refusing generational suffix mismatches (father/son Jr/Sr/II/III),
//    distinct middle initials, single-letter initial matches, and confusing distinct-name pairs
//    (e.g., Mark/Mary, John/Joan).
// 3. When two distinct people still compete on one seat:
//    a. An official act with a verified effective date (`since` with `sinceProof`) beats older
//       lists (judged by content/first-seen day, never by scrape/reading day alone).
//    b. Strictly more independent lists beat fewer lists.
//    c. A live non-carried official page beats a carried/static book or directory.
//    d. A tie keeps the sitting holder already on file rather than blanking the seat.
//    Dropped competing names are recorded as structured conflict entries on the kept holder.
import { nameKey, parseName } from '@citizenrun/shared';
import type { BOfficeholder, BPerson, FieldMetaRow } from '@citizenrun/shared';

function hostName(url: string | null | undefined): string | null {
  if (url === null || url === undefined || url === '') return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

const SPELL_GROUPS: readonly ReadonlySet<string>[] = (
  'william will bill billy wm|robert rob bob bobby|richard rick rich dick ricky|' +
  'james jim jimmy jamie|john jon johnny jack|jonathan jon john|joseph joe joey|' +
  'thomas tom tommy|michael mike mick|david dave davey|daniel dan danny|anthony tony|' +
  'charles charlie chuck chas|edward ed eddie ted|jeffrey jeff jeffery geoffrey geoff|' +
  'gregory greg gregg|stephen steven steve|kenneth ken kenny|ronald ron ronnie|' +
  'donald don donnie|timothy tim|patrick pat|matthew matt|christopher chris|' +
  'nicholas nick|benjamin ben|samuel sam|alexander alex|andrew andy drew|' +
  'lawrence larry|gerald jerry gerry|terrance terry terence|raymond ray|douglas doug|' +
  'philip phil phillip|frederick fred|clifford cliff|randall randy|bradley brad|' +
  'leonard len|vincent vince|walter walt|peter pete|theodore ted|gary garry|' +
  'elizabeth liz beth betty|katherine kathy kate cathy catherine kathryn katie|' +
  'margaret peggy maggie meg|patricia pat patty tricia|deborah deb debbie debra|' +
  'susan sue susie|barbara barb|jennifer jen jenny|kimberly kim kym|sandra sandy|' +
  'cynthia cindy|pamela pam|christine chris christina tina|rebecca becky|' +
  'angela angie|theresa terry teresa|victoria vicki vicky|judith judy|' +
  'jacqueline jackie|virginia ginny|dorothy dot|melissa missy|amanda mandy|' +
  'samantha sam|abigail abby|gabriel gabe|ann anne annie|josephine josie jo|' +
  'kristen kristin kriston krissy kris|michelle shelly|leslie les'
)
  .split('|')
  .map((group) => new Set(group.split(' ')));

const SPELL_OTHER: ReadonlySet<string> = new Set(
  (
    'mark mary|john joan|erin eric|dan dana|dan dale|carl carla|carl carol|' +
    'paul paula|don donna|jan jane|jan janet|jean jeanne|rob robin|robert roberta|' +
    'robert robin|karl karla|patrick patricia|christ christine|eric erica|joe joel|' +
    'joan joanne|glen glenda|gene geneva|henry henrietta|steve stevie|bill billie|' +
    'pat patricia|pat patrick|alex alexandra|sam samantha|terry teresa'
  )
    .split('|')
    .flatMap((pair) => {
      const [x, y] = pair.split(' ');
      return x !== undefined && y !== undefined ? [`${x} ${y}`, `${y} ${x}`] : [];
    }),
);

const GENERATIONAL_SUFFIXES: ReadonlySet<string> = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);

function normalizeSuffixToken(raw: string | null | undefined): string {
  return (raw ?? '').toLowerCase().replace(/[^a-z]/gu, '');
}

/** Extracts a generational suffix (`jr`/`sr`/`ii`/`iii`/`iv`/`v`) from explicit `suffix` or trailing name token. */
export function generationalSuffixOf(name: string, suffix?: string | null): string {
  const fromField = normalizeSuffixToken(suffix);
  if (GENERATIONAL_SUFFIXES.has(fromField)) return fromField;
  const tokens = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z ]+/gu, ' ')
    .trim()
    .split(/\s+/u)
    .filter(Boolean);
  const tail = tokens.at(-1) ?? '';
  return GENERATIONAL_SUFFIXES.has(tail) ? tail : '';
}

function spellTokens(text: string | null | undefined): string[] {
  return (text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z ]+/gu, ' ')
    .split(' ')
    .filter((token) => token !== '' && !GENERATIONAL_SUFFIXES.has(token));
}

function spellNear(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  if (i === 0) return false;
  const ra = a.slice(i);
  const rb = b.slice(i);
  return (
    ra.slice(1) === rb ||
    ra === rb.slice(1) ||
    ra.slice(1) === rb.slice(1) ||
    (ra.length > 1 &&
      rb.length > 1 &&
      ra[0] === rb[1] &&
      ra[1] === rb[0] &&
      ra.slice(2) === rb.slice(2))
  );
}

export type SpellComparable = {
  readonly name: string;
  readonly suffix?: string | null;
};

function samePersonOneOrder(a: SpellComparable, b: SpellComparable): boolean {
  const sa = generationalSuffixOf(a.name, a.suffix);
  const sb = generationalSuffixOf(b.name, b.suffix);
  // Strictly refuse father/son or generational suffix differences (`Jr` vs `Sr`, `II` vs `III`,
  // or one explicitly carrying `Jr`/`Sr`/`II`/`III` while the other omits a generational suffix).
  if (sa !== sb) return false;

  const ta = spellTokens(a.name);
  const tb = spellTokens(b.name);
  if (ta.length < 2 || tb.length < 2) return false;

  const la = ta.at(-1);
  const lb = tb.at(-1);
  if (la === undefined || lb === undefined) return false;

  const ga = ta.slice(0, -1);
  const gb = tb.slice(0, -1);

  // If both names carry explicit single-letter middle initials (e.g. `John A. Smith` vs `John B. Smith`),
  // refuse to merge when those middle initials disagree.
  const ma = ga.slice(1).filter((t) => t.length === 1);
  const mb = gb.slice(1).filter((t) => t.length === 1);
  if (ma.length > 0 && mb.length > 0 && !ma.some((x) => mb.includes(x))) {
    return false;
  }

  const given = (x: string, y: string): boolean => {
    if (x === y) return true;
    if (SPELL_OTHER.has(`${x} ${y}`)) return false;
    if (SPELL_GROUPS.some((group) => group.has(x) && group.has(y))) return true;
    if (Math.min(x.length, y.length) >= 3 && (x.startsWith(y) || y.startsWith(x))) return true;
    return spellNear(x, y);
  };

  // Require at least one full given-name token (`length > 1`) on both sides so `J Smith` never
  // joins an arbitrary `J* Smith`.
  const anyGiven = ga.some((x) => x.length > 1 && gb.some((y) => y.length > 1 && given(x, y)));
  if (!anyGiven) return false;

  if (la === lb || spellNear(la, lb)) return true;
  return (
    ta.slice(1).some((x) => x.length > 2 && x === lb) ||
    tb.slice(1).some((x) => x.length > 2 && x === la)
  );
}

/**
 * True when two single-seat holder names refer to the same person under nickname variants,
 * minor spelling differences, or `Last First` reversal — while strictly keeping father/son
 * suffix pairs, distinct middle initials, single-letter initials, and distinct-name pairs
 * (such as Mark/Mary or John/Joan) apart.
 */
export function samePersonSpelling(a: SpellComparable, b: SpellComparable): boolean {
  const turn = (h: SpellComparable): SpellComparable => {
    const w = h.name.trim().split(/\s+/u);
    if (w.length < 2) return h;
    return { ...h, name: [...w.slice(1), w[0]].join(' ') };
  };
  const end = (h: SpellComparable): string => spellTokens(h.name).at(-1) ?? '';
  const ra = turn(a);
  const rb = turn(b);
  return (
    samePersonOneOrder(a, b) ||
    (end(ra) === end(b) && samePersonOneOrder(ra, b)) ||
    (end(rb) === end(a) && samePersonOneOrder(a, rb))
  );
}

export type AdjudicableHolding = {
  readonly kind: 'directory' | 'body_page' | 'special_district' | 'roster_page';
  readonly directory?: string;
  readonly carried?: true;
  readonly officeKey: string;
  readonly name: string;
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: string | null;
  readonly since: string | null;
  readonly termEnd: string | null;
  readonly termEndedOn?: string | null;
  readonly proof: FieldMetaRow;
  readonly sinceProof: FieldMetaRow | null;
  readonly termEndProof: FieldMetaRow | null;
  readonly listedOn?: string;
  readonly firstSeenOn?: string;
};

export type AdjudicatedConflict = {
  readonly value: string;
  readonly source_url: string | null;
  readonly quote: string | null;
  readonly checked_at: string;
};

export type OneSeatAdjudicationResult<T extends AdjudicableHolding> = {
  readonly holdings: readonly T[];
  readonly spellingsJoined: number;
  readonly resolvedOffices: readonly string[];
  readonly conflictsByOffice: ReadonlyMap<string, readonly AdjudicatedConflict[]>;
};

function holdingPrimaryNameKey(
  h: Pick<AdjudicableHolding, 'first' | 'last' | 'name'>,
): string | null {
  if (h.first !== null || h.last !== null) {
    const direct = nameKey(h.first, h.last);
    if (direct !== null) return direct;
  }
  const parsed = parseName(h.name, 'auto');
  return nameKey(parsed.first, parsed.last);
}

function sourceBucketKey(h: AdjudicableHolding): string {
  if (h.kind === 'directory' || h.kind === 'special_district') {
    return `directory:${h.directory ?? hostName(h.proof.source_url) ?? h.proof.source_url ?? h.kind}`;
  }
  return `site:${hostName(h.proof.source_url) ?? h.proof.source_url ?? h.kind}`;
}

function isLiveOfficialPage(h: AdjudicableHolding): boolean {
  return (h.kind === 'body_page' || h.kind === 'roster_page') && h.carried !== true;
}

function isEndedHolding(h: AdjudicableHolding, today?: string): boolean {
  if (h.termEndedOn !== undefined && h.termEndedOn !== null) return true;
  if (today !== undefined && h.termEnd !== null && /^\d{4}-\d{2}-\d{2}$/u.test(h.termEnd)) {
    return h.termEnd < today;
  }
  return false;
}

function verifiedSinceDate(h: AdjudicableHolding): string | null {
  if (
    h.since !== null &&
    /^\d{4}-\d{2}-\d{2}$/u.test(h.since) &&
    h.sinceProof !== null &&
    h.carried !== true
  ) {
    return h.since;
  }
  return null;
}

function contentDayOf(h: AdjudicableHolding): string | null {
  const candidates = [h.listedOn, h.firstSeenOn, verifiedSinceDate(h)].filter(
    (d): d is string => d !== undefined && d !== null && /^\d{4}-\d{2}-\d{2}$/u.test(d),
  );
  if (candidates.length === 0) return null;
  candidates.sort();
  return candidates.at(-1) ?? null;
}

function preferCanonicalSpelling<T extends AdjudicableHolding>(a: T, b: T): T {
  // Prefer non-inverted (`First Last` where `first` and `last` are populated and not comma-reversed),
  // longer full given name (e.g. `Andrew` over `Andy`), and non-carried rows.
  const score = (h: T): number => {
    const tokens = spellTokens(h.name);
    const givenLen = (tokens[0] ?? '').length;
    const hasComma = h.name.includes(',') ? 0 : 10;
    const fresh = h.carried === true ? 0 : 5;
    return hasComma + fresh + givenLen;
  };
  return score(b) > score(a) ? b : a;
}

/**
 * Canonicalizes common given-name variants and near spellings of one person on single-seat
 * offices (`seats === 1`, never multi-seat boards or placeholder bodies) without dropping any
 * rows, so downstream retention, held-term, and capacity accounting remain intact.
 */
export function joinOneSeatSpellings<T extends AdjudicableHolding>(input: {
  readonly holdings: readonly T[];
  readonly seats: ReadonlyMap<string, number>;
  readonly placeholderBodies?: ReadonlySet<string>;
  readonly partyChairOffices?: ReadonlySet<string>;
  readonly partyPrecinctOffices?: ReadonlySet<string>;
}): { readonly holdings: readonly T[]; readonly spellingsJoined: number } {
  const byOffice = new Map<string, T[]>();
  for (const h of input.holdings) {
    if ((input.seats.get(h.officeKey) ?? 1) !== 1) continue;
    if (input.placeholderBodies?.has(h.officeKey) === true) continue;
    if (input.partyChairOffices?.has(h.officeKey) === true) continue;
    if (input.partyPrecinctOffices?.has(h.officeKey) === true) continue;
    const list = byOffice.get(h.officeKey) ?? [];
    list.push(h);
    byOffice.set(h.officeKey, list);
  }

  const canonicalMap = new Map<T, T>();
  let spellingsJoined = 0;

  for (const officeHoldings of byOffice.values()) {
    if (officeHoldings.length < 2) continue;
    const clusters: { canonical: T; members: T[] }[] = [];
    for (const h of officeHoldings) {
      const hKey = holdingPrimaryNameKey(h);
      let cluster = clusters.find((c) => {
        const cKey = holdingPrimaryNameKey(c.canonical);
        if (hKey !== null && cKey !== null && hKey === cKey) return true;
        return c.members.some((m) => samePersonSpelling(m, h));
      });
      if (cluster === undefined) {
        cluster = { canonical: h, members: [h] };
        clusters.push(cluster);
      } else {
        if (
          holdingPrimaryNameKey(cluster.canonical) !== hKey &&
          cluster.canonical.name !== h.name
        ) {
          spellingsJoined += 1;
          cluster.canonical = preferCanonicalSpelling(cluster.canonical, h);
        }
        cluster.members.push(h);
      }
    }
    for (const cluster of clusters) {
      for (const m of cluster.members) {
        if (m !== cluster.canonical && m.name !== cluster.canonical.name) {
          canonicalMap.set(m, cluster.canonical);
        }
      }
    }
  }

  if (canonicalMap.size === 0) {
    return { holdings: input.holdings, spellingsJoined: 0 };
  }
  return {
    holdings: input.holdings.map((h) => {
      const canon = canonicalMap.get(h);
      return canon === undefined
        ? h
        : {
            ...h,
            name: canon.name,
            first: canon.first,
            middle: canon.middle,
            last: canon.last,
            suffix: canon.suffix,
          };
    }),
    spellingsJoined,
  };
}

/**
 * Runs single-seat adjudication on `holdings` before `mergeRosterHolders`:
 * - Only operates on single-seat offices (`seats === 1`), skipping multi-seat boards, placeholder
 *   bodies, and party chair offices.
 * - Joins equivalent spellings of one person (`samePersonSpelling`) onto one canonical name so
 *   independent lists corroborate each other instead of clashing.
 * - Drops ended terms when non-ended candidates exist, without ever emptying a seat solely
 *   because an appointment expired.
 * - Adjudicates two competing distinct names by: (1) official act with verified effective date
 *   beating older lists (never letting reading day alone decide), (2) more independent lists,
 *   (3) live non-carried official page over carried/static directory, (4) sitting holder on file.
 */
export function adjudicateOneSeatHoldings<T extends AdjudicableHolding>(input: {
  readonly holdings: readonly T[];
  readonly seats: ReadonlyMap<string, number>;
  readonly people?: readonly BPerson[];
  readonly officeholders?: readonly BOfficeholder[];
  readonly placeholderBodies?: ReadonlySet<string>;
  readonly partyChairOffices?: ReadonlySet<string>;
  readonly partyPrecinctOffices?: ReadonlySet<string>;
  readonly today?: string;
}): OneSeatAdjudicationResult<T> {
  const byOffice = new Map<string, T[]>();
  for (const h of input.holdings) {
    if ((input.seats.get(h.officeKey) ?? 1) !== 1) continue;
    if (input.placeholderBodies?.has(h.officeKey) === true) continue;
    if (input.partyChairOffices?.has(h.officeKey) === true) continue;
    if (input.partyPrecinctOffices?.has(h.officeKey) === true) continue;
    const list = byOffice.get(h.officeKey) ?? [];
    list.push(h);
    byOffice.set(h.officeKey, list);
  }

  const peopleByKey = new Map((input.people ?? []).map((p) => [p.source_key, p]));
  const sittingOnOffice = new Map<string, BPerson[]>();
  for (const oh of input.officeholders ?? []) {
    if (oh.until !== null) continue;
    if ((oh.term_ended_on ?? null) !== null) continue;
    const person = peopleByKey.get(oh.person_key);
    if (person === undefined) continue;
    const list = sittingOnOffice.get(oh.office_key) ?? [];
    list.push(person);
    sittingOnOffice.set(oh.office_key, list);
  }

  const canonicalMap = new Map<T, T>();
  const dropped = new Set<T>();
  const conflictsByOffice = new Map<string, AdjudicatedConflict[]>();
  const resolvedOffices: string[] = [];
  let spellingsJoined = 0;

  for (const [officeKey, officeHoldings] of byOffice) {
    if (officeHoldings.length < 2) continue;

    // Step 1: Drop ended-term rows ONLY when at least one non-ended candidate remains.
    // Never empty a seat because an appointment expired with no replacement.
    const active = officeHoldings.filter((h) => !isEndedHolding(h, input.today));
    let working: T[];
    if (active.length > 0 && active.length < officeHoldings.length) {
      for (const h of officeHoldings) {
        if (isEndedHolding(h, input.today)) dropped.add(h);
      }
      working = active;
    } else {
      working = [...officeHoldings];
    }

    if (working.length < 2) continue;

    // Step 2: Join common given-name variants and near spellings of one person on this seat.
    type Cluster = {
      canonical: T;
      readonly members: T[];
      readonly sources: Set<string>;
      latestVerifiedSince: string | null;
      latestContentDay: string | null;
      hasLivePage: boolean;
      hasNonCarried: boolean;
      matchesSitting: boolean;
    };

    const clusters: Cluster[] = [];
    const sitting = sittingOnOffice.get(officeKey) ?? [];

    for (const h of working) {
      const hKey = holdingPrimaryNameKey(h);
      let cluster = clusters.find((c) => {
        const cKey = holdingPrimaryNameKey(c.canonical);
        if (hKey !== null && cKey !== null && hKey === cKey) return true;
        return c.members.some((m) => samePersonSpelling(m, h));
      });
      if (cluster === undefined) {
        cluster = {
          canonical: h,
          members: [],
          sources: new Set<string>(),
          latestVerifiedSince: null,
          latestContentDay: null,
          hasLivePage: false,
          hasNonCarried: false,
          matchesSitting: false,
        };
        clusters.push(cluster);
      } else if (
        holdingPrimaryNameKey(cluster.canonical) !== hKey &&
        cluster.canonical.name !== h.name
      ) {
        spellingsJoined += 1;
        cluster.canonical = preferCanonicalSpelling(cluster.canonical, h);
      }
      cluster.members.push(h);
      cluster.sources.add(sourceBucketKey(h));
      const vSince = verifiedSinceDate(h);
      if (
        vSince !== null &&
        (cluster.latestVerifiedSince === null || vSince > cluster.latestVerifiedSince)
      ) {
        cluster.latestVerifiedSince = vSince;
      }
      const cDay = contentDayOf(h);
      if (cDay !== null && (cluster.latestContentDay === null || cDay > cluster.latestContentDay)) {
        cluster.latestContentDay = cDay;
      }
      if (isLiveOfficialPage(h)) cluster.hasLivePage = true;
      if (h.carried !== true) cluster.hasNonCarried = true;
      if (
        sitting.some((p) => {
          const pk = nameKey(p.first_name ?? null, p.last_name ?? null) ?? nameKey(null, p.name);
          return (
            (pk !== null && hKey !== null && pk === hKey) ||
            samePersonSpelling({ name: p.name, suffix: p.suffix }, h)
          );
        })
      ) {
        cluster.matchesSitting = true;
      }
    }

    // Apply canonical spelling rewrite to every joined cluster member.
    for (const cluster of clusters) {
      for (const m of cluster.members) {
        if (m !== cluster.canonical && m.name !== cluster.canonical.name) {
          canonicalMap.set(m, cluster.canonical);
        }
      }
    }

    if (clusters.length <= 1) continue;

    // Step 3: Adjudicate between competing distinct people on this single seat.
    let winner: Cluster | null = null;

    // 3a. Official act with verified effective date (`since` + `sinceProof`) beats older lists
    //     (judged against rivals' verified `since` and content/first-seen day, NEVER by scrape day).
    const withVerifiedAct = clusters.filter((c) => c.latestVerifiedSince !== null);
    if (withVerifiedAct.length > 0) {
      let maxSince = '';
      for (const c of withVerifiedAct) {
        if (c.latestVerifiedSince !== null && c.latestVerifiedSince > maxSince) {
          maxSince = c.latestVerifiedSince;
        }
      }
      const topActs = withVerifiedAct.filter((c) => c.latestVerifiedSince === maxSince);
      const top = topActs.length === 1 ? topActs[0] : undefined;
      if (top !== undefined) {
        const beatsAllRivals = clusters.every((other) => {
          if (other === top) return true;
          if (other.latestVerifiedSince !== null) return other.latestVerifiedSince < maxSince;
          // Rival has no official act: beat it when its known content/first-seen day is strictly
          // older than the act's effective date, or it has no content day at all (never letting
          // an undated rival's later scrape date override an official act).
          return other.latestContentDay === null || other.latestContentDay < maxSince;
        });
        if (beatsAllRivals) {
          winner = top;
        }
      }
    }

    // 3b. Strictly more independent lists (e.g. 2 independent lists agree against 1).
    if (winner === null) {
      let maxSources = 0;
      for (const c of clusters) {
        if (c.sources.size > maxSources) maxSources = c.sources.size;
      }
      if (maxSources >= 2) {
        const leaders = clusters.filter((c) => c.sources.size === maxSources);
        if (leaders.length === 1) {
          winner = leaders[0] ?? null;
        }
      }
    }

    // 3c. Live non-carried official page beats a carried/static book or directory.
    if (winner === null) {
      const liveFresh = clusters.filter((c) => c.hasLivePage);
      const allOthersCarried =
        liveFresh.length === 1 && clusters.every((c) => c === liveFresh[0] || !c.hasNonCarried);
      if (allOthersCarried) {
        winner = liveFresh[0] ?? null;
      }
    }

    // 3d. Tie keeps the sitting holder already on file (if uniquely matched).
    if (winner === null) {
      const sittingMatches = clusters.filter((c) => c.matchesSitting);
      if (sittingMatches.length === 1) {
        winner = sittingMatches[0] ?? null;
      }
    }

    if (winner !== null) {
      const conflicts: AdjudicatedConflict[] = [];
      for (const c of clusters) {
        if (c === winner) continue;
        for (const m of c.members) {
          dropped.add(m);
          conflicts.push({
            value: m.name.slice(0, 500),
            source_url: m.proof.source_url,
            quote: m.proof.quote,
            checked_at: m.proof.checked_at,
          });
        }
      }
      if (conflicts.length > 0) {
        conflictsByOffice.set(officeKey, conflicts.slice(0, 5));
      }
      resolvedOffices.push(officeKey);
    }
  }

  if (canonicalMap.size === 0 && dropped.size === 0) {
    return {
      holdings: input.holdings,
      spellingsJoined: 0,
      resolvedOffices: [],
      conflictsByOffice,
    };
  }

  const nextHoldings: T[] = [];
  for (const h of input.holdings) {
    if (dropped.has(h)) continue;
    const canon = canonicalMap.get(h);
    if (canon === undefined) {
      nextHoldings.push(h);
    } else {
      nextHoldings.push({
        ...h,
        name: canon.name,
        first: canon.first,
        middle: canon.middle,
        last: canon.last,
        suffix: canon.suffix,
      });
    }
  }

  return {
    holdings: nextHoldings,
    spellingsJoined,
    resolvedOffices,
    conflictsByOffice,
  };
}

/**
 * List-transition check: when a pre-turnover baseline snapshot is available for an office, a
 * holder whose name did NOT appear on that pre-turnover list is new since the handover and must
 * not receive a calendar-only `term_ended_on` mark.
 */
export function isNewHolderSinceBaseline(input: {
  readonly name: string;
  readonly first?: string | null;
  readonly last?: string | null;
  readonly suffix?: string | null;
  readonly baselineNames: ReadonlySet<string> | undefined;
}): boolean {
  if (input.baselineNames === undefined || input.baselineNames.size === 0) {
    return false;
  }
  const key =
    nameKey(input.first ?? null, input.last ?? null) ??
    (() => {
      const parsed = parseName(input.name, 'auto');
      return nameKey(parsed.first, parsed.last);
    })();
  if (key !== null && input.baselineNames.has(key)) {
    return false;
  }
  for (const priorName of input.baselineNames) {
    if (
      samePersonSpelling(
        { name: priorName },
        { name: input.name, ...(input.suffix !== undefined ? { suffix: input.suffix } : {}) },
      )
    ) {
      return false;
    }
  }
  return true;
}
