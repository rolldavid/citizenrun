// The named-entity table and the committee facts (PIPE-money-entities): who gets a
// row, the fields and their proof, rule M, platforms, the owner's groups, the entity links, the
// receipts mix and the review queues. `buildEntities` is pure; `gatherEntityEvidence` is the one
// place this module reads the network or the bucket (Form 1, OpenFEC and own-words pages).
import { kebab, looksPersonal } from '@citizenrun/shared';
import {
  BDonorEntityNameSchema,
  BDonorEntitySchema,
  BEntityGroupSchema,
  BEntityLinkSchema,
} from '@citizenrun/shared/kinds';
import { entityKey, entityLinkKey, entitySpellingKey, filerKey } from '@citizenrun/shared/funding';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { isQuoteGrounded, textKeys } from '../extract/grounding.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { checkDisplayNames } from '../lib/data-files-funding.ts';
import type { DisplayNameFinding, FundingFiles } from '../lib/data-files-funding.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../sources/fec-raw/mapping.ts';
import { readFiling } from '../sources/fec-raw/reader.ts';
import { affiliatedCommitteeNames } from '../sources/fec/openfec.ts';
import { committeeMaster } from './committee-master.ts';
import { deletePostedFiling, fetchPostedFiling } from './posted.ts';
import { FilingLogEntrySchema } from './types.ts';
import type {
  BDonorEntity,
  BDonorEntityName,
  BEntityGroup,
  BEntityLink,
  BMoneyReceipt,
  CmRow,
  CommitteeSummaryRow,
  CommitteeTxnRow,
  ConduitBasis,
  ConduitRecord,
  FilingLogEntry,
  LinkQueueItem,
} from './types.ts';

export type { DisplayNameFinding };

/** What a committee's raw Form 1 says on line 6: the connected organisation and its box. */
export type Form1Fact = {
  connectedOrgName: string | null;
  relationship: string | null;
  fileNumber: number;
};

export type EntityInputs = {
  cycles: readonly number[];
  currentCycle: number;
  /** `${cycle}|${committeeId}`. */
  cm: ReadonlyMap<string, CmRow>;
  lobbyist: ReadonlyMap<string, boolean>;
  /** Every direct, raw and spending row of the build. */
  rows: readonly BMoneyReceipt[];
  /** Direct-type giving to every candidate committee (raw own rows, else coded rows). */
  ownGivingCents(committeeId: string, cycle: number): number;
  /** Raw earmark rows, every recipient. */
  earmarkedCents(committeeId: string, cycle: number): number;
  /** The spender's periodic total, held spenders excluded. */
  ieAfterScreenCents(committeeId: string, cycle: number): number;
  conduits: readonly ConduitRecord[];
  /** `oth` 18G and 24G rows. */
  transfers: readonly CommitteeTxnRow[];
  orgPairs: readonly { recipient: string; orgName: string; cents: number; cycle: number }[];
  /** `${cycle}|${committeeId}`. */
  fiveOrMore: ReadonlyMap<string, boolean>;
  /** `${cycle}|${committeeId}`. */
  summaries: ReadonlyMap<string, CommitteeSummaryRow>;
  form1: ReadonlyMap<string, Form1Fact>;
  apiNames: ReadonlyMap<string, string | null> | null;
  platforms: FundingFiles['platforms'];
  platformCandidates: readonly LinkQueueItem[];
  groups: FundingFiles['groups'];
  displayNames: FundingFiles['displayNames'];
  /** `${entity}|${quoteUrl}`. */
  groundedQuotes: ReadonlyMap<string, { grounded: boolean; savedCopySha256: string | null }>;
  /** By entity key: the last published bundle's rule-M qualification. */
  previousMajor: ReadonlyMap<
    string,
    { cycle: number; channel: 'direct' | 'independent' | 'earmarked'; cents: number }
  >;
  ruleM: FundingFiles['ruleM'];
  /** Committees with a topic hit or a listed or withdrawn topic decision (PIPE-money-topics). */
  topicCommitteeIds: ReadonlySet<string>;
  now: string;
};

export type ReceiptsMix = {
  receiptsCents: number | null;
  individualsCents: number | null;
  orgsCents: number | null;
  contributors: number | null;
};

export type EntityBuild = {
  entities: BDonorEntity[];
  names: BDonorEntityName[];
  groups: BEntityGroup[];
  links: BEntityLink[];
  withheldTransferNames: number;
  /** By filer key, `<entity key>|<cycle>`. */
  receiptsMix: Map<string, ReceiptsMix>;
  queues: {
    displayNames: string[];
    groups: string[];
    platformCandidates: LinkQueueItem[];
    quotesFailed: string[];
  };
  findings: DisplayNameFinding[];
  /** Entity keys a row or a decision names whose committee has no usable committee-master row. */
  missing: string[];
};

/** $1,000,000: a funder at or above it in a cycle is named whatever its share. */
export const FUNDER_FLOOR_CENTS = 100_000_000;
/** 10% of the committee's receipts, in basis points. */
export const FUNDER_SHARE_BP = 1000;

