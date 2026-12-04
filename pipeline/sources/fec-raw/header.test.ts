import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { f3xLine, filingBytes, hdrLine } from './__fixtures__/zz-build-filing.ts';
import { amendmentOf, formOf, parseHdr, readFilingHeader } from './header.ts';
import { loadFecMapping } from './mapping.ts';

const OWN = join(import.meta.dirname, '__fixtures__');
const RAW = join(import.meta.dirname, '..', '..', 'money', '__fixtures__', 'raw');

describe('readFilingHeader', () => {
  it('the header of 2032495 gives form, report code M10, coverage dates and no amended number', async () => {
    const { bytes } = await readSavedSample(join(OWN, 'C00797670_2032495.redacted.fec'));
    expect(readFilingHeader(bytes, mapping)).toEqual({
      version: '8.5',
      form: 'F3XN',
      amendment: 'N',
      reportType: 'M10',
      coverageFrom: '2026-09-01',
      coverageThrough: '2026-09-30',
      amendsFileNumber: null,
    });
  });

  it("an amendment's header gives its amended file number", async () => {
    const { bytes } = await readSavedSample(join(RAW, 'C00797670_1890842.redacted.fec'));
    expect(readFilingHeader(bytes, mapping)).toEqual({
      version: '8.4',
      form: 'F3XA',
      amendment: 'A',
      reportType: 'M2',
      coverageFrom: '2025-01-01',
      coverageThrough: '2025-01-31',
      amendsFileNumber: 1877998,
    });
  });

  it('reads only the first two lines: a malformed row after them does not matter', () => {
    const bytes = filingBytes([hdrLine(), f3xLine(mapping), 'SB23\u001cnot a row at all']);
    expect(readFilingHeader(bytes, mapping)).toMatchObject({ form: 'F3XN', reportType: 'M10' });
  });

  it('refuses another version, a missing form line and an impossible coverage date', () => {
    expect(readFilingHeader(filingBytes([hdrLine('7.0'), f3xLine(mapping)]), mapping)).toEqual({
      error: 'version_unsupported',
    });
    expect(readFilingHeader(filingBytes([hdrLine()]), mapping)).toEqual({
      error: 'malformed_line',
    });
    expect(
      readFilingHeader(
        filingBytes([hdrLine(), f3xLine(mapping, { coverage_through_date: '20260231' })]),
        mapping,
      ),
    ).toEqual({ error: 'malformed_line' });
  });
});

const mapping = loadFecMapping(repoRoot());

describe('the HDR line', () => {
  it('reads the version and the amended filing', () => {
    expect(
      parseHdr(['HDR', 'FEC', '8.5', 'Fixture', '1', 'FEC-1999956', '1', ''], mapping),
    ).toEqual({
      version: '8.5',
      amendsFileNumber: 1999956,
    });
    expect(parseHdr(['HDR', 'FEC', '8.4', 'Fixture', '1', '', '', ''], mapping)).toEqual({
      version: '8.4',
      amendsFileNumber: null,
    });
  });

  it('refuses another version and a line that is not a header', () => {
    expect(parseHdr(['HDR', 'FEC', '7.0'], mapping)).toEqual({ error: 'version_unsupported' });
    expect(parseHdr(['HDR', 'FEC', '8.6'], mapping)).toEqual({ error: 'version_unsupported' });
    expect(parseHdr(['HDR', 'FEC'], mapping)).toEqual({ error: 'malformed_line' });
    expect(parseHdr(['SB23', 'FEC', '8.5'], mapping)).toEqual({ error: 'malformed_line' });
  });

  it('names the form and the amendment from the form code', () => {
    expect(formOf('F3XN')).toBe('F3XN');
    expect(formOf('f3xa')).toBe('F3XA');
    expect(formOf('F3LA')).toBe('F3L');
    expect(formOf('F1N')).toBe('F1N');
    expect(formOf('F99')).toBe('other');
    expect(amendmentOf('F3XT')).toBe('T');
    expect(amendmentOf('F3LA')).toBe('A');
    expect(amendmentOf('F3XN')).toBe('N');
    expect(amendmentOf('F99')).toBe('N');
  });
});
