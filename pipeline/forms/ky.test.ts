import { kyRules } from '@citizenrun/rules/states/ky';
import { BFormSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { office } from '../bundle/testing/rows.ts';
import {
  makeElection,
  makeExtras,
  makeOffice,
  makeTrack,
} from '../ops/office-coverage/catalog/__fixtures__/zz-route.fixtures.ts';
import { evaluateRoute } from '../ops/office-coverage/catalog/evaluate.ts';
import { ballotLineOf, officeForms } from '../ops/office-coverage/report/adapt.ts';
import { loadFormsLibrary } from '../stages/s12-forms.ts';
import { entryRows } from './collect.ts';

const PARTIES = ['party:democratic', 'party:republican'] as const;
const BASE_URL = 'https://web.sos.ky.gov/CandidateFilingDocuments/';

const EXPECTED_STATEWIDE_2027 = [
  {
    id: 'ky-governor-primary',
    kind: 'declaration',
    officeType: 'governor',
    ballotLine: [...PARTIES],
    file: 'Governor_RepublicanDemocraticPrimary.pdf',
    sha256: '2aad091347ac614af5d520f7108db53a676e59fb2f29f3bb33acdd5c137029f4',
  },
  {
    id: 'ky-governor-independent',
    kind: 'petition',
    officeType: 'governor',
    ballotLine: 'independent',
    file: 'Governor_Independent.pdf',
    sha256: '91b15c3411ef27d14a85a99d25d4d0a2a94a7967556e88142e4c86dc1961fac7',
  },
  {
    id: 'ky-attorney-general-primary',
    kind: 'declaration',
    officeType: 'attorney-general',
    ballotLine: [...PARTIES],
    file: 'AttorneyGeneral_RepublicanDemocraticPrimary.pdf',
    sha256: 'df01689482366de66cc860f7ecc04a8d52c2a32ea9b246f728dfdd3074d82a94',
  },
  {
    id: 'ky-attorney-general-independent',
    kind: 'petition',
    officeType: 'attorney-general',
    ballotLine: 'independent',
    file: 'AttorneyGeneral_Independent.pdf',
    sha256: 'a66707b65a3bebb03a457a1f6dda3987e73bb8c6090040d1d3a4d5eb013449f6',
  },
  {
    id: 'ky-secretary-of-state-primary',
    kind: 'declaration',
    officeType: 'secretary-of-state',
    ballotLine: [...PARTIES],
    file: 'SecretaryofState_RepublicanDemocraticPrimary.pdf',
    sha256: '8275ae9d127e747ccb6ec5917e41d629f39e04a0e4975794d0b387db1dba589b',
  },
  {
    id: 'ky-secretary-of-state-independent',
    kind: 'petition',
    officeType: 'secretary-of-state',
    ballotLine: 'independent',
    file: 'SecretaryofState_Independent.pdf',
    sha256: 'a9cc8ecbdd4f8a1a4913414073618657b204f7473db0e119b70220e811429a56',
  },
  {
    id: 'ky-state-treasurer-primary',
    kind: 'declaration',
    officeType: 'state-treasurer',
    ballotLine: [...PARTIES],
    file: 'Treasurer_RepublicanDemocraticPrimary.pdf',
    sha256: 'bde3ee4507ec82a45f22c9da05603859ce9ad1a3b7304e15d02254de565d55fa',
  },
  {
    id: 'ky-state-treasurer-independent',
    kind: 'petition',
    officeType: 'state-treasurer',
    ballotLine: 'independent',
    file: 'Treasurer_Independent.pdf',
    sha256: 'ca050cc800d497d1a86f6988477703deae1c427fdc06aed3db90948e548d8361',
  },
  {
    id: 'ky-auditor-of-public-accounts-primary',
    kind: 'declaration',
    officeType: 'statewide-executive-other',
    ballotLine: [...PARTIES],
    file: 'Auditor_RepublicanDemocraticPrimary.pdf',
    sha256: '701e31fa18b14e91ea601234296418b0188164f7781f07b00f1a627133c6bfd7',
  },
  {
    id: 'ky-auditor-of-public-accounts-independent',
    kind: 'petition',
    officeType: 'statewide-executive-other',
    ballotLine: 'independent',
    file: 'Auditor_Independent.pdf',
    sha256: '3886181f6cd16cfe4d5d9c76ec830c031512528e623524ed1c9f332e9dd23388',
  },
  {
    id: 'ky-commissioner-of-agriculture-primary',
    kind: 'declaration',
    officeType: 'statewide-executive-other',
    ballotLine: [...PARTIES],
    file: 'CommissionerofAgriculture_RepublicanDemocraticPrimary.pdf',
    sha256: 'af5e27d6d3f0832d825413b26110ed8cabd2b99559102df8f1dcc28dba985466',
  },
  {
    id: 'ky-commissioner-of-agriculture-independent',
    kind: 'petition',
    officeType: 'statewide-executive-other',
    ballotLine: 'independent',
    file: 'CommissionerofAgriculture_Independent.pdf',
    sha256: '5a5fc26dbf469d8e8181a7b6a3c52844c4b183e237322d63ed45a28a3a70e248',
  },
] as const;

describe('Kentucky 2027 statewide filing forms', () => {
  it('registers all six 2027 statewide offices with reviewed primary and independent packets', async () => {
    const { entries, maps } = await loadFormsLibrary('KY');
    expect(maps.size).toBe(0);
    const rows = entries.flatMap((entry) =>
      entryRows('KY', entry).map((row) => ({ ...row, id: entry.id, kind: entry.kind })),
    );
    expect(new Set(rows.map((row) => row.sourceKey)).size).toBe(rows.length);

    for (const expected of EXPECTED_STATEWIDE_2027) {
      const entry = entries.find((candidate) => candidate.id === expected.id);
      expect(entry, expected.id).toMatchObject({
        id: expected.id,
        kind: expected.kind,
        office_types: [expected.officeType],
        jurisdiction_key: null,
        ballot_line: expected.ballotLine,
        source_url: `${BASE_URL}${expected.file}`,
        reviewed_sha256: expected.sha256,
        field_map: null,
      });
    }

    // Keep the three remaining 2026-ballot editions held; State Senator independent and State
    // Representative write-in now carry reviewed 2028 checksums.
    expect(entries.filter((entry) => entry.past_sha256 !== undefined)).toHaveLength(3);
    expect(entries.find((entry) => entry.id === 'ky-state-senator-independent')).toMatchObject({
      reviewed_sha256: 'f633632915ed12fe00161bf90105cc0f422dff8ac3aaf87f00f8883d74f2e310',
      field_map: null,
    });
    expect(entries.find((entry) => entry.id === 'ky-state-representative-write-in')).toMatchObject({
      reviewed_sha256: '8863d048ba269f176c40a087c12b5f18d268f22003d151a3418e76de0c1138f9',
      field_map: null,
    });
  });

  it('resolves exact primary and independent packets for every 2027 statewide office type and route', async () => {
    const { entries } = await loadFormsLibrary('KY');
    const bforms = entries
      .filter((entry) => entry.past_sha256 === undefined && entry.distribution === undefined)
      .flatMap((entry) => {
        const sha = entry.reviewed_sha256 ?? 'a'.repeat(64);
        return entryRows('KY', entry).map((row) =>
          BFormSchema.parse({
            source_key: row.sourceKey,
            state: 'KY',
            office_type_id: row.officeTypeId,
            jurisdiction_key: entry.jurisdiction_key,
            kind: entry.kind,
            ballot_line: row.ballotLine,
            title: entry.title,
            source_url: row.sourceUrl,
            asset: `../../assets/forms/${sha}.pdf`,
            sha256: sha,
            field_map: null,
            status: 'link_only',
            check_by_hand: false,
            checked_at: '2026-12-27T06:00:00.000Z',
          }),
        );
      });

    const cases = [
      {
        officeType: 'governor',
        primaryFiles: ['Governor_RepublicanDemocraticPrimary.pdf'],
        independentFiles: ['Governor_Independent.pdf'],
      },
      {
        officeType: 'attorney-general',
        primaryFiles: ['AttorneyGeneral_RepublicanDemocraticPrimary.pdf'],
        independentFiles: ['AttorneyGeneral_Independent.pdf'],
      },
      {
        officeType: 'secretary-of-state',
        primaryFiles: ['SecretaryofState_RepublicanDemocraticPrimary.pdf'],
        independentFiles: ['SecretaryofState_Independent.pdf'],
      },
      {
        officeType: 'state-treasurer',
        primaryFiles: ['Treasurer_RepublicanDemocraticPrimary.pdf'],
        independentFiles: ['Treasurer_Independent.pdf'],
      },
      {
        officeType: 'statewide-executive-other',
        primaryFiles: [
          'Auditor_RepublicanDemocraticPrimary.pdf',
          'CommissionerofAgriculture_RepublicanDemocraticPrimary.pdf',
        ],
        independentFiles: ['Auditor_Independent.pdf', 'CommissionerofAgriculture_Independent.pdf'],
      },
    ] as const;

    for (const c of cases) {
      const matched = officeForms(
        bforms,
        office(`ky-${c.officeType}`, { office_type_id: c.officeType }),
      );
      expect(matched).not.toBeNull();
      const forms = matched ?? [];

      for (const party of ['democratic', 'republican'] as const) {
        const line = ballotLineOf('party_primary', party);
        const urls = forms
          .filter((form) => form.ballotLine === null || form.ballotLine === line)
          .map((form) => form.sourceUrl.slice(BASE_URL.length))
          .sort();
        expect(urls, `${c.officeType} ${party}`).toEqual([...c.primaryFiles].sort());

        const plan = kyRules.runPlan(c.officeType, 'party_primary', '2026-12-27');
        expect(plan, `${c.officeType} party_primary plan`).not.toBeNull();
        expect(plan?.steps.some((step) => step.formKinds.includes('declaration'))).toBe(true);

        const track = makeTrack({ track: 'party_primary' });
        const verdict = evaluateRoute(
          makeOffice(),
          makeElection({ tracks: [track], party }),
          track,
          makeExtras({ forms, ballotLine: line }),
        );
        expect(verdict.cells.find((cell) => cell.requirement === 'run.documents')?.status).toBe(
          'usable',
        );
      }

      const independentLine = ballotLineOf('independent', null);
      const independentUrls = forms
        .filter((form) => form.ballotLine === null || form.ballotLine === independentLine)
        .map((form) => form.sourceUrl.slice(BASE_URL.length))
        .sort();
      expect(independentUrls, `${c.officeType} independent`).toEqual(
        [...c.independentFiles].sort(),
      );

      const independentPlan = kyRules.runPlan(c.officeType, 'independent', '2026-12-27');
      expect(independentPlan, `${c.officeType} independent plan`).not.toBeNull();
      expect(independentPlan?.steps.some((step) => step.formKinds.includes('petition'))).toBe(true);

      const independentTrack = makeTrack({ track: 'independent' });
      const independentVerdict = evaluateRoute(
        makeOffice(),
        makeElection({ tracks: [independentTrack], party: null }),
        independentTrack,
        makeExtras({ forms, ballotLine: independentLine }),
      );
      expect(
        independentVerdict.cells.find((cell) => cell.requirement === 'run.documents')?.status,
      ).toBe('usable');

      for (const [trackKind, party] of [
        ['party_primary', 'other'],
        ['write_in', null],
        ['nonpartisan', null],
      ] as const) {
        const line = ballotLineOf(trackKind, party);
        const track = makeTrack({ track: trackKind });
        const verdict = evaluateRoute(
          makeOffice(),
          makeElection({ tracks: [track], party }),
          track,
          makeExtras({ forms, ballotLine: line }),
        );
        expect(
          verdict.cells.find((cell) => cell.requirement === 'run.documents')?.status,
          `${c.officeType} ${trackKind} ${String(party)}`,
        ).toBe('missing');
      }
    }
  });
});
