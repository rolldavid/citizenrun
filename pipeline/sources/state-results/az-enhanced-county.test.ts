import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  AZ_ENHANCED_COUNTY_CLIENTS,
  SOURCE,
  azCountyElectionDataUrl,
  azCountyJurisdictionUrl,
  parseAzCountyEnhancedData,
  parseAzCountyJurisdiction,
} from './az-enhanced-county.ts';
import { ResultsFormatError } from './types.ts';
import type { StoredExport } from './types.ts';

describe('az-enhanced-county', () => {
  it('lists the four Enhanced Voting Arizona counties and builds official jurisdiction/election URLs', () => {
    expect(AZ_ENHANCED_COUNTY_CLIENTS.map((c) => c.client)).toEqual([
      'cochise-county-az',
      'coconino-county-az',
      'mohave-county-az',
      'navajo-county-az',
    ]);
    expect(azCountyJurisdictionUrl('navajo-county-az')).toBe(
      'https://app.enhancedvoting.com/results/public/api/jurisdictions/navajo-county-az',
    );
    expect(azCountyElectionDataUrl('navajo-county-az', 'nov2026')).toBe(
      'https://app.enhancedvoting.com/results/public/api/elections/navajo-county-az/nov2026/data',
    );
  });

  it('parses county jurisdiction listings and folds write-in lines out of summaryResults.ballotOptions', () => {
    const listed = parseAzCountyJurisdiction(
      Buffer.from(
        JSON.stringify({
          elections: [{ publicElectionId: '2026General', electionDate: '2026-11-03T00:00:00Z' }],
        }),
      ),
    );
    expect(listed).toEqual([{ date: '2026-11-03', electionId: '2026General' }]);

    const evText = (text: string) => [{ languageId: 'en', text }];
    const dataPayload = Buffer.from(
      JSON.stringify({
        jurisdiction: { name: evText('Navajo County') },
        election: {
          name: evText('2026 General Election'),
          electionDate: '2026-11-03T00:00:00Z',
          isOfficialResults: true,
        },
        ballotItems: [
          {
            name: evText('Justice of the Peace - Holbrook Precinct'),
            voteFor: evText('Vote for 1'),
            contestType: 'Candidate',
            summaryResults: {
              ballotOptions: [
                {
                  name: evText('Ada Example'),
                  voteCount: 4120,
                  party: { abbreviation: 'REP' },
                  isWriteIn: false,
                  isQualifiedWriteIn: false,
                },
                {
                  name: evText('Write-In'),
                  voteCount: 35,
                  party: null,
                  isWriteIn: true,
                  isQualifiedWriteIn: false,
                },
              ],
            },
          },
          {
            name: evText('Judge of the Superior Court, Division II'),
            voteFor: evText('Vote for 1'),
            contestType: 'Candidate',
            summaryResults: {
              ballotOptions: [
                {
                  name: evText('Bo Sample'),
                  voteCount: 15200,
                  party: { abbreviation: 'NP' },
                  isWriteIn: false,
                  isQualifiedWriteIn: false,
                },
                {
                  name: evText('Qualified Write-In'),
                  voteCount: 14,
                  party: null,
                  isWriteIn: false,
                  isQualifiedWriteIn: true,
                },
              ],
            },
          },
          {
            name: evText('Clerk of the Superior Court'),
            voteFor: evText('Vote for 1'),
            contestType: 'Candidate',
            summaryResults: {
              ballotOptions: [
                {
                  name: evText('Casey North'),
                  voteCount: 14900,
                  party: { abbreviation: 'REP' },
                  isWriteIn: false,
                  isQualifiedWriteIn: false,
                },
              ],
            },
          },
        ],
      }),
    );

    const parsed = parseAzCountyEnhancedData(dataPayload, 'Navajo County');
    expect(parsed.certified).toBe(true);
    expect(parsed.tallies.length).toBe(3);
    const jp = parsed.tallies.find((t) => t.contestName.includes('Holbrook'));
    expect(jp?.jurisdictionText).toBe('Navajo County');
    expect(jp?.candidates.map((c) => c.name)).toEqual(['Ada Example']);
    expect(jp?.writeInTotal).toBe(35);
  });

  it('fetches and stores all four Arizona counties for a date and preserves each county name via parseStored without defaulting to Navajo', async () => {
    const evText = (text: string) => [{ languageId: 'en', text }];
    const makePayload = (county: string, candidate: string) =>
      Buffer.from(
        JSON.stringify({
          jurisdiction: { name: evText(county) },
          election: {
            name: evText('2026 General Election'),
            electionDate: '2026-11-03T00:00:00Z',
            isOfficialResults: true,
          },
          ballotItems: [
            {
              name: evText('Clerk of the Superior Court'),
              voteFor: evText('Vote for 1'),
              contestType: 'Candidate',
              summaryResults: {
                ballotOptions: [
                  {
                    name: evText(candidate),
                    voteCount: 5100,
                    party: { abbreviation: 'REP' },
                    isWriteIn: false,
                    isQualifiedWriteIn: false,
                  },
                ],
              },
            },
          ],
        }),
      );

    const payloads = new Map<string, Uint8Array>();
    for (const spec of AZ_ENHANCED_COUNTY_CLIENTS) {
      payloads.set(
        azCountyJurisdictionUrl(spec.client),
        Buffer.from(
          JSON.stringify({
            elections: [{ publicElectionId: `gen-${spec.countyFips}`, electionDate: '2026-11-03' }],
          }),
        ),
      );
      payloads.set(
        azCountyElectionDataUrl(spec.client, `gen-${spec.countyFips}`),
        makePayload(spec.countyName, `Alex ${spec.countyName.split(' ')[0] ?? 'Sample'}`),
      );
    }

    const storedFiles = new Map<string, Uint8Array>();
    const ctx = {
      today: '2026-12-31',
      now: new Date('2026-12-31T00:00:00.000Z'),
      bucket: {
        putBytes: (key: string, bytes: Uint8Array) => {
          storedFiles.set(key, bytes);
          return Promise.resolve();
        },
        putJson: (key: string, value: unknown) => {
          storedFiles.set(key, Buffer.from(JSON.stringify(value)));
          return Promise.resolve();
        },
        getBytes: (key: string) => Promise.resolve(storedFiles.get(key) ?? null),
        list: () => Promise.resolve([...storedFiles.keys()]),
      },
      fetcher: {
        fetch: (req: { readonly url: string }) => {
          const body = payloads.get(req.url);
          if (body === undefined) {
            return Promise.resolve({
              kind: 'error' as const,
              status: 404,
              url: req.url,
              finalUrl: req.url,
              reason: 'http_404',
            });
          }
          const cacheKey = `cache/${createHash('sha256').update(req.url).digest('hex')}`;
          storedFiles.set(cacheKey, body);
          return Promise.resolve({
            kind: 'ok' as const,
            status: 200,
            url: req.url,
            finalUrl: req.url,
            cacheKey,
            etag: null,
            lastModified: null,
            contentType: 'application/json',
          });
        },
        download: (req: { readonly url: string }, key: string) => {
          const body = payloads.get(req.url);
          if (body === undefined) {
            return Promise.resolve({
              kind: 'error' as const,
              status: 404,
              url: req.url,
              finalUrl: req.url,
              reason: 'http_404',
            });
          }
          storedFiles.set(key, body);
          return Promise.resolve({
            kind: 'ok' as const,
            status: 200,
            url: req.url,
            finalUrl: req.url,
            sha256: createHash('sha256').update(body).digest('hex'),
            etag: null,
            lastModified: null,
            bytes: body.byteLength,
          });
        },
      },
      log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    } as unknown as RunContext;

    const first = await SOURCE.fetchDate(ctx, '2026-11-03', null);
    expect(first).not.toBeNull();
    const dataKeys = [...storedFiles.keys()].filter((k) => k.endsWith('-data.json')).sort();
    expect(dataKeys).toHaveLength(4);
    expect(dataKeys.map((k) => k.split('/').at(-1))).toEqual([
      'cochise-county-az-gen-04003-data.json',
      'coconino-county-az-gen-04005-data.json',
      'mohave-county-az-gen-04015-data.json',
      'navajo-county-az-gen-04017-data.json',
    ]);

    // parseStored preserves each county's own name (never labeling Cochise/Coconino/Mohave as Navajo).
    for (const spec of AZ_ENHANCED_COUNTY_CLIENTS) {
      const dataUrl = azCountyElectionDataUrl(spec.client, `gen-${spec.countyFips}`);
      const raw = payloads.get(dataUrl);
      if (!raw) throw new Error(`missing payload for ${spec.client}`);
      const stored: StoredExport = {
        date: '2026-11-03',
        objectKey: `results/az-enhanced-county-results/2026-11-03/${spec.client}-gen-${spec.countyFips}-data.json`,
        url: dataUrl,
        sha256: createHash('sha256').update(raw).digest('hex'),
        etag: null,
        lastModified: null,
        fetchedAt: '2026-12-31T00:00:00.000Z',
      };
      const tallies = await SOURCE.parseStored?.(stored, raw);
      expect(tallies).toHaveLength(1);
      expect(tallies?.[0]?.jurisdictionText).toBe(spec.countyName);
    }

    // Unknown county or missing stored metadata throws ResultsFormatError rather than defaulting to Navajo.
    const cochiseRaw = payloads.get(azCountyElectionDataUrl('cochise-county-az', 'gen-04003'));
    if (!cochiseRaw) throw new Error('missing cochise payload');
    await expect(SOURCE.parse(cochiseRaw, '2026-11-03')).rejects.toThrow(ResultsFormatError);
    await expect(
      SOURCE.parseStored?.(
        {
          date: '2026-11-03',
          objectKey: 'results/az-enhanced-county-results/2026-11-03/unknown-data.json',
          url: 'https://app.enhancedvoting.com/results/public/api/elections/unknown-county-az/gen/data',
          sha256: createHash('sha256').update(cochiseRaw).digest('hex'),
          etag: null,
          lastModified: null,
          fetchedAt: '2026-12-31T00:00:00.000Z',
        },
        cochiseRaw,
      ),
    ).rejects.toThrow(ResultsFormatError);
  });
});
