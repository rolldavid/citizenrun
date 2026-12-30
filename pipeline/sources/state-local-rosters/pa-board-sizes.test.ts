import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { repoRoot } from '../../lib/paths.ts';
import {
  PA_BOROUGH_BOARD_SIZES,
  PA_CHARTER_NO_AUDITOR_TOWNSHIP_IDS,
  PA_CHARTER_NO_MAYOR_IDS,
  PA_FIVE_SUPERVISOR_TOWNSHIP_IDS,
  PA_SEVEN_SEAT_TOWNSHIP_IDS,
  PA_SINGLE_AUDITOR_TOWNSHIP_IDS,
  countDistinctDcedBoardMembers,
  dcedMemberDedupeKey,
  inferSecondClassTownshipBoardSize,
  paHasNoElectedMayor,
  paVerifiedAuditorSeats,
  paVerifiedBoardSize,
} from './pa-board-sizes.ts';
import { paRoleOf } from './pa-statewide.ts';

const THREE_SEAT_TOWNSHIPS_REMOVED: readonly string[] = [
  '010785',
  '031265',
  '050575',
  '050635',
  '050775',
  '110605',
  '111325',
  '111625',
  '160185',
  '160245',
  '160545',
  '160995',
  '180305',
  '190725',
  '201145',
  '201235',
  '240155',
  '260575',
  '260755',
  '261115',
  '310335',
  '310365',
  '320785',
  '321145',
  '340185',
  '350935',
  '360155',
  '400185',
  '401715',
  '410515',
  '410785',
  '420545',
  '430095',
  '430305',
  '430605',
  '490185',
  '530035',
  '550575',
  '560425',
  '560725',
  '561385',
  '570035',
  '581025',
  '610365',
];

describe('Pennsylvania municipal board-size corrections', () => {
  it('excludes all 44 verified three-supervisor townships from five-supervisor overrides and YAML rules', () => {
    expect(THREE_SEAT_TOWNSHIPS_REMOVED).toHaveLength(44);
    for (const dcedId of THREE_SEAT_TOWNSHIPS_REMOVED) {
      expect(PA_FIVE_SUPERVISOR_TOWNSHIP_IDS.has(dcedId), dcedId).toBe(false);
      expect(paVerifiedBoardSize(dcedId, 'Second Class Townships'), dcedId).toBeNull();
      expect(paRoleOf('Second Class Townships', '03', dcedId)?.seats, dcedId).toBe(3);
    }

    const yamlText = readFileSync(
      join(repoRoot(), 'data', 'board-size-rules', 'pa-municipal-boards.yaml'),
      'utf8',
    );
    const parsed = parse(yamlText) as {
      sizes: { office_type_id: string; seats: number; derived_from: string }[];
    };
    const fiveSeatTwpLabels = parsed.sizes
      .filter(
        (entry) =>
          entry.office_type_id === 'township-board' &&
          entry.seats === 5 &&
          entry.derived_from.toUpperCase().includes('SECOND CLASS TOWNSHIP'),
      )
      .map((entry) => entry.derived_from.toUpperCase());
    expect(fiveSeatTwpLabels).toHaveLength(189);
    expect(fiveSeatTwpLabels.some((label) => label.includes('PORTAGE TWP, CAMBRIA COUNTY'))).toBe(
      false,
    );
    expect(
      fiveSeatTwpLabels.some((label) => label.includes('MT PLEASANT TWP, COLUMBIA COUNTY')),
    ).toBe(false);
    expect(fiveSeatTwpLabels.some((label) => label.includes('WAYNE TWP, ARMSTRONG COUNTY'))).toBe(
      false,
    );
  });

  it('keeps four DCED rows that name only three distinct persons as a three-member board', () => {
    expect(dcedMemberDedupeKey('Avery J. Brook')).toBe('brook|a');
    expect(dcedMemberDedupeKey('A. Brook')).toBe('brook|a');
    expect(dcedMemberDedupeKey('Brook, Avery')).toBe('brook|a');

    // Chairperson also printed as a supervisor under a first-initial or nickname variant.
    const duplicatedChairRows = ['Avery J. Brook', 'A. Brook', 'Jordan Lee', 'Morgan Vance'];
    expect(countDistinctDcedBoardMembers(duplicatedChairRows)).toBe(3);
    expect(inferSecondClassTownshipBoardSize(duplicatedChairRows)).toBe(3);

    // Four or five genuinely distinct supervisors infer a five-member board.
    expect(
      inferSecondClassTownshipBoardSize([
        'Avery Brook',
        'Jordan Lee',
        'Morgan Vance',
        'Casey Reed',
      ]),
    ).toBe(5);
    expect(
      inferSecondClassTownshipBoardSize([
        'Avery Brook',
        'Jordan Lee',
        'Morgan Vance',
        'Casey Reed',
        'Taylor Cole',
      ]),
    ).toBe(5);
  });

  it('applies verified seven-seat and five-seat township expansions and borough council corrections', () => {
    expect(PA_SEVEN_SEAT_TOWNSHIP_IDS.size).toBe(4);
    for (const dcedId of ['151535', '230365', '230785', '631475']) {
      expect(paVerifiedBoardSize(dcedId, 'Second Class Townships')).toBe(7);
      expect(paRoleOf('Second Class Townships', '03', dcedId)?.seats).toBe(7);
    }
    for (const dcedId of ['090605', '090935']) {
      expect(paVerifiedBoardSize(dcedId, 'Second Class Townships')).toBe(5);
      expect(paRoleOf('Second Class Townships', '03', dcedId)?.seats).toBe(5);
    }

    // Verified borough council reductions and default-7 restorations.
    expect(PA_BOROUGH_BOARD_SIZES.get('090843')).toBe(6);
    expect(PA_BOROUGH_BOARD_SIZES.get('101263')).toBe(5);
    expect(PA_BOROUGH_BOARD_SIZES.get('430543')).toBe(4);
    expect(PA_BOROUGH_BOARD_SIZES.has('320393')).toBe(false);
    expect(PA_BOROUGH_BOARD_SIZES.has('610183')).toBe(false);
    expect(paRoleOf('Boroughs', '03', '320393')?.seats).toBe(7);
    expect(paRoleOf('Boroughs', '03', '430543')?.seats).toBe(4);
  });

  it('suppresses non-existent charter auditors and mayors while keeping single-auditor townships', () => {
    expect(PA_CHARTER_NO_AUDITOR_TOWNSHIP_IDS.size).toBe(14);
    expect(PA_SINGLE_AUDITOR_TOWNSHIP_IDS.size).toBe(1);
    expect(PA_CHARTER_NO_MAYOR_IDS.size).toBe(7);

    for (const dcedId of PA_CHARTER_NO_AUDITOR_TOWNSHIP_IDS) {
      expect(paVerifiedAuditorSeats(dcedId)).toBe(0);
      expect(paRoleOf('Second Class Townships', '23', dcedId)).toBeNull();
    }
    expect(paVerifiedAuditorSeats('151535')).toBe(1);
    expect(paRoleOf('Second Class Townships', '23', '151535')?.seats).toBe(1);

    for (const dcedId of PA_CHARTER_NO_MAYOR_IDS) {
      expect(paHasNoElectedMayor(dcedId)).toBe(true);
    }
    expect(paRoleOf('Cities', '01', '020692')).toBeNull();
    expect(paRoleOf('Boroughs', '01', '091053')).toBeNull();
  });
});