const PARTY_TYPES = new Set(['X', 'Y', 'Z']);
const CANDIDATE_TYPES = new Set(['H', 'S', 'P']);
const MIX_TYPES = new Set(['O', 'V', 'W']);
const COMMITTEE_TYPES = new Set([
  'C',
  'D',
  'E',
  'H',
  'I',
  'N',
  'O',
  'P',
  'Q',
  'S',
  'U',
  'V',
  'W',
  'X',
  'Y',
  'Z',
]);
const ORG_TYPES = new Set(['C', 'L', 'M', 'T', 'V', 'W']);
const CONDUIT_ORDER: readonly ConduitBasis[] = [
  'recipient_15e',
  'conduit_24t_24i',
  'bulk_earmark_text',
  'line23_gap',
];

/** Form 1 line 6 boxes (the FEC's relationship codes) as the four values of connected_org_relationship. */
const RELATIONSHIPS: Readonly<Record<string, BDonorEntity['connected_org_relationship']>> = {
  ORG: 'connected_organization',
  AFF: 'affiliated_committee',
  JFR: 'joint_fundraising_representative',
  LPS: 'leadership_pac_sponsor',
};

/** A Form 1 line 6 value: the raw reader already gives the bundle's vocabulary; a bare FEC code is mapped. */
function relationshipOf(value: string): BDonorEntity['connected_org_relationship'] {
  const trimmed = value.trim();
  const known = Object.values(RELATIONSHIPS).find((v) => v === trimmed);
  return known ?? RELATIONSHIPS[trimmed.toUpperCase()] ?? null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A filed organisation name, or null for a blank field or `NONE`. */
function orgName(value: string | null | undefined): string | null {
  const name = (value ?? '').replace(/\s+/g, ' ').trim();
  return name === '' || name.toUpperCase() === 'NONE' || name.length > 300 ? null : name;
}

const nameKey = (name: string) => name.replace(/\s+/g, ' ').trim().toUpperCase();

const committeePage = (committeeId: string) => `https://www.fec.gov/data/committee/${committeeId}/`;
const reportView = (committeeId: string, fileNumber: number) =>
  `https://docquery.fec.gov/cgi-bin/forms/${committeeId}/${String(fileNumber)}/`;

function orgKeyOf(name: string): string | null {
  const slug = kebab(name);
  return slug === '' ? null : entityKey({ kind: 'org', slug });
}

type MajorFact = { cycle: number; channel: 'direct' | 'independent' | 'earmarked'; cents: number };

/** One giver-to-recipient transfer pair of a cycle, from either filer's report. */
type TransferPair = {
  cycle: number;
  giver: string;
  recipient: string;
  cents: number;
  filer: string;
  fileNumber: number;
};

/** Each affiliated transfer once: the giver's own 24G report, else the recipient's 18G. */
function transferPairs(transfers: readonly CommitteeTxnRow[]): TransferPair[] {
  type Side = { cents: number; fileNumber: number };
  const sides = new Map<string, { giver: Side | null; recipient: Side | null }>();
  for (const row of transfers) {
    if (row.memo || row.otherId === null || row.otherId === row.committeeId) {
      continue;
    }
    let giver: string;
    let recipient: string;
    let side: 'giver' | 'recipient';
    if (row.transactionType === '24G') {
      giver = row.committeeId;
      recipient = row.otherId;
      side = 'giver';
    } else if (row.transactionType === '18G') {
      giver = row.otherId;
      recipient = row.committeeId;
      side = 'recipient';
    } else {
      continue;
    }
    const key = `${String(row.cycle)}|${giver}|${recipient}`;
    const entry = sides.get(key) ?? { giver: null, recipient: null };
    const current = entry[side] ?? { cents: 0, fileNumber: 0 };
    entry[side] = {
      cents: current.cents + row.amountCents,
      fileNumber: Math.max(current.fileNumber, row.fileNumber),
    };
    sides.set(key, entry);
  }
  const out: TransferPair[] = [];
  for (const [key, entry] of sides) {
    const [cycle = '', giver = '', recipient = ''] = key.split('|');
    const use = entry.giver !== null && entry.giver.cents > 0 ? 'giver' : 'recipient';
    const side = entry[use];
    if (side === null || side.cents <= 0) {
      continue;
    }
    out.push({
      cycle: Number(cycle),
      giver,
      recipient,
      cents: side.cents,
      filer: use === 'giver' ? giver : recipient,
      fileNumber: side.fileNumber,
    });
  }
  return out.sort((a, b) =>
    byteOrder(
      `${a.giver}|${a.recipient}|${String(a.cycle)}`,
      `${b.giver}|${b.recipient}|${String(b.cycle)}`,
    ),
  );
}

/**
 * A committee's connected organisation and where it was read: `bulk_cm` when the master's field
 * is filled, else `api`, else `form1` (not for a joint fundraising representative). A joint
 * fundraising or candidate committee named in the field is ignored. The one rule `buildEntities`
 * and the topic step share.
 */
export function connectedOrgResolver(
  inputs: Pick<EntityInputs, 'cm' | 'apiNames' | 'form1'>,
): (row: CmRow) => { name: string; source: 'bulk_cm' | 'api' | 'form1' } | null {
  const notAnOrganisation = new Set<string>();
  for (const row of inputs.cm.values()) {
    if (row.designation === 'J' || (row.type !== null && CANDIDATE_TYPES.has(row.type))) {
      notAnOrganisation.add(nameKey(row.name));
    }
  }
  const usableOrg = (value: string | null | undefined): string | null => {
    const name = orgName(value);
    return name === null || notAnOrganisation.has(nameKey(name)) ? null : name;
  };
  return (row) => {
    const id = row.committeeId;
    const form1 = inputs.form1.get(id) ?? null;
    const relationship =
      form1?.relationship === null || form1 === null ? null : relationshipOf(form1.relationship);
    const bulk = usableOrg(row.connectedOrgName);
    if (bulk !== null) {
      return { name: bulk, source: 'bulk_cm' };
    }
    const api = inputs.apiNames === null ? null : usableOrg(inputs.apiNames.get(id));
    if (api !== null) {
      return { name: api, source: 'api' };
    }
    const fromForm1 =
      form1 === null || relationship === 'joint_fundraising_representative'
        ? null
        : usableOrg(form1.connectedOrgName);
    return fromForm1 === null ? null : { name: fromForm1, source: 'form1' };
  };
}

/**
 * An off-graph transfer must carry its recipient's filed name, verbatim. If
 * that field resembles contact information it is not a publishable label.
 * Withhold the relationship rather than editing the name. Count it without
 * returning the offending text or a row-level diagnostic. The privacy gate
 * still runs on every field of every output, including linked committees.
 */
export function safeTransferNames(links: readonly BEntityLink[]) {
  const kept = links.filter(
    (link) =>
      !(
        link.link_type === 'transfer_to' &&
        link.to_entity_key === null &&
        link.to_committee_id !== null &&
        link.to_name !== null &&
        looksPersonal(link.to_name)
      ),
  );
  return { links: kept, withheldTransferNames: links.length - kept.length };
}

/** Builds the entities, their names, groups and links, the receipts mix and the queues. */
export function buildEntities(inputs: EntityInputs): EntityBuild {
  const buildDate = inputs.now.slice(0, 10);
  const current = inputs.currentCycle;
  const loaded = [...inputs.cycles].sort((a, b) => a - b);

  const masterOf = committeeMaster(inputs.cm, current);
  const spellingsOf = new Map<string, Set<string>>();
  for (const row of inputs.cm.values()) {
    const spellings = spellingsOf.get(row.committeeId) ?? new Set<string>();
    spellings.add(row.name);
    spellingsOf.set(row.committeeId, spellings);
  }
  const nameOf = (id: string, cycle: number): string | null =>
    inputs.cm.get(`${String(cycle)}|${id}`)?.name ?? masterOf(id)?.name ?? null;

  const connectedOrgOf = connectedOrgResolver(inputs);

  const platformEntry = new Map(inputs.platforms.map((p) => [p.entity, p]));
  const groupOf = new Map<string, FundingFiles['groups'][number]>();
  for (const group of inputs.groups) {
    for (const member of group.members) {
      groupOf.set(member.entity, group);
    }
  }
  const displayEntry = new Map(inputs.displayNames.map((d) => [d.entity, d]));

  // --- rule M ---
  const ruleM = inputs.ruleM;
  const outsideRuleM = (id: string): boolean => {
    const row = masterOf(id);
    const type = row?.type ?? null;
    const designation = row?.designation ?? null;
    return (
      row === null ||
      (type !== null && (PARTY_TYPES.has(type) || CANDIDATE_TYPES.has(type))) ||
      designation === 'P' ||
      designation === 'A' ||
      designation === 'D' ||
      platformEntry.has(`fec:${id}`)
    );
  };
  const ruleMCycles = [current, current - 2].filter((cycle) => loaded.includes(cycle));
  const majorOf = new Map<string, MajorFact>();
  const ruleMDomain = new Set<string>();
  for (const row of inputs.cm.values()) {
    if (ruleMCycles.includes(row.cycle)) {
      ruleMDomain.add(row.committeeId);
    }
  }
  for (const id of ruleMDomain) {
    if (outsideRuleM(id)) {
      continue;
    }
    for (const cycle of ruleMCycles) {
      const bars: MajorFact[] = [
        { cycle, channel: 'direct', cents: inputs.ownGivingCents(id, cycle) },
        { cycle, channel: 'independent', cents: inputs.ieAfterScreenCents(id, cycle) },
        { cycle, channel: 'earmarked', cents: inputs.earmarkedCents(id, cycle) },
      ];
      const threshold = {
        direct: ruleM.direct_cents,
        independent: ruleM.independent_cents,
        earmarked: ruleM.earmarked_cents,
      };
      const reached = bars.find((bar) => bar.cents >= threshold[bar.channel]);
      if (reached !== undefined) {
        majorOf.set(id, reached);
        break;
      }
    }
  }
  // A committee major in a cycle stays major for that cycle and the next (kept_for).
  for (const [key, fact] of inputs.previousMajor) {
    const id = key.startsWith('fec:') ? key.slice(4) : key;
    if (
      !majorOf.has(id) &&
      fact.cycle >= current - 2 &&
      fact.cycle <= current &&
      !outsideRuleM(id)
    ) {
      majorOf.set(id, fact);
    }
  }

  // --- who gets a row ---
  const committees = new Set<string>();
  for (const row of inputs.rows) {
    if (row.entity_key.startsWith('fec:')) {
      committees.add(row.entity_key.slice(4));
    }
  }
  for (const id of majorOf.keys()) {
    committees.add(id);
  }
  for (const entity of groupOf.keys()) {
    committees.add(entity.slice(4));
  }
  // From 15, every committee on a topic list or in a topic queue that `cm` holds (a committee it
  // does not hold is already queued `committee_unknown` by the topic step).
  for (const id of inputs.topicCommitteeIds) {
    if (masterOf(id) !== null) {
      committees.add(id);
    }
  }
  // From 16, every committee of platforms.yaml that `cm` holds: the platform list (E-FND-04) and
  // the `platform_totals` entries (money_gate_09) name it, and it never has a row of its own.
  for (const platform of inputs.platforms) {
    const id = /^fec:(C\d{8})$/.exec(platform.entity)?.[1];
    if (id !== undefined && masterOf(id) !== null) {
      committees.add(id);
    }
  }

  type OrgFact = { name: string; sourceUrl: string; quote: string };
  const orgs = new Map<string, OrgFact>();
  const addOrg = (name: string, sourceUrl: string, quote: string): string | null => {
    const key = orgKeyOf(name);
    if (key !== null && !orgs.has(key)) {
      orgs.set(key, { name, sourceUrl, quote });
    }
    return key;
  };

  // Funders of rule-M committees: 10% of receipts or $1,000,000 in a cycle.
  const pairs = transferPairs(inputs.transfers);
  type Funder = { cycle: number; to: string; toKey: string; cents: number; sourceUrl: string };
  const funders: Funder[] = [];
  const funds = (cents: number, receipts: number): boolean =>
    cents >= FUNDER_FLOOR_CENTS || cents * 10_000 >= receipts * FUNDER_SHARE_BP;
  for (const id of [...majorOf.keys()].sort()) {
    for (const cycle of loaded) {
      const receipts = inputs.summaries.get(`${String(cycle)}|${id}`)?.totalReceiptsCents ?? null;
      if (receipts === null || receipts <= 0) {
        // A funding share needs the committee's receipts; with none known no funder is named.
        continue;
      }
      const byOrg = new Map<string, { name: string; cents: number }>();
      for (const pair of inputs.orgPairs) {
        const name = orgName(pair.orgName);
        const key = name === null ? null : orgKeyOf(name);
        if (pair.recipient !== id || pair.cycle !== cycle || name === null || key === null) {
          continue;
        }
        const entry = byOrg.get(key) ?? { name, cents: 0 };
        entry.cents += pair.cents;
        if (byteOrder(name, entry.name) < 0) {
          entry.name = name;
        }
        byOrg.set(key, entry);
      }
      for (const [key, { name, cents }] of byOrg) {
        if (funds(cents, receipts)) {
          const sourceUrl = `${committeePage(id)}?cycle=${String(cycle)}`;
          addOrg(name, sourceUrl, `CMTE_ID=${id}|CONTRIBUTOR_NAME=${name}`);
          funders.push({ cycle, to: id, toKey: key, cents, sourceUrl });
        }
      }
      for (const pair of pairs) {
        if (
          pair.recipient === id &&
          pair.cycle === cycle &&
          funds(pair.cents, receipts) &&
          masterOf(pair.giver) !== null
        ) {
          committees.add(pair.giver);
          funders.push({
            cycle,
            to: id,
            toKey: `fec:${pair.giver}`,
            cents: pair.cents,
            sourceUrl: reportView(pair.filer, pair.fileNumber),
          });
        }
      }
    }
  }

  // --- the committee rows ---
  const findings = checkDisplayNames(inputs.displayNames, (key) =>
    key.startsWith('fec:') ? (masterOf(key.slice(4))?.name ?? null) : null,
  );
  const refused = new Set(findings.map((f) => f.entity));
  const conduitBasis = new Map<string, Set<ConduitBasis>>();
  for (const record of inputs.conduits) {
    if (!loaded.includes(record.cycle)) {
      continue;
    }
    const set = conduitBasis.get(record.committeeId) ?? new Set<ConduitBasis>();
    for (const basis of record.basis) {
      set.add(basis);
    }
    conduitBasis.set(record.committeeId, set);
  }

  const entities: BDonorEntity[] = [];
  const names: BDonorEntityName[] = [];
  const missing: string[] = [];
  const built = new Set<string>();
  type Connected = {
    name: string;
    key: string | null;
    viaForm1: boolean;
    relationship: BDonorEntity['connected_org_relationship'];
  };
  const connectedOf = new Map<string, Connected>();

  for (const id of [...committees].sort()) {
    const key = `fec:${id}`;
    const row = masterOf(id);
    if (
      row === null ||
      row.type === null ||
      !COMMITTEE_TYPES.has(row.type) ||
      row.designation === null
    ) {
      missing.push(key);
      continue;
    }
    const orgType = row.orgType !== null && ORG_TYPES.has(row.orgType) ? row.orgType : null;
    const form1 = inputs.form1.get(id) ?? null;
    const relationship =
      form1?.relationship === null || form1 === null ? null : relationshipOf(form1.relationship);
    const connected = connectedOrgOf(row);
    const identity = `CMTE_ID=${id}|CMTE_NM=${row.name}|CMTE_TP=${row.type}|CMTE_DSGN=${row.designation}|ORG_TP=${row.orgType ?? ''}`;
    const proof = (sourceUrl: string, quote = identity) => ({
      source_url: sourceUrl,
      quote,
      confidence: 'high' as const,
      checked_at: inputs.now,
    });
    const page = committeePage(id);
    const fieldMeta: Record<string, ReturnType<typeof proof>> = {
      name_as_filed: proof(page),
      fec_committee_type: proof(page),
      fec_designation: proof(page),
    };
    if (orgType !== null) {
      fieldMeta.fec_org_type = proof(page);
    }
    if (connected !== null) {
      fieldMeta.connected_org_name =
        connected.source === 'form1' && form1 !== null
          ? proof(
              reportView(id, form1.fileNumber),
              `FORM=F1|FILE_NUMBER=${String(form1.fileNumber)}|CMTE_ID=${id}|AFFILIATED_COMMITTEE_NAME=${connected.name}`,
            )
          : connected.source === 'api'
            ? proof(page, `committee_id=${id}|affiliated_committee_name=${connected.name}`)
            : proof(page, `${identity}|CONNECTED_ORG_NM=${connected.name}`);
      connectedOf.set(id, {
        name: connected.name,
        key: null,
        viaForm1: connected.source === 'form1',
        relationship,
      });
    }
    const platform = platformEntry.get(key);
    const major = platform === undefined ? majorOf.get(id) : undefined;
    const basis = platform === undefined ? conduitBasis.get(id) : undefined;
    const display = refused.has(key) ? undefined : displayEntry.get(key);
    const group = groupOf.get(key);
    const reviewed = [display?.decided_on, group?.decided_on]
      .filter((d) => d !== undefined)
      .sort()
      .pop();
    entities.push(
      BDonorEntitySchema.parse({
        source_key: key,
        entity_type: 'fec_committee',
        scope: 'federal',
        fec_committee_id: id,
        name_as_filed: row.name,
        display_name: display?.display_name ?? null,
        display_name_on: display?.decided_on ?? null,
        fec_committee_type: row.type,
        fec_designation: row.designation,
        fec_org_type: orgType,
        connected_org_name: connected?.name ?? null,
        connected_org_source: connected?.source ?? null,
        connected_org_relationship: relationship,
        // True exactly when the designation is B (donor_entities_fec_fields_check).
        is_lobbyist_registrant: row.designation === 'B',
        is_conduit: basis !== undefined && basis.size > 0,
        conduit_basis:
          basis === undefined || basis.size === 0
            ? null
            : CONDUIT_ORDER.filter((b) => basis.has(b)),
        is_platform: platform !== undefined,
        platform_basis: platform?.basis ?? null,
        is_major: major !== undefined,
        major_channel: major?.channel ?? null,
        major_cycle: major?.cycle ?? null,
        major_amount_cents: major?.cents ?? null,
        group_key: group?.group ?? null,
        lda_registrant_ids: null,
        lda_registrant_name: null,
        lda_issue_codes: null,
        reviewed_on: reviewed ?? null,
        field_meta: fieldMeta,
      }),
    );
    built.add(key);
    const spellings = spellingsOf.get(id) ?? [];
    for (const spelling of [...spellings].sort(byteOrder)) {
      names.push(
        BDonorEntityNameSchema.parse({
          source_key: entitySpellingKey(key, spelling),
          entity_key: key,
          spelling,
          source: 'fec_master',
        }),
      );
    }
  }

  // --- entity links ---
  const links: BEntityLink[] = [];
  const linkBase = {
    to_committee_id: null,
    to_name: null,
    amount_cents: null,
    share_bp: null,
    quote: null,
    quote_url: null,
    quote_read_on: null,
    saved_copy_sha256: null,
  };
  const groupCandidates = new Set<string>();
  const inGroup = (id: string) => groupOf.has(`fec:${id}`);

  for (const [id, connected] of [...connectedOf].sort((a, b) => byteOrder(a[0], b[0]))) {
    if (connected.relationship !== null && connected.relationship !== 'connected_organization') {
      continue;
    }
    const form1 = inputs.form1.get(id);
    const sourceUrl =
      connected.viaForm1 && form1 !== undefined
        ? reportView(id, form1.fileNumber)
        : committeePage(id);
    const orgKey = addOrg(
      connected.name,
      sourceUrl,
      `CMTE_ID=${id}|CONNECTED_ORG_NM=${connected.name}`,
    );
    if (orgKey === null) {
      continue;
    }
    const linkKey = entityLinkKey({
      fromEntityKey: `fec:${id}`,
      linkType: 'connected_org',
      toKey: orgKey,
      cycle: null,
    });
    links.push({
      ...linkBase,
      source_key: linkKey,
      link_type: 'connected_org',
      from_entity_key: `fec:${id}`,
      to_entity_key: orgKey,
      cycle: null,
      source_url: sourceUrl,
      reviewed_on: buildDate,
    });
    if (connected.relationship === 'connected_organization' && majorOf.has(id) && !inGroup(id)) {
      groupCandidates.add(linkKey);
    }
  }

  for (const pair of pairs) {
    const giverKey = `fec:${pair.giver}`;
    const recipientKey = `fec:${pair.recipient}`;
    if (!built.has(giverKey)) {
      continue;
    }
    const sourceUrl = reportView(pair.filer, pair.fileNumber);
    if (built.has(recipientKey)) {
      const linkKey = entityLinkKey({
        fromEntityKey: giverKey,
        linkType: 'affiliated_transfer',
        toKey: recipientKey,
        cycle: pair.cycle,
      });
      links.push({
        ...linkBase,
        source_key: linkKey,
        link_type: 'affiliated_transfer',
        from_entity_key: giverKey,
        to_entity_key: recipientKey,
        cycle: pair.cycle,
        amount_cents: pair.cents,
        source_url: sourceUrl,
        reviewed_on: buildDate,
      });
      if (
        (majorOf.has(pair.giver) && !inGroup(pair.giver)) ||
        (majorOf.has(pair.recipient) && !inGroup(pair.recipient))
      ) {
        groupCandidates.add(linkKey);
      }
    }
    const toName = nameOf(pair.recipient, pair.cycle);
    if (!built.has(recipientKey) && toName === null) {
      continue;
    }
    links.push({
      ...linkBase,
      source_key: entityLinkKey({
        fromEntityKey: giverKey,
        linkType: 'transfer_to',
        toKey: recipientKey,
        cycle: pair.cycle,
      }),
      link_type: 'transfer_to',
      from_entity_key: giverKey,
      to_entity_key: built.has(recipientKey) ? recipientKey : null,
      to_committee_id: built.has(recipientKey) ? null : pair.recipient,
      to_name: built.has(recipientKey) ? null : toName,
      cycle: pair.cycle,
      amount_cents: pair.cents,
      source_url: sourceUrl,
      reviewed_on: buildDate,
    });
  }

  for (const funder of funders) {
    const fromKey = `fec:${funder.to}`;
    if (!built.has(fromKey) || (funder.toKey.startsWith('fec:') && !built.has(funder.toKey))) {
      continue;
    }
    const receipts =
      inputs.summaries.get(`${String(funder.cycle)}|${funder.to}`)?.totalReceiptsCents ?? null;
    if (receipts === null || receipts <= 0) {
      // A share needs the committee's receipts; with none known no share is written.
      continue;
    }
    const share = Number((BigInt(funder.cents) * 10_000n) / BigInt(receipts));
    links.push({
      ...linkBase,
      source_key: entityLinkKey({
        fromEntityKey: fromKey,
        linkType: 'funded_by',
        toKey: funder.toKey,
        cycle: funder.cycle,
      }),
      link_type: 'funded_by',
      from_entity_key: fromKey,
      to_entity_key: funder.toKey,
      cycle: funder.cycle,
      amount_cents: funder.cents,
      share_bp: Math.min(share, 10_000),
      source_url: funder.sourceUrl,
      reviewed_on: buildDate,
    });
  }

  // Own words: only a quote grounded on its saved page is written.
  const quotesFailed = new Set<string>();
  for (const group of inputs.groups) {
    for (const member of group.members) {
      if (member.evidence !== 'own_words' || member.quote === null || member.quote_url === null) {
        continue;
      }
      const grounded = inputs.groundedQuotes.get(`${member.entity}|${member.quote_url}`);
      if (
        grounded?.grounded !== true ||
        grounded.savedCopySha256 === null ||
        !built.has(member.entity)
      ) {
        quotesFailed.add(`${member.entity}|${member.quote_url}`);
        continue;
      }
      const orgKey = addOrg(
        group.name,
        member.quote_url,
        `GROUP=${group.group}|NAME=${group.name}`,
      );
      if (orgKey === null) {
        continue;
      }
      links.push({
        ...linkBase,
        source_key: entityLinkKey({
          fromEntityKey: member.entity,
          linkType: 'own_words',
          toKey: orgKey,
          cycle: null,
        }),
        link_type: 'own_words',
        from_entity_key: member.entity,
        to_entity_key: orgKey,
        cycle: null,
        quote: member.quote,
        quote_url: member.quote_url,
        quote_read_on: member.read_on,
        saved_copy_sha256: grounded.savedCopySha256,
        source_url: member.quote_url,
        reviewed_on: group.decided_on,
      });
    }
  }
  for (const platform of inputs.platforms) {
    if (platform.basis !== 'own_words' || platform.quote_url === null) {
      continue;
    }
    const grounded = inputs.groundedQuotes.get(`${platform.entity}|${platform.quote_url}`);
    if (grounded?.grounded !== true) {
      quotesFailed.add(`${platform.entity}|${platform.quote_url}`);
    }
  }

  // The organisations: connected organisations, funders and own-words sources.
  for (const [key, fact] of [...orgs].sort((a, b) => byteOrder(a[0], b[0]))) {
    entities.push(
      BDonorEntitySchema.parse({
        source_key: key,
        entity_type: 'organisation',
        scope: 'federal',
        fec_committee_id: null,
        name_as_filed: fact.name,
        display_name: null,
        display_name_on: null,
        fec_committee_type: null,
        fec_designation: null,
        fec_org_type: null,
        connected_org_name: null,
        connected_org_source: null,
        connected_org_relationship: null,
        is_lobbyist_registrant: null,
        is_conduit: null,
        conduit_basis: null,
        is_platform: null,
        platform_basis: null,
        is_major: null,
        major_channel: null,
        major_cycle: null,
        major_amount_cents: null,
        group_key: null,
        lda_registrant_ids: null,
        lda_registrant_name: null,
        lda_issue_codes: null,
        reviewed_on: null,
        field_meta: {
          name_as_filed: {
            source_url: fact.sourceUrl,
            quote: fact.quote,
            confidence: 'high',
            checked_at: inputs.now,
          },
        },
      }),
    );
  }

  // A link an upheld dispute names in a group's excluded_facts is not written.
  const excluded = new Set(inputs.groups.flatMap((g) => g.excluded_facts));
  const keptLinks = links
    .filter((link) => !excluded.has(link.source_key))
    .map((link) => BEntityLinkSchema.parse(link))
    .sort((a, b) => byteOrder(a.source_key, b.source_key));

  // --- groups: only by an owner decision ---
  const groups = inputs.groups
    .map((g) =>
      BEntityGroupSchema.parse({
        source_key: g.group,
        name: g.name,
        reviewed_on: g.decided_on,
      }),
    )
    .sort((a, b) => byteOrder(a.source_key, b.source_key));

  // --- receipts mix, for super PACs and hybrid PACs ---
  const receiptsMix = new Map<string, ReceiptsMix>();
  for (const id of [...committees].sort()) {
    if (!built.has(`fec:${id}`)) {
      continue;
    }
    for (const cycle of loaded) {
      const row = inputs.cm.get(`${String(cycle)}|${id}`);
      if (row?.type === null || row === undefined || !MIX_TYPES.has(row.type)) {
        continue;
      }
      const summary = inputs.summaries.get(`${String(cycle)}|${id}`) ?? null;
      const five = inputs.fiveOrMore.get(`${String(cycle)}|${id}`) === true;
      let orgCents = 0;
      for (const pair of inputs.orgPairs) {
        if (pair.recipient === id && pair.cycle === cycle) {
          orgCents += pair.cents;
        }
      }
      const individuals = summary?.individualContributionsCents ?? null;
      const committeesIn =
        summary === null ||
        summary.otherCommitteeContributionsCents === null ||
        summary.partyContributionsCents === null
          ? null
          : summary.otherCommitteeContributionsCents + summary.partyContributionsCents;
      receiptsMix.set(filerKey(`fec:${id}`, cycle), {
        receiptsCents: summary?.totalReceiptsCents ?? null,
        // The five rule: no shares and no count under five itemised individual contributors.
        individualsCents: five && individuals !== null ? Math.max(0, individuals - orgCents) : null,
        orgsCents: five && committeesIn !== null ? committeesIn + orgCents : null,
        contributors: five ? 5 : null,
      });
    }
  }

  // --- queues ---
  const platformIds = new Set(inputs.platforms.map((p) => p.entity.slice(4)));
  const majorKeys = [...majorOf.keys()].map((id) => `fec:${id}`).filter((key) => built.has(key));
  return {
    entities: entities.sort((a, b) => byteOrder(a.source_key, b.source_key)),
    names: names.sort((a, b) => byteOrder(a.source_key, b.source_key)),
    groups,
    ...safeTransferNames(keptLinks),
    receiptsMix,
    queues: {
      displayNames: majorKeys.filter((key) => !displayEntry.has(key)).sort(byteOrder),
      groups: [...groupCandidates].filter((key) => !excluded.has(key)).sort(byteOrder),
      platformCandidates: inputs.platformCandidates.filter(
        (item) =>
          item.kind === 'platform_candidate' &&
          item.committeeId !== null &&
          !platformIds.has(item.committeeId),
      ),
      quotesFailed: [...quotesFailed].sort(byteOrder),
    },
    findings,
    missing,
  };
}

// --- evidence: Form 1, OpenFEC and own-words pages ---------------------------------------------

export type EntityEvidence = {
  form1: EntityInputs['form1'];
  groundedQuotes: EntityInputs['groundedQuotes'];
  apiNames: EntityInputs['apiNames'];
  lookupsSkipped: string[];
};

/** The newest Form 1 of each committee in the filings log. */
async function newestForm1(ctx: RunContext): Promise<Map<string, FilingLogEntry>> {
  const out = new Map<string, FilingLogEntry>();
  const found = await ctx.bucket.getStream(bucketKeys.fundingStateKey('filings.ndjson.gz'));
  if (found === null) {
    return out;
  }
  const order = (e: FilingLogEntry) =>
    `${e.filedOn ?? e.coverageThrough ?? ''}|${String(e.fileNumber).padStart(8, '0')}`;
  for await (const entry of readNdjsonGz(found.body, FilingLogEntrySchema)) {
    if (!/^F1[NA]?$/.test(entry.form)) {
      continue;
    }
    const seen = out.get(entry.committeeId);
    if (seen === undefined || order(entry) > order(seen)) {
      out.set(entry.committeeId, entry);
    }
  }
  return out;
}

/**
 * The evidence `buildEntities` takes from outside the build: OpenFEC's connected organisation when
 * `FEC_API_KEY` is set, else each committee's newest Form 1 (read and deleted at once); and each
 * own-words quote of `groups.yaml` and `platforms.yaml`, grounded on a saved copy of its page. A
 * lookup not made is listed in `lookupsSkipped` for the run report (OI-datagov-key).
 */
export async function gatherEntityEvidence(
  ctx: RunContext,
  inputs: {
    needForm1: readonly string[];
    groups: FundingFiles['groups'];
    platforms: FundingFiles['platforms'];
  },
  mapping?: FecMapping,
): Promise<EntityEvidence> {
  const lookupsSkipped: string[] = [];
  const ids = [...new Set(inputs.needForm1)].sort();
  let apiNames: Map<string, string | null> | null = null;
  if (ids.length > 0) {
    const answer = await affiliatedCommitteeNames(ctx, ids);
    if (answer instanceof Map) {
      apiNames = answer;
    } else {
      lookupsSkipped.push(...ids.map((id) => `api:${id}:${answer.skipped}`));
    }
  }

  const form1 = new Map<string, Form1Fact>();
  const wanted = ids.filter((id) => apiNames === null || !apiNames.has(id));
  if (wanted.length > 0) {
    const log = await newestForm1(ctx);
    let stop = false;
    let fecMapping = mapping ?? null;
    for (const id of wanted) {
      const entry = log.get(id);
      if (stop || entry === undefined) {
        lookupsSkipped.push(`form1:${id}:${stop ? 'deferred' : 'not_in_log'}`);
        continue;
      }
      const req = { committeeId: id, fileNumber: entry.fileNumber, filedOn: entry.filedOn };
      const result = await fetchPostedFiling(ctx, req);
      if (result.kind !== 'ok') {
        stop = result.kind === 'deferred';
        lookupsSkipped.push(`form1:${id}:${result.kind}`);
        continue;
      }
      try {
        fecMapping ??= loadFecMapping(repoRoot());
        const read = readFiling(result.bytes, fecMapping, {
          fileNumber: entry.fileNumber,
          lines: ['F1'],
        });
        const row = read.kind === 'ok' ? read.rows.find((r) => r.type === 'F1') : undefined;
        if (row?.type === 'F1') {
          form1.set(id, {
            connectedOrgName: row.connectedOrgName,
            relationship: row.connectedOrgRelationship,
            fileNumber: entry.fileNumber,
          });
        } else {
          lookupsSkipped.push(`form1:${id}:unreadable`);
        }
      } finally {
        // The raw filing names people; it is deleted as soon as it is read (INV-86).
        await deletePostedFiling(ctx, req);
      }
    }
  }

  // Own-words quotes: each page fetched once, saved under the entity's private prefix, grounded.
  type Quote = { entity: string; quote: string; url: string };
  const quotes: Quote[] = [];
  for (const group of inputs.groups) {
    for (const member of group.members) {
      if (member.evidence === 'own_words' && member.quote !== null && member.quote_url !== null) {
        quotes.push({ entity: member.entity, quote: member.quote, url: member.quote_url });
      }
    }
  }
  for (const platform of inputs.platforms) {
    if (platform.basis === 'own_words' && platform.quote !== null && platform.quote_url !== null) {
      quotes.push({ entity: platform.entity, quote: platform.quote, url: platform.quote_url });
    }
  }
  const pages = new Map<
    string,
    { bytes: Uint8Array; sha256: string; contentType: string | null } | null
  >();
  const groundedQuotes = new Map<string, { grounded: boolean; savedCopySha256: string | null }>();
  let grounded = 0;
  for (const quote of quotes) {
    let page = pages.get(quote.url);
    if (page === undefined) {
      const result = await ctx.fetcher.fetch({ url: quote.url, class: 'crawl' });
      const bytes = result.kind === 'ok' ? await ctx.bucket.getBytes(result.cacheKey) : null;
      page =
        result.kind === 'ok' && bytes !== null
          ? { bytes, sha256: result.sha256, contentType: result.contentType }
          : null;
      pages.set(quote.url, page);
    }
    if (page === null) {
      groundedQuotes.set(`${quote.entity}|${quote.url}`, {
        grounded: false,
        savedCopySha256: null,
      });
      continue;
    }
    const contentType = page.contentType ?? 'text/html';
    await ctx.bucket.putBytes(
      bucketKeys.savedPageKey(quote.entity, page.sha256, 'html'),
      page.bytes,
      contentType,
    );
    await ctx.bucket.putBytes(
      bucketKeys.savedPageKey(quote.entity, page.sha256, 'json'),
      Buffer.from(
        JSON.stringify({
          url: quote.url,
          fetched_at: ctx.now.toISOString(),
          sha256: page.sha256,
          content_type: contentType,
        }),
      ),
      'application/json',
    );
    const text = /html/i.test(contentType)
      ? extractHtmlText(decodeHtml(page.bytes, page.contentType))
      : '';
    const ok = text !== '' && isQuoteGrounded(quote.quote, textKeys(text));
    grounded += ok ? 1 : 0;
    groundedQuotes.set(`${quote.entity}|${quote.url}`, {
      grounded: ok,
      savedCopySha256: page.sha256,
    });
  }
  ctx.log.info('money.entity_evidence', {
    api: apiNames?.size ?? 0,
    form1: form1.size,
    skipped: lookupsSkipped.length,
    quotes: quotes.length,
    grounded,
  });
  return { form1, groundedQuotes, apiNames, lookupsSkipped };
}
