import {
  BUNDLE_SCHEMA_REVISION,
  FILE_FIRST_REVISION,
  LOADER_SCHEMA_REVISION,
  NO_DATE_REVISION,
  PEOPLE_OVER_TIME_REVISION,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  NEVER_EMPTY_REPLACEMENT_FILES,
  checkWriterRevisionParity,
  evaluateReplacementFile,
  guardReplacementFiles,
} from './replacement-guard.ts';

describe('partial-replacement file guard', () => {
  it('omits failed, unready, or partial replacement files rather than emitting empty files', () => {
    const failed = evaluateReplacementFile({
      name: 'office_pay_years',
      writerRevision: BUNDLE_SCHEMA_REVISION,
      readiness: 'failed',
      rowsCount: 0,
      allowConfirmedEmpty: true,
    });
    expect(failed.emit).toBe(false);
    expect(failed.reason).toBe('job_failed');
    expect(failed.check).toEqual({
      name: 'replacement_omitted:office_pay_years',
      passed: true,
      detail: 'reason=job_failed',
    });

    const unready = evaluateReplacementFile({
      name: 'district_registrations',
      writerRevision: BUNDLE_SCHEMA_REVISION,
      readiness: 'unready',
      rowsCount: 0,
    });
    expect(unready.emit).toBe(false);
    expect(unready.reason).toBe('unready');

    const partial = evaluateReplacementFile({
      name: 'office_pay_years',
      writerRevision: BUNDLE_SCHEMA_REVISION,
      readiness: 'ready',
      rowsCount: 42,
      incompleteStates: ['ZZ', 'YY'],
    });
    expect(partial.emit).toBe(false);
    expect(partial.reason).toBe('partial_input');
    expect(partial.check?.detail).toBe('reason=partial_input states=YY,ZZ');
  });

  it('never emits empty replacement files without explicit confirmation, and never emits never-empty tables empty', () => {
    const unconfirmedEmpty = evaluateReplacementFile({
      name: 'legislative_committees',
      writerRevision: BUNDLE_SCHEMA_REVISION,
      readiness: 'ready',
      rowsCount: 0,
    });
    expect(unconfirmedEmpty.emit).toBe(false);
    expect(unconfirmedEmpty.reason).toBe('empty_without_confirmation');

    const confirmedEmptyAllowed = evaluateReplacementFile({
      name: 'legislative_committees',
      writerRevision: BUNDLE_SCHEMA_REVISION,
      readiness: 'ready',
      rowsCount: 0,
      allowConfirmedEmpty: true,
    });
    expect(confirmedEmptyAllowed.emit).toBe(true);

    for (const file of NEVER_EMPTY_REPLACEMENT_FILES) {
      const decision = evaluateReplacementFile({
        name: file,
        writerRevision: LOADER_SCHEMA_REVISION,
        loaderRevision: LOADER_SCHEMA_REVISION,
        readiness: 'ready',
        rowsCount: 0,
        allowConfirmedEmpty: true,
      });
      expect(decision.emit).toBe(false);
      expect(decision.reason).toBe('empty_without_confirmation');
    }
  });

  it('emits intact valid replacement files while omitting failed peers in the same batch', () => {
    const batch = guardReplacementFiles([
      {
        name: 'contact_points',
        writerRevision: BUNDLE_SCHEMA_REVISION,
        readiness: 'ready',
        rowsCount: 120,
      },
      {
        name: 'office_pay_years',
        writerRevision: BUNDLE_SCHEMA_REVISION,
        readiness: 'failed',
        rowsCount: 0,
      },
      {
        name: 'person_facts',
        writerRevision: BUNDLE_SCHEMA_REVISION,
        readiness: 'ready',
        rowsCount: 50,
      },
      {
        name: 'district_registrations',
        writerRevision: BUNDLE_SCHEMA_REVISION,
        readiness: 'ready',
        rowsCount: 300,
      },
    ]);

    expect(batch.emitted).toEqual(['contact_points', 'district_registrations']);
    expect(batch.omitted).toEqual([
      { name: 'office_pay_years', reason: 'job_failed' },
      { name: 'person_facts', reason: 'below_writer_revision' },
    ]);
    expect(batch.checks).toEqual([
      {
        name: 'replacement_omitted:office_pay_years',
        passed: true,
        detail: 'reason=job_failed',
      },
    ]);
  });

  it('omits replacement files whose required revision exceeds the loader ceiling', () => {
    const decision = evaluateReplacementFile({
      name: 'person_facts',
      writerRevision: PEOPLE_OVER_TIME_REVISION,
      loaderRevision: PEOPLE_OVER_TIME_REVISION - 1,
      readiness: 'ready',
      rowsCount: 25,
    });
    expect(decision.emit).toBe(false);
    expect(decision.reason).toBe('above_loader_revision');
  });
});

