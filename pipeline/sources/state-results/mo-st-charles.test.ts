import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MO_ST_CHARLES_AUG_2026_URL,
  liveVoterTurnoutSummaryUrl,
  parseMoLiveVoterTurnoutXml,
  parseStCharlesSummaryXml,
  readStCharlesSummary,
  stCharlesSummaryUrl,
} from './mo-st-charles.ts';

const ST_CHARLES_FLAT_XML = `<?xml version="1.0" encoding="utf-8"?>
<Summary ElectionName="August 4, 2026 Primary Election" ElectionDate="2026-08-04">
  <Row>
    <RaceID>101</RaceID>
    <RaceName>Republican Committeeman - Dardenne Township</RaceName>
    <ContestantName>Gregory H. Smith</ContestantName>
    <Party>REP</Party>
    <TotalVotes>1842</TotalVotes>
    <VoteFor>1</VoteFor>
    <ContestantWinner>N</ContestantWinner>
  </Row>
  <Row>
    <RaceID>101</RaceID>
    <RaceName>Republican Committeeman - Dardenne Township</RaceName>
    <ContestantName>Paul Mercer</ContestantName>
    <Party>REP</Party>
    <TotalVotes>1215</TotalVotes>
    <VoteFor>1</VoteFor>
    <ContestantWinner>N</ContestantWinner>
  </Row>
  <Row>
    <RaceID>101</RaceID>
    <RaceName>Republican Committeeman - Dardenne Township</RaceName>
    <ContestantName>WRITE-IN</ContestantName>
    <Party></Party>
    <TotalVotes>19</TotalVotes>
    <VoteFor>1</VoteFor>
    <ContestantWinner>N</ContestantWinner>
  </Row>
  <Row>
    <RaceID>102</RaceID>
    <RaceName>Democratic Committeewoman - Harvester Township</RaceName>
    <ContestantName>Elena Brooks</ContestantName>
    <Party>DEM</Party>
    <TotalVotes>450</TotalVotes>
    <VoteFor>1</VoteFor>
    <ContestantWinner>N</ContestantWinner>
  </Row>
  <Row>
    <RaceID>102</RaceID>
    <RaceName>Democratic Committeewoman - Harvester Township</RaceName>
    <ContestantName>Diane Porter</ContestantName>
    <Party>DEM</Party>
    <TotalVotes>450</TotalVotes>
    <VoteFor>1</VoteFor>
    <ContestantWinner>N</ContestantWinner>
  </Row>
  <Row>
    <RaceID>103</RaceID>
    <RaceName>Democratic Committeeman - Portage Township</RaceName>
    <ContestantName>Zero Votes Candidate</ContestantName>
    <Party>DEM</Party>
    <TotalVotes>0</TotalVotes>
    <VoteFor>1</VoteFor>
    <ContestantWinner>N</ContestantWinner>
  </Row>
</Summary>`;

