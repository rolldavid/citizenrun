import { describe, expect, it } from 'vitest';
import { mpCecResults, parseMpCecResultsHtml, resolveMpDecisiveContests } from './mp-cec.ts';

describe('mp-cec', () => {
  it('parses Northern Mariana Islands CEC results and gives run-off block precedence over general block', async () => {
    const html = `
      <html><body>
        <h2>Official Run-Off Election Results</h2>
        <h3>Governor and Lieutenant Governor</h3>
        <p>1 seat needed</p>
        <table>
          <tr><td>Arnold Palacios</td><td>7,077</td><td>Winner</td></tr>
          <tr><td>Ralph Torres</td><td>5,988</td><td></td></tr>
        </table>
        <h2>Official General Election Results</h2>
        <h3>Governor and Lieutenant Governor</h3>
        <p>1 seat needed</p>
        <table>
          <tr><td>Ralph Torres</td><td>5,726</td><td></td></tr>
          <tr><td>Arnold Palacios</td><td>4,890</td><td></td></tr>
        </table>
        <h3>Delegate to the U.S. House of Representatives</h3>
        <p>1 seat needed</p>
        <table>
          <tr><td>Kimberlyn King-Hinds</td><td>4,931</td><td>Winner</td></tr>
          <tr><td>Edwin Propst</td><td>4,067</td><td></td></tr>
        </table>
      </body></html>`;

    const all = parseMpCecResultsHtml(html);
    expect(all).toHaveLength(3);
    expect(all[0]?.isRunoff).toBe(true);
    expect(all[0]?.candidates[0]).toEqual({ name: 'Arnold Palacios', votes: 7077, winner: true });

    const decisive = resolveMpDecisiveContests(all);
    expect(decisive).toHaveLength(2);
    const gov = decisive.find((c) => c.contestName.includes('Governor'));
    expect(gov?.isRunoff).toBe(true);
    expect(gov?.candidates.find((c) => c.winner)?.name).toBe('Arnold Palacios');

    const tallies = await mpCecResults.parse(Buffer.from(html, 'utf8'), '2026-11-03');
    expect(tallies).toHaveLength(2);
    expect(tallies[0]?.electionLabel).toBe('2026 Run-Off Election');
    expect(tallies[0]?.candidates[0]).toMatchObject({
      name: 'Arnold Palacios',
      votes: 7077,
      isWinner: true,
    });
  });
});
