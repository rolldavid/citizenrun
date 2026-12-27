import { describe, expect, it } from 'vitest';
import {
  SD_AUDITORS_API_URL,
  SD_ROD_PDF_URL,
  SD_SOS_AUDITORS,
  SD_SOS_REGISTERS_OF_DEEDS,
  sdSosAuditorTitle,
  sdSosRegisterOfDeedsTitle,
} from '../../../sources/state-local-rosters/sd-sos-county-officers.ts';
import { SD_MANUAL } from '../../../sources/state-local-rosters/sd.ts';
import { fakeFetcher, fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import {
  holdSouthDakotaOneSeatConflicts,
  mergeRosterHolders,
  type RosterHolding,
} from '../../s09-local.ts';
import { DIRECTORY_READERS } from './index.ts';
import { READERS } from './sd.ts';

/** Builds a minimal single-page PDF 1.4 document containing the given text lines. */
function makeMinimalPdf(lines: readonly string[]): Uint8Array {
  const esc = (s: string): string =>
    s.replace(/\\/gu, '\\\\').replace(/\(/gu, '\\(').replace(/\)/gu, '\\)');
  const commands = lines
    .map((line, i) => `BT /F1 12 Tf 40 ${String(720 - i * 18)} Td (${esc(line)}) Tj ET`)
    .join('\n');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${String(Buffer.byteLength(commands, 'utf8'))} >>\nstream\n${commands}\nendstream\nendobj\n`,
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += obj;
  }
  const xrefPos = Buffer.byteLength(body, 'utf8');
  body += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xrefPos)}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body, 'utf8'));
}

function makeHolding(opts: {
  readonly officeKey: string;
  readonly directory: string;
  readonly first: string;
  readonly last: string;
  readonly sourceUrl: string;
  readonly checkedAt?: string;
  readonly termEndedOn?: string | null;
}): RosterHolding {
  const full = `${opts.first} ${opts.last}`;
  const checkedAt = opts.checkedAt ?? '2027-01-05T12:00:00.000Z';
  return {
    officeKey: opts.officeKey,
    kind: 'directory',
    directory: opts.directory,
    name: full,
    first: opts.first,
    middle: null,
    last: opts.last,
    suffix: null,
    seatLabel: null,
    since: null,
    sinceProof: null,
    termEnd: null,
    termEndProof: null,
    termEndedOn: opts.termEndedOn ?? null,
    termEndedProof:
      opts.termEndedOn != null
        ? {
            source_url: opts.sourceUrl,
            quote: `Term ended ${opts.termEndedOn}`,
            checked_at: checkedAt,
            confidence: 'high',
          }
        : null,
    website: null,
    proof: {
      source_url: opts.sourceUrl,
      quote: `${opts.officeKey} | ${full}`,
      checked_at: checkedAt,
      confidence: 'medium',
    },
  };
}

describe('South Dakota county auditors and registers of deeds reader wiring', () => {
  it('wires both SD SOS readers into DIRECTORY_READERS.SD and produces rows from each', async () => {
    const keys = (DIRECTORY_READERS['SD'] ?? []).map(([key]) => key);
    expect(keys).toContain(SD_SOS_AUDITORS.key);
    expect(keys).toContain(SD_SOS_REGISTERS_OF_DEEDS.key);

    const auditorsEntry = READERS.find(([key]) => key === SD_SOS_AUDITORS.key);
    const rodEntry = READERS.find(([key]) => key === SD_SOS_REGISTERS_OF_DEEDS.key);
    expect(auditorsEntry).toBeDefined();
    expect(rodEntry).toBeDefined();

    const auditorsPayload = JSON.stringify({
      data: [
        { county: 'Minnehaha', firstName: 'Leah', lastName: 'Anderson', title: 'County Auditor' },
        { county: 'Brown', firstName: 'Lynn', lastName: 'Heupel', title: 'County Auditor' },
        { county: 'Brookings', firstName: 'Lori', lastName: 'Schultz', title: 'Finance Officer' },
      ],
    });
    const rodPdf = makeMinimalPdf([
      'South Dakota County Registers of Deeds',
      'Minnehaha County Register of Deeds Julie Risty 415 N Dakota Ave Sioux Falls, SD 57104',
      'Brown County Register of Deeds Carol Sherman 25 Market St Aberdeen, SD 57401',
    ]);

    const bucket = createMemoryBucket();
    const baseFetcher = fakeFetcher(bucket, {
      [SD_AUDITORS_API_URL]: { body: auditorsPayload, contentType: 'application/json' },
    });
    const streamingFetcher: typeof baseFetcher = {
      ...baseFetcher,
      async stream(req, consume) {
        if (req.url !== SD_ROD_PDF_URL) {
          return {
            kind: 'error',
            reason: 'http_status',
            status: 404,
            finalUrl: req.url,
            elapsedMs: 1,
          };
        }
        const stream = (async function* () {
          yield await Promise.resolve(rodPdf);
        })();
        const result = await consume(stream, {
          status: 200,
          contentType: 'application/pdf',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: rodPdf.byteLength,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/pdf',
          bytes: rodPdf.byteLength,
          aborted: result === 'abort',
          elapsedMs: 1,
        };
      },
    };
    const ctx = fixtureContext({
      bucket,
      fetcher: streamingFetcher,
      now: new Date('2026-12-26T12:00:00Z'),
    });

    if (auditorsEntry === undefined || rodEntry === undefined) {
      throw new Error('expected SD SOS auditors and registers of deeds readers');
    }

    const auditorsRead = await auditorsEntry[1](ctx, null);
    expect(auditorsRead.kind).toBe('ok');
    if (auditorsRead.kind === 'ok') {
      expect(auditorsRead.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
        ['Brown County', 'County Auditor', 'Lynn Heupel'],
        ['Minnehaha County', 'County Auditor', 'Leah Anderson'],
      ]);
    }

    const rodRead = await rodEntry[1](ctx, null);
    expect(rodRead.kind).toBe('ok');
    if (rodRead.kind === 'ok') {
      expect(rodRead.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
        ['Brown County', 'Register of Deeds', 'Carol Sherman'],
        ['Minnehaha County', 'Register of Deeds', 'Julie Risty'],
      ]);
    }
  });

  it('maps auditor and register titles to canonical South Dakota county template titles', () => {
    expect(sdSosAuditorTitle('Minnehaha County', 'County Auditor')).toBe(
      'Minnehaha County Auditor',
    );
    expect(sdSosAuditorTitle('Minnehaha County', 'Auditor')).toBe('Minnehaha County Auditor');
    expect(sdSosAuditorTitle('Todd County', 'County Auditor')).toBeNull();
    expect(sdSosRegisterOfDeedsTitle('Minnehaha County', 'Register of Deeds')).toBe(
      'Minnehaha County Register of Deeds',
    );
    expect(sdSosRegisterOfDeedsTitle('Todd County', 'Register of Deeds')).toBeNull();
    expect(sdSosRegisterOfDeedsTitle('Minnehaha County', 'County Auditor')).toBeNull();
  });

  it('holds both names on a one-seat office when two SD lists disagree, while corroborating agreeing names', () => {
    const seats = new Map<string, number>([
      ['sd-minnehaha-county-register-of-deeds', 1],
      ['sd-brown-county-register-of-deeds', 1],
      ['sd-clay-county-auditor', 1],
      ['sd-pennington-county-auditor', 1],
    ]);

    const holdings: RosterHolding[] = [
      // Agreeing register of deeds across Blue Book and SOS PDF: kept & corroborated.
      makeHolding({
        officeKey: 'sd-minnehaha-county-register-of-deeds',
        directory: SD_MANUAL.key,
        first: 'Julie',
        last: 'Risty',
        sourceUrl: `${SD_MANUAL.url}#page=329`,
      }),
      makeHolding({
        officeKey: 'sd-minnehaha-county-register-of-deeds',
        directory: SD_SOS_REGISTERS_OF_DEEDS.key,
        first: 'Julie',
        last: 'Risty',
        sourceUrl: SD_ROD_PDF_URL,
      }),
      // Disagreeing register of deeds: Blue Book is in 60-day hold while SOS PDF is undated.
      // Both must be held/removed so the undated February 2025 PDF does not silently replace
      // the Blue Book entry or vice versa.
      makeHolding({
        officeKey: 'sd-brown-county-register-of-deeds',
        directory: SD_MANUAL.key,
        first: 'Carol',
        last: 'Sherman',
        sourceUrl: `${SD_MANUAL.url}#page=325`,
        termEndedOn: '2027-01-03',
      }),
      makeHolding({
        officeKey: 'sd-brown-county-register-of-deeds',
        directory: SD_SOS_REGISTERS_OF_DEEDS.key,
        first: 'Alex',
        last: 'Different',
        sourceUrl: SD_ROD_PDF_URL,
      }),
      // Disagreeing auditor across Blue Book and TotalVote API: both held/removed.
      makeHolding({
        officeKey: 'sd-clay-county-auditor',
        directory: SD_MANUAL.key,
        first: 'Carri',
        last: 'Crum',
        sourceUrl: `${SD_MANUAL.url}#page=326`,
      }),
      makeHolding({
        officeKey: 'sd-clay-county-auditor',
        directory: SD_SOS_AUDITORS.key,
        first: 'Jordan',
        last: 'Other',
        sourceUrl: SD_AUDITORS_API_URL,
      }),
      // Single-source auditor: kept cleanly.
      makeHolding({
        officeKey: 'sd-pennington-county-auditor',
        directory: SD_SOS_AUDITORS.key,
        first: 'Cindy',
        last: 'Mohler',
        sourceUrl: SD_AUDITORS_API_URL,
      }),
    ];

    const filtered = holdSouthDakotaOneSeatConflicts(holdings, seats);
    expect(filtered.heldOffices).toEqual([
      'sd-brown-county-register-of-deeds',
      'sd-clay-county-auditor',
    ]);
    expect(filtered.heldRows).toBe(4);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: filtered.holdings,
      seats,
      derived: [],
    });
    const seatedByOffice = new Map(
      merged.officeholders.map((row) => [
        row.office_key,
        merged.people.find((p) => p.source_key === row.person_key)?.name,
      ]),
    );
    expect(seatedByOffice.get('sd-minnehaha-county-register-of-deeds')).toBe('Julie Risty');
    expect(seatedByOffice.get('sd-pennington-county-auditor')).toBe('Cindy Mohler');
    expect(seatedByOffice.has('sd-brown-county-register-of-deeds')).toBe(false);
    expect(seatedByOffice.has('sd-clay-county-auditor')).toBe(false);
  });
});
