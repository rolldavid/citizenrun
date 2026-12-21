// The Nevada legislature publishes a whole statute chapter at a time.
// Only these reviewed documents may use a queued chapter as dated evidence.
// Keep a section fragment on the public citation and off the network request.
const base = 'https://www.leg.state.nv.us/';
const chapters = /^NRS\/NRS-([0-9]{3}[A-Z]?)\.html(?:#NRS([0-9]{1,3}[A-Z]?)Sec([0-9]{3,6}))?$/u;
const charters = new Map([
  ['H', 'HENDERSON'],
  ['NLV', 'NORTH LAS VEGAS'],
  ['R', 'RENO'],
  ['LasVegas', 'LAS VEGAS'],
  ['S', 'SPARKS'],
  ['B', 'BOULDER CITY'],
  ['CC', 'CARSON CITY'],
  ['E', 'ELKO'],
  ['M', 'MESQUITE'],
  ['Cal', 'CALIENTE'],
  ['Car', 'CARLIN'],
  ['W', 'WELLS'],
  ['Y', 'YERINGTON'],
]);

export function nevadaLegal(url: string) {
  if (!url.startsWith(base) || /[^\x21-\x7e]/u.test(url)) return null;
  const path = url.slice(base.length);
  const nrs = chapters.exec(path);
  if (nrs?.[1]) {
    const number = nrs[1].replace(/^0+(?=\d)/u, '');
    if (nrs[2] && nrs[2] !== number) return null;
    return {
      document: base + 'NRS/NRS-' + nrs[1] + '.html',
      section: nrs[3] ? 'NRS' + number + 'Sec' + nrs[3] : null,
      identifies: (s: string) =>
        new RegExp('\\bCHAPTER\\s+' + number + '\\b', 'iu').test(s.slice(0, 4096)),
    };
  }
  if (path === 'Const/NvConst.html') {
    return {
      document: url,
      section: null,
      identifies: (s: string) =>
        /^(?:\[Rev\.[^\]]{1,85}\]\s*)?THE CONSTITUTION OF THE STATE OF NEVADA\b/u.test(s),
    };
  }
  const code = /^CityCharters\/Cty([A-Za-z]{1,10})CC\.html$/u.exec(path)?.[1];
  const city = code && charters.get(code);
  if (!city) return null;
  const heading = (city.endsWith(' CITY') ? city : city + ' CITY') + ' CHARTER';
  return {
    document: url,
    section: null,
    identifies(s: string) {
      const header = s.replace(/^\[Rev\.[^\]]{1,85}\]\s*/u, '');
      // The first charter follows the general preface to this collection.
      return (
        header.startsWith(heading + ' ') ||
        (code === 'B' &&
          header.startsWith('CITY CHARTERS PREFACE ') &&
          header.slice(0, 4096).includes(' BOULDER CITY CHARTER '))
      );
    },
  };
}
