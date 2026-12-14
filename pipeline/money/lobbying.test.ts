import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BDonorEntitySchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { LdaRegistrantsFileSchema } from '../lib/data-files-funding.ts';
import type { LdaRegistrantsFile } from '../lib/data-files-funding.ts';
import {
  HOUSE_LDA_FORMAT,
  addLd2Report,
  parseLd203Xml,
  parseLd2Xml,
} from '../sources/house-lda.ts';
import type { HouseLdaFormat, Ld203OrgReport, Ld2Registrant } from '../sources/house-lda.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { applyRegistrants, normalisePacName, proposeRegistrantLinks } from './lobbying.ts';
import { CmRowSchema } from './types.ts';
import type { BDonorEntity, CmRow } from './types.ts';

const FORMAT = HOUSE_LDA_FORMAT as HouseLdaFormat;
const LDA = join(import.meta.dirname, '..', 'sources', '__fixtures__', 'house-lda');
const OWN = join(import.meta.dirname, '__fixtures__', 'lobbying');
const MATCHED = 'C00030734';
const MATCHED_KEY = `fec:${MATCHED}`;
const LD2_CODES = ['ADV', 'ALC', 'BUD', 'CSP', 'GOV', 'TAX', 'TRD'];
const LD2_NAME = 'Distilled Spirits Council of the U.S., Inc.';

async function saved(name: string): Promise<string> {
  const { bytes } = await readSavedSample(join(LDA, name));
  return Buffer.from(bytes).toString('utf8');
}

/** The three organisation reports and the made-up lobbyist's report, through the parser. */
async function reports(): Promise<Ld203OrgReport[]> {
  const out: Ld203OrgReport[] = [];
  for (const file of [
    'ld203-org-701291235.xml',
    'ld203-org-701302124.xml',
    'ld203-org-701310213.xml',
  ]) {
    const read = parseLd203Xml(await saved(file), FORMAT, {
      filingId: file.slice('ld203-org-'.length, -'.xml'.length),
      year: 2026,
      period: 'MidYear',
    });
    if (typeof read !== 'string') {
      out.push(read);
    }
  }
  const lobbyist = parseLd203Xml(
    await readFile(join(LDA, 'zz-ld203-lobbyist.xml'), 'utf8'),
    FORMAT,
    {
      filingId: 'zz',
      year: 2026,
      period: 'MidYear',
    },
  );
  if (typeof lobbyist !== 'string') {
    out.push(lobbyist);
  }
  return out;
}

async function ld2(): Promise<Map<string, Ld2Registrant>> {
  const map = new Map<string, Ld2Registrant>();
  for (const file of ['ld2-301890185.xml', 'ld2-301917261.xml']) {
    const report = parseLd2Xml(await saved(file), FORMAT);
    if (report !== null) {
      addLd2Report(map, report);
    }
  }
  return map;
}

async function cm(): Promise<CmRow[]> {
  return z
    .array(CmRowSchema)
    .parse(JSON.parse(await readFile(join(OWN, 'zz-cm-excerpt.json'), 'utf8')));
}

async function reviewed(): Promise<LdaRegistrantsFile> {
  return LdaRegistrantsFileSchema.parse(
    parseYaml(await readFile(join(OWN, 'zz-lda-registrants.yaml'), 'utf8')),
  );
}

function entity(committeeId: string, name: string): BDonorEntity {
  return BDonorEntitySchema.parse({
    source_key: `fec:${committeeId}`,
    entity_type: 'fec_committee',
    scope: 'federal',
    fec_committee_id: committeeId,
    name_as_filed: name,
    display_name: null,
    display_name_on: null,
    fec_committee_type: 'Q',
    fec_designation: 'B',
    fec_org_type: null,
    connected_org_name: null,
    connected_org_source: null,
    connected_org_relationship: null,
    is_lobbyist_registrant: true,
    is_conduit: false,
    conduit_basis: null,
    is_platform: false,
    platform_basis: null,
    is_major: false,
    major_channel: null,
    major_cycle: null,
    major_amount_cents: null,
    group_key: null,
    lda_registrant_ids: null,
    lda_registrant_name: null,
    lda_issue_codes: null,
    reviewed_on: null,
    field_meta: {},
  });
}

