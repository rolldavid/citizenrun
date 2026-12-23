// The address form of the daily keyed address hash (CTL-07).

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6_GROUP_PATTERN = /^[0-9a-fA-F]{1,4}$/;
const IPV6_GROUPS = 8;
const IPV4_MAX_PART = 255;
const MAPPED_MARKER = 0xffff;
const PREFIX_GROUPS = 4; // CTL-07: an IPv6 address is hashed by its /64
const NETWORK_GROUPS = 3; // D-1093: the /48 a site or a provider hands out

function parseIpv4(text: string): number[] | null {
  const match = IPV4_PATTERN.exec(text);
  if (match === null) {
    return null;
  }
  const parts = match.slice(1).map(Number);
  return parts.every((part) => part <= IPV4_MAX_PART) ? parts : null;
}

function parseGroups(text: string, endsAddress: boolean): number[] | null {
  if (text === '') {
    return [];
  }
  const groups: number[] = [];
  const parts = text.split(':');
  for (const [index, part] of parts.entries()) {
    const isLast = endsAddress && index === parts.length - 1;
    const v4 = isLast && part.includes('.') ? parseIpv4(part) : null;
    if (v4 !== null) {
      const [a = 0, b = 0, c = 0, d = 0] = v4;
      groups.push(a * 256 + b, c * 256 + d);
    } else if (IPV6_GROUP_PATTERN.test(part)) {
      groups.push(Number.parseInt(part, 16));
    } else {
      return null;
    }
  }
  return groups;
}

function parseIpv6(text: string): number[] | null {
  const halves = text.split('::');
  if (halves.length > 2) {
    return null;
  }
  const [headText = '', tailText] = halves;
  const head = parseGroups(headText, tailText === undefined);
  if (head === null) {
    return null;
  }
  if (tailText === undefined) {
    return head.length === IPV6_GROUPS ? head : null;
  }
  const tail = parseGroups(tailText, true);
  if (tail === null || head.length + tail.length >= IPV6_GROUPS) {
    return null;
  }
  const zeros = new Array<number>(IPV6_GROUPS - head.length - tail.length).fill(0);
  return [...head, ...zeros, ...tail];
}

type ParsedAddress = { kind: 'ipv4'; parts: number[] } | { kind: 'ipv6'; groups: number[] };

// The address in a header value: brackets and a zone dropped, an IPv4-mapped one as its IPv4 form;
// null for a text that is not an address.
function parseAddress(addr: string): ParsedAddress | null {
  let text = addr.trim();
  if (text.startsWith('[') && text.endsWith(']')) {
    text = text.slice(1, -1);
  }
  const zone = text.indexOf('%');
  if (zone >= 0) {
    text = text.slice(0, zone);
  }
  const v4 = parseIpv4(text);
  if (v4 !== null) {
    return { kind: 'ipv4', parts: v4 };
  }
  const groups = parseIpv6(text);
  if (groups === null) {
    return null;
  }
  const isMapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === MAPPED_MARKER;
  if (isMapped) {
    const [high = 0, low = 0] = groups.slice(6);
    return { kind: 'ipv4', parts: [high >> 8, high & 0xff, low >> 8, low & 0xff] };
  }
  return { kind: 'ipv6', groups };
}

function prefixText(groups: readonly number[], count: number): string {
  return groups
    .slice(0, count)
    .map((group) => group.toString(16))
    .join(':');
}

/**
 * The canonical form of a client address: IPv4 as dotted decimal, an IPv4-mapped IPv6 address as
 * its IPv4 form, any other IPv6 address as its /64, and any other text trimmed and lower-cased.
 */
export function normalizeAddress(addr: string): string {
  const parsed = parseAddress(addr);
  if (parsed === null) {
    // A malformed header value is hashed as text and never throws (CTL-07).
    return addr.trim().toLowerCase();
  }
  return parsed.kind === 'ipv4'
    ? parsed.parts.join('.')
    : `${prefixText(parsed.groups, PREFIX_GROUPS)}::/64`;
}

/** The /48 an IPv6 address is in, as `a:b:c::/48`; null for IPv4 and for a text that is no address. */
export function ipv6NetworkOf(addr: string): string | null {
  const parsed = parseAddress(addr);
  return parsed?.kind === 'ipv6' ? `${prefixText(parsed.groups, NETWORK_GROUPS)}::/48` : null;
}
