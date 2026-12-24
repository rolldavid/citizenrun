import { describe, expect, it } from 'vitest';
import {
  classifySuspiciousDomain,
  classifySuspiciousPage,
  isSuspiciousDomain,
  isSuspiciousPage,
} from './domain-guard.ts';

describe('hijacked, parked, and foreign-spam domain guard', () => {
  it('rejects hijacked gambling, foreign-spam, parked, and spam-TLD domains', () => {
    expect(classifySuspiciousDomain('https://m.betpipo18.com/')).toMatchObject({
      suspicious: true,
      reason: 'gambling_spam',
    });
    expect(classifySuspiciousDomain('https://disdiksukoharjo.com/')).toMatchObject({
      suspicious: true,
      reason: 'foreign_spam',
    });
    expect(
      classifySuspiciousDomain('https://www.hugedomains.com/domain_profile.cfm'),
    ).toMatchObject({
      suspicious: true,
      reason: 'parked_domain',
    });
    expect(classifySuspiciousDomain('https://sedoparking.com/')).toMatchObject({
      suspicious: true,
      reason: 'parked_domain',
    });
    expect(classifySuspiciousDomain('https://slotgacor88.org/')).toMatchObject({
      suspicious: true,
      reason: 'gambling_spam',
    });
    expect(classifySuspiciousDomain('https://expired-district.xyz/')).toMatchObject({
      suspicious: true,
      reason: 'non_us_tld',
    });
    expect(classifySuspiciousDomain('https://example.id/')).toMatchObject({
      suspicious: true,
      reason: 'non_us_tld',
    });
  });

  it('allows legitimate US civic, special-district, and .gov/.org/.com/.us domains', () => {
    for (const url of [
      'https://www.southmetro.org/board-of-directors',
      'https://www.pwsd.org/532/Board-Members',
      'https://www.roaringforkfire.gov/',
      'https://www.aspenfire.com/',
      'https://www.fffd.us/',
      'https://www.bethel.gov/',
      'https://www.bethesda-water.org/',
      'https://www.elizabethfire.org/',
      'https://www.example.test/',
    ]) {
      expect(isSuspiciousDomain(url), url).toBe(false);
    }
  });
});

describe('hijacked, parked, and foreign-spam page-identity guard', () => {
  it('rejects parked for-sale pages, gambling spam pages, and hijacked foreign-language pages', () => {
    const parked =
      '<!doctype html><html><head><title>Big Sandy Fire District — Buy this domain</title></head><body><h1>bigsandyfire.org</h1><p>This domain name is for sale. Inquire about this domain today.</p></body></html>';
    expect(classifySuspiciousPage(parked)).toMatchObject({
      suspicious: true,
      reason: 'parked_domain',
    });

    const gambling =
      '<!doctype html><html lang="id"><head><title>BetPipo18 Situs Slot Gacor Online</title></head><body><h1>Link Alternatif Daftar Slot</h1><p>Bonus New Member Pragmatic Play</p></body></html>';
    expect(classifySuspiciousPage(gambling)).toMatchObject({
      suspicious: true,
      reason: 'gambling_spam',
    });

    const foreign =
      '<!doctype html><html lang="id"><head><title>Dinas Pendidikan Kabupaten Sukoharjo</title></head><body><h1>Berita Pendidikan Terbaru</h1><p>Informasi sekolah dan layanan publik daerah.</p></body></html>';
    expect(classifySuspiciousPage(foreign)).toMatchObject({
      suspicious: true,
      reason: 'foreign_spam',
    });
  });

  it('allows genuine US special-district and local-government HTML pages', () => {
    const civic =
      '<!doctype html><html lang="en"><head><title>Board of Directors | South Metro Fire Rescue</title></head><body><h1>Board of Directors</h1><p>Seven elected directors govern the fire protection district.</p></body></html>';
    expect(isSuspiciousPage(civic)).toBe(false);
  });
});