describe('St. Charles County MO vote-based results XML parser', () => {
  it('constructs numbered summary URLs', () => {
    expect(stCharlesSummaryUrl(32)).toBe(MO_ST_CHARLES_AUG_2026_URL);
    expect(stCharlesSummaryUrl(33)).toBe(
      'https://www.livevoterturnout.com/ENR/stcharlesmoenr/33/summary_33.xml',
    );
  });

  it('ignores ContestantWinner=N, groups by RaceID, drops WRITE-IN rows, and derives winners strictly by votes', () => {
    const parsed = parseStCharlesSummaryXml(ST_CHARLES_FLAT_XML);

    expect(parsed.electionName).toBe('August 4, 2026 Primary Election');
    expect(parsed.electionDate).toBe('2026-08-04');
    expect(parsed.tallies).toHaveLength(3);
    expect(parsed.droppedWriteIns).toBe(1);
    expect(parsed.tiedContests).toEqual(['Democratic Committeewoman - Harvester Township']);
    expect(parsed.zeroVoteContests).toEqual(['Democratic Committeeman - Portage Township']);

    expect(parsed.winners).toEqual([
      {
        raceId: '101',
        contestName: 'Republican Committeeman - Dardenne Township',
        partyText: 'REP',
        seats: 1,
        winnerName: 'Gregory H. Smith',
        votes: 1842,
        margin: 627,
      },
    ]);
  });

  it('refuses candidate or contest lines containing personal contact data (emails, phones, addresses)', () => {
    const piiXml = `<?xml version="1.0" encoding="utf-8"?>
<Summary ElectionName="August 4, 2026 Primary" ElectionDate="2026-08-04">
  <Row>
    <RaceID>201</RaceID>
    <RaceName>Republican Committeeman - Boone Township</RaceName>
    <ContestantName>committee.chair@example.com</ContestantName>
    <Party>REP</Party>
    <TotalVotes>900</TotalVotes>
    <ContestantWinner>N</ContestantWinner>
  </Row>
  <Row>
    <RaceID>202</RaceID>
    <RaceName>Republican Committeewoman - 405 Main Street</RaceName>
    <ContestantName>Mary Private (636) 555-0199</ContestantName>
    <Party>REP</Party>
    <TotalVotes>850</TotalVotes>
    <ContestantWinner>N</ContestantWinner>
  </Row>
  <Row>
    <RaceID>203</RaceID>
    <RaceName>Republican Committeewoman - St. Peters Township</RaceName>
    <ContestantName>Claire Bennett</ContestantName>
    <Party>REP</Party>
    <TotalVotes>1120</TotalVotes>
    <ContestantWinner>N</ContestantWinner>
  </Row>
</Summary>`;

    const parsed = parseStCharlesSummaryXml(piiXml);
    expect(parsed.droppedContact).toBe(2);
    expect(parsed.winners).toHaveLength(1);
    expect(parsed.winners[0]?.winnerName).toBe('Claire Bennett');
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toMatch(/example\.com|555-0199|405 Main Street/iu);
  });

  it('detects changes via SHA-256 and preserves last-good parsed results on fetch failure', async () => {
    const bucket = createMemoryBucket();
    const ctxOk = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [MO_ST_CHARLES_AUG_2026_URL]: { body: ST_CHARLES_FLAT_XML, contentType: 'application/xml' },
      }),
      now: new Date('2026-12-24T12:00:00Z'),
    });

    const first = await readStCharlesSummary(ctxOk);
    expect(first.kind).toBe('ok');
    if (first.kind !== 'ok') return;
    expect(first.changed).toBe(true);
    expect(first.result.winners).toHaveLength(1);

    const unchanged = await readStCharlesSummary(ctxOk, { previous: first.result });
    expect(unchanged.kind).toBe('ok');
    if (unchanged.kind === 'ok') expect(unchanged.changed).toBe(false);

    const ctxFail = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [MO_ST_CHARLES_AUG_2026_URL]: { kind: 'error', status: 500, reason: 'http_status' },
      }),
      now: new Date('2026-12-24T12:00:00Z'),
    });
    const preserved = await readStCharlesSummary(ctxFail, { previous: first.result });
    expect(preserved.kind).toBe('preserved_last_good');
    expect(preserved.preservedLastGood).toBe(true);
    expect(preserved.result).toEqual(first.result);
  });

  it('supports Jefferson and Franklin LiveVoterTurnout tenants and flags election-night GeneratedDate', () => {
    expect(liveVoterTurnoutSummaryUrl('jeffersonmoenr', 27)).toBe(
      'https://www.livevoterturnout.com/ENR/jeffersonmoenr/27/summary_27.xml',
    );
    expect(liveVoterTurnoutSummaryUrl('franklinmoenr', 16)).toBe(
      'https://www.livevoterturnout.com/ENR/franklinmoenr/16/summary_16.xml',
    );

    const jeffersonXml = `<?xml version="1.0" encoding="utf-8"?>
<Summary ElectionName="November 3, 2026 General Election" ElectionDate="2026-11-03" GeneratedDate="2026-11-09T14:15:00-06:00">
  <Row>
    <RaceID>1</RaceID>
    <RaceName>County Executive</RaceName>
    <ContestantName>Dennis Gannon</ContestantName>
    <Party>REP</Party>
    <TotalVotes>61200</TotalVotes>
    <VoteFor>1</VoteFor>
    <ContestantWinner>N</ContestantWinner>
  </Row>
</Summary>`;
    const jefferson = parseMoLiveVoterTurnoutXml(jeffersonXml, {
      county: 'Jefferson County',
      electionDate: '2026-11-03',
    });
    expect(jefferson.jurisdiction).toBe('Jefferson County');
    expect(jefferson.isElectionNight).toBe(false);
    expect(jefferson.generatedDate).toBe('2026-11-09T14:15:00-06:00');
    expect(jefferson.winners[0]?.winnerName).toBe('Dennis Gannon');

    const franklinXml = `<?xml version="1.0" encoding="utf-8"?>
<Summary ElectionName="November 3, 2026 General Election" ElectionDate="2026-11-03" GeneratedDate="2026-11-03T21:37:50-06:00">
  <Row>
    <RaceID>1</RaceID>
    <RaceName>Presiding Commissioner</RaceName>
    <ContestantName>Tim Brinker</ContestantName>
    <Party>REP</Party>
    <TotalVotes>28400</TotalVotes>
    <VoteFor>1</VoteFor>
    <ContestantWinner>N</ContestantWinner>
  </Row>
</Summary>`;
    const franklin = parseMoLiveVoterTurnoutXml(franklinXml, {
      county: 'Franklin County',
      electionDate: '2026-11-03',
    });
    expect(franklin.jurisdiction).toBe('Franklin County');
    expect(franklin.isElectionNight).toBe(true);
    expect(franklin.tallies[0]?.jurisdictionText).toBe('Franklin County');
  });
});
