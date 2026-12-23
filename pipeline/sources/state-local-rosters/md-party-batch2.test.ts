import { describe, expect, it } from 'vitest';
import { SOURCE_IDS, parseCalvertParty } from './md-party-batch2.ts';

function memberCard(name: string, role: string, email?: string): string {
  return `<div class="sqs-html-content">
    <h3>${name}</h3>
    <p><strong>${role}</strong></p>
    ${email ? `<p><a href="mailto:${email}">${email}</a></p>` : ''}
  </div>`;
}

describe('md-party-batch2', () => {
  it('parses sitting Calvert County Republican Central Committee members and strips emails', () => {
    expect(SOURCE_IDS).toEqual(['md-calvert-republican-central-committee']);
    const html = `<html>
      <head><title>Calvert GOP Leaders — Calvert County Republican Party</title></head>
      <body>
        <h2>Calvert County Republican Central Committee Members</h2>
        ${memberCard('Alice Example', 'Chair', 'alice@example.test')}
        ${memberCard('Robert Sample', 'Vice Chairman', 'robert@example.test')}
        ${memberCard('Clara Synthetic', 'Member')}
        <a href="/terms-of-service">Terms of Service</a>
      </body>
    </html>`;

    const read = parseCalvertParty(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.holders).toBe(3);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]?.holder?.full).toBe('Alice Example');
    expect(read.rows[0]?.role).toBe('Chair');
    expect(read.rows[0]?.quote).not.toContain('example.test');
    expect(read.rows[2]?.role).toBeNull();
  });

  it('refuses unexpected terms links and rejects out-of-term dates', () => {
    const html = `<html>
      <head><title>Calvert GOP Leaders — Calvert County Republican Party</title></head>
      <body>
        <h2>Calvert County Republican Central Committee Members</h2>
        ${memberCard('Alice Example', 'Chair')}
        <a href="/new-terms">Terms of Use</a>
      </body>
    </html>`;
    expect(parseCalvertParty(html, '2026-12-22').kind).toBe('refused');
    expect(parseCalvertParty(html, '2031-01-01').kind).toBe('format');
  });
});