describe('writer and loader schema revision parity', () => {
  it('verifies default writer revision (38) stays within loader revision ceiling (43) with explicit capability reporting', () => {
    expect(BUNDLE_SCHEMA_REVISION).toBe(38);
    expect(LOADER_SCHEMA_REVISION).toBe(43);

    const report = checkWriterRevisionParity({
      emittedFiles: [
        { name: 'offices', rows: 10 },
        { name: 'contact_points', rows: 5 },
      ],
      hasOfficeNoDate: false,
      omittedOrFailedReplacements: ['office_pay_years'],
    });
    expect(report.compatible).toBe(true);
    expect(report.writerRevision).toBe(BUNDLE_SCHEMA_REVISION);
    expect(report.loaderRevision).toBe(LOADER_SCHEMA_REVISION);
    expect(report.revisionGap).toBe(LOADER_SCHEMA_REVISION - BUNDLE_SCHEMA_REVISION);
    expect(report.capabilities).toEqual({
      peopleOverTimeFiles: false,
      officeNoDate: false,
    });
    expect(report.violations).toEqual([]);
  });

  it('rejects revision-42 files or revision-43 no_date fields emitted under default writer revision 38', () => {
    const report = checkWriterRevisionParity({
      writerRevision: BUNDLE_SCHEMA_REVISION,
      loaderRevision: LOADER_SCHEMA_REVISION,
      emittedFiles: [
        { name: 'offices', rows: 10 },
        { name: 'person_facts', rows: 3 },
        { name: 'office_past_terms', rows: 2 },
        { name: 'person_merges', rows: 1 },
      ],
      hasOfficeNoDate: true,
    });
    expect(report.compatible).toBe(false);
    expect(report.violations.map((v) => `${v.code}:${v.file ?? 'none'}`)).toEqual([
      'file_exceeds_writer_revision:person_facts',
      'file_exceeds_writer_revision:office_past_terms',
      'file_exceeds_writer_revision:person_merges',
      'no_date_below_writer_revision:offices',
    ]);
  });

  it('accepts revision-42 files and revision-43 no_date when both writer and loader support revision 43', () => {
    expect(FILE_FIRST_REVISION.person_facts).toBe(PEOPLE_OVER_TIME_REVISION);
    expect(FILE_FIRST_REVISION.office_past_terms).toBe(PEOPLE_OVER_TIME_REVISION);
    expect(FILE_FIRST_REVISION.person_merges).toBe(PEOPLE_OVER_TIME_REVISION);

    const report = checkWriterRevisionParity({
      writerRevision: NO_DATE_REVISION,
      loaderRevision: LOADER_SCHEMA_REVISION,
      emittedFiles: [
        { name: 'offices', rows: 10 },
        { name: 'person_facts', rows: 3 },
        { name: 'office_past_terms', rows: 2 },
        { name: 'person_merges', rows: 1 },
      ],
      hasOfficeNoDate: true,
    });
    expect(report.compatible).toBe(true);
    expect(report.capabilities).toEqual({
      peopleOverTimeFiles: true,
      officeNoDate: true,
    });
  });

  it('rejects writer revision above loader ceiling and rejects emitting a failed replacement file', () => {
    const report = checkWriterRevisionParity({
      writerRevision: LOADER_SCHEMA_REVISION + 1,
      loaderRevision: LOADER_SCHEMA_REVISION,
      emittedFiles: [
        { name: 'offices', rows: 10 },
        { name: 'office_pay_years', rows: 0 },
      ],
      omittedOrFailedReplacements: ['office_pay_years'],
    });
    expect(report.compatible).toBe(false);
    expect(report.violations.map((v) => v.code)).toEqual([
      'writer_exceeds_loader',
      'failed_replacement_emitted',
    ]);
  });
});