async function entities(): Promise<BDonorEntity[]> {
  return (await cm()).map((row) => entity(row.committeeId, row.name));
}

const ALL_ENTITIES = new Set([MATCHED, 'C99999001', 'C99999002']);

function ld2Entry(name: string, filingDate: string, codes: string[]): Ld2Registrant {
  return {
    houseRegId: null,
    senateRegId: null,
    registrantName: name,
    filingDate,
    issueCodes: codes,
  };
}

describe('the LD-203 registrant link', () => {
  it("an organisation report's PAC name matches its committee and is queued, not linked", async () => {
    const before = await entities();
    const snapshot = JSON.stringify(before);
    const { queue, counts } = proposeRegistrantLinks({
      reports: await reports(),
      cm: await cm(),
      entityCommittees: ALL_ENTITIES,
      reviewed: [],
      ld2: await ld2(),
    });
    expect(counts).toEqual({ pacNames: 4, matched: 1, notEntity: 0, alreadyReviewed: 0 });
    expect(queue).toEqual([
      {
        committeeId: MATCHED,
        cmName: 'DISTILLED SPIRITS COUNCIL OF THE UNITED STATES INC POLITICAL ACTION COMMITTEE',
        cmCycle: 2026,
        designation: 'B',
        pacNameAsFiled: 'Distilled Spirits Council of the United States Inc PAC',
        normalised: 'DISTILLED SPIRITS COUNCIL OF UNITED STATES',
        registrant: { houseRegId: '31866', senateRegId: '12391', nameAsFiled: LD2_NAME },
        ld203: { filingId: '701291235', year: 2026, period: 'MidYear' },
        issueCodes: LD2_CODES,
        otherCommitteesWithSameName: [],
      },
    ]);
    // The queue sets nothing: with no reviewed entry every registrant field stays null.
    expect(JSON.stringify(before)).toBe(snapshot);
    const applied = applyRegistrants({
      entities: before,
      reviewed: [],
      reports: await reports(),
      ld2: await ld2(),
    });
    expect(
      applied.entities.every(
        (e) => e.lda_registrant_ids === null && e.lda_registrant_name === null,
      ),
    ).toBe(true);
    expect(applied.notFound).toEqual([]);
  });

  it("an individual lobbyist's report produces nothing", async () => {
    const parsed = await reports();
    expect(parsed.map((r) => r.filingId)).toEqual(['701291235', '701302124', '701310213']);
    // A committee named as the made-up lobbyist's PAC, an entity of the build, is still never queued.
    const rows = [
      ...(await cm()),
      {
        ...(await cm())[1],
        committeeId: 'C99999003',
        name: 'FIXTURE LOBBYIST LEADERSHIP PAC',
      } as CmRow,
    ];
    const { queue, counts } = proposeRegistrantLinks({
      reports: parsed,
      cm: rows,
      entityCommittees: new Set([...ALL_ENTITIES, 'C99999003']),
      reviewed: [],
      ld2: null,
    });
    expect(queue.map((item) => item.committeeId)).toEqual([MATCHED]);
    expect(counts.pacNames).toBe(4);
    expect(JSON.stringify(queue)).not.toContain('Lobbyist');
  });

  it("normalisePacName: 'Fixture Corp. Political Action Committee (PAC)' and 'FIXTURE CORP PAC' give the same key; '&' becomes AND; 'P.A.C.' drops", () => {
    expect(normalisePacName('Fixture Corp. Political Action Committee (PAC)')).toBe('FIXTURE');
    expect(normalisePacName('FIXTURE CORP PAC')).toBe('FIXTURE');
    expect(normalisePacName('Fixture P.A.C. Inc')).toBe('FIXTURE');
    expect(normalisePacName('The Fixture Political Action Committee')).toBe('FIXTURE');
    expect(normalisePacName('Fixture & Sons Fund')).toBe('FIXTURE AND SONS');
    expect(normalisePacName('Fixture&Sons')).toBe('FIXTURE AND SONS');
    expect(normalisePacName('Fixturé  Café, LLC')).toBe('FIXTURE CAFE');
    expect(normalisePacName('P.A.C.')).toBe('');
    // A near match is not a match: the words that stay must be equal.
    expect(normalisePacName('Fixture Corporation Employees PAC')).not.toBe(
      normalisePacName('Fixture Corp PAC'),
    );
  });

  it("a PAC name that matches a committee outside the build's entities is counted notEntity and not queued", async () => {
    const { queue, counts } = proposeRegistrantLinks({
      reports: await reports(),
      cm: await cm(),
      entityCommittees: new Set(['C99999001', 'C99999002']),
      reviewed: [],
      ld2: await ld2(),
    });
    expect(queue).toEqual([]);
    expect(counts).toEqual({ pacNames: 4, matched: 1, notEntity: 1, alreadyReviewed: 0 });
  });

  it('several committees of one normalised name are each queued with the others named', async () => {
    const rows = [
      ...(await cm()),
      {
        ...(await cm())[1],
        cycle: 2024,
        committeeId: 'C99999004',
        name: 'Distilled Spirits Council of The United States PAC',
      } as CmRow,
    ];
    const { queue } = proposeRegistrantLinks({
      reports: await reports(),
      cm: rows,
      entityCommittees: new Set([...ALL_ENTITIES, 'C99999004']),
      reviewed: [],
      ld2: null,
    });
    expect(
      queue.map((item) => [
        item.committeeId,
        item.otherCommitteesWithSameName,
        item.cmCycle,
        item.issueCodes,
      ]),
    ).toEqual([
      [MATCHED, ['C99999004'], 2026, null],
      ['C99999004', [MATCHED], 2024, null],
    ]);
  });

  it('a reviewed entry is not queued again and applyRegistrants sets lda_registrant_ids, lda_registrant_name from the newest LD-2 and lda_issue_codes', async () => {
    const file = await reviewed();
    const proposed = proposeRegistrantLinks({
      reports: await reports(),
      cm: await cm(),
      entityCommittees: ALL_ENTITIES,
      reviewed: file,
      ld2: await ld2(),
    });
    expect(proposed.queue).toEqual([]);
    expect(proposed.counts.alreadyReviewed).toBe(1);

    // The older LD-2 report filed under another name and code; the LD-203 report under a third name.
    const map = await ld2();
    const older = parseLd2Xml(await saved('ld2-301890185.xml'), FORMAT) as Ld2Registrant;
    addLd2Report(map, { ...older, registrantName: 'Fixture Former Name', issueCodes: ['AAA'] });
    const ld203 = (await reports()).map((r) =>
      r.houseRegId === '31866' ? { ...r, organisationName: 'Fixture LD-203 Name' } : r,
    );
    const applied = applyRegistrants({
      entities: await entities(),
      reviewed: file,
      reports: ld203,
      ld2: map,
    });
    const linked = applied.entities.find((e) => e.source_key === MATCHED_KEY);
    expect(linked).toMatchObject({
      lda_registrant_ids: ['31866'],
      lda_registrant_name: LD2_NAME,
      lda_issue_codes: ['AAA', ...LD2_CODES],
    });
    expect(applied.notFound).toEqual([]);
    expect(applied.joins).toEqual({ [MATCHED_KEY]: 'house' });
    expect(applied.entities.filter((e) => e.lda_registrant_ids !== null)).toHaveLength(1);
  });

  it('a reviewed entry whose registrant files no LD-2 in the quarter gets its name from the LD-203 report and issue codes null', async () => {
    const file = await reviewed();
    for (const map of [null, new Map<string, Ld2Registrant>()]) {
      const applied = applyRegistrants({
        entities: await entities(),
        reviewed: file,
        reports: await reports(),
        ld2: map,
      });
      expect(applied.entities.find((e) => e.source_key === MATCHED_KEY)).toMatchObject({
        lda_registrant_ids: ['31866'],
        lda_registrant_name: LD2_NAME,
        lda_issue_codes: null,
      });
      expect(applied.joins).toEqual({ [MATCHED_KEY]: 'none' });
    }
  });

  it('a reviewed entry whose ids are found in neither file keeps all three fields null and is listed in notFound', async () => {
    const applied = applyRegistrants({
      entities: await entities(),
      reviewed: [
        { entity: MATCHED_KEY, registrant_ids: ['99998', '99997'], decided_on: '2026-12-10' },
      ],
      reports: await reports(),
      ld2: await ld2(),
    });
    expect(applied.entities.find((e) => e.source_key === MATCHED_KEY)).toMatchObject({
      lda_registrant_ids: null,
      lda_registrant_name: null,
      lda_issue_codes: null,
    });
    expect(applied.notFound).toEqual([MATCHED_KEY]);
    // An entry for a committee that is not an entity of the build changes nothing.
    const absent = applyRegistrants({
      entities: await entities(),
      reviewed: [{ entity: 'fec:C99999009', registrant_ids: ['31866'], decided_on: '2026-12-10' }],
      reports: await reports(),
      ld2: await ld2(),
    });
    expect(absent.entities).toEqual(await entities());
    expect(absent.notFound).toEqual([]);
  });

  it("a House id equal to another registrant's Senate id joins only its own LD-2 reports", async () => {
    const map = new Map<string, Ld2Registrant>([
      ['house:400100', ld2Entry('Fixture House Registrant', '2026-10-01T09:00:00', ['TAX'])],
      ['senate:400100', ld2Entry('Fixture Senate Registrant', '2026-10-02T09:00:00', ['HCR'])],
    ]);
    const applied = applyRegistrants({
      entities: await entities(),
      reviewed: [{ entity: 'fec:C99999001', registrant_ids: ['400100'], decided_on: '2026-12-10' }],
      reports: [],
      ld2: map,
    });
    expect(applied.entities.find((e) => e.source_key === 'fec:C99999001')).toMatchObject({
      lda_registrant_ids: ['400100'],
      lda_registrant_name: 'Fixture House Registrant',
      lda_issue_codes: ['TAX'],
    });

    // The Senate id an LD-203 report carries beside the reviewed House id joins that registrant's LD-2.
    const bySenate = applyRegistrants({
      entities: await entities(),
      reviewed: await reviewed(),
      reports: await reports(),
      ld2: new Map([
        ['senate:12391', ld2Entry('Fixture Senate Filed Name', '2026-10-20T09:00:00', ['ALC'])],
      ]),
    });
    expect(bySenate.entities.find((e) => e.source_key === MATCHED_KEY)).toMatchObject({
      lda_registrant_name: 'Fixture Senate Filed Name',
      lda_issue_codes: ['ALC'],
    });
    expect(bySenate.joins).toEqual({ [MATCHED_KEY]: 'senate' });
  });

  it("every changed entity parses with BDonorEntitySchema and no field holds a lobbyist's name", async () => {
    const stale = (await entities()).map((e) =>
      e.source_key === 'fec:C99999002'
        ? {
            ...e,
            lda_registrant_ids: ['55555'],
            lda_registrant_name: 'Fixture Old Registrant',
            lda_issue_codes: ['TAX'],
          }
        : e,
    );
    const applied = applyRegistrants({
      entities: stale,
      reviewed: await reviewed(),
      reports: await reports(),
      ld2: await ld2(),
    });
    for (const e of applied.entities) {
      expect(BDonorEntitySchema.parse(e)).toEqual(e);
    }
    // The file is the only source of a link: an entity with no entry has all three fields null.
    expect(applied.entities.find((e) => e.source_key === 'fec:C99999002')).toMatchObject({
      lda_registrant_ids: null,
      lda_registrant_name: null,
      lda_issue_codes: null,
    });
    const text = JSON.stringify(applied);
    for (const value of ['Lobbyist', '123 Fixture St', 'Testville']) {
      expect(text).not.toContain(value);
    }
  });
});
