// Public Apptegy board documents. A registered page can load its own
// document and static presentation assets only, no forms or extra APIs.
export const SCHOOL_ASSETS = [
  'cmsv2-static-cdn-prod.apptegy.net',
  'cmsv2-shared-assets.apptegy.net',
] as const;

export function schoolPageUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (
    u.href !== raw ||
    /[?#]/.test(raw) ||
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    u.search ||
    u.hash ||
    !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(u.hostname) ||
    /\b(?:signin|login|auth|account|admin|localhost|internal)\b/.test(u.hostname)
  )
    return false;
  const page = /^\/(?:o\/[a-z0-9_-]+\/)?page\/([a-z0-9_-]+)\/?$/i
    .exec(u.pathname)?.[1]
    ?.replaceAll('_', '-');
  return (
    !!page &&
    /(?:^|-)(?:board|boe)(?:-|$)/i.test(page) &&
    !/archiv|polic|meeting|agenda|minute|former|committee|portal|staff|election|candidate|foundation|vacan|holiday|news|20\d{2}|login|signin|account|student|application|payroll|admin|volunteer/i.test(
      u.pathname,
    )
  );
}

export function schoolAsset(raw: string, type: string): boolean {
  if (type !== 'script' && type !== 'stylesheet') return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  return (
    u.href === raw &&
    !/[?#]/.test(raw) &&
    SCHOOL_ASSETS.some((h) => u.origin === 'https://' + h) &&
    !u.search &&
    !u.hash &&
    !u.username &&
    !u.password &&
    /^[a-z0-9/_.-]+$/i.test(u.pathname) &&
    u.pathname.endsWith(type === 'script' ? '.js' : '.css')
  );
}
