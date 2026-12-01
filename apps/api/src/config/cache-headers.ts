/** The `Cache-Control` value of each operation that has its own row in L-cache-headers. */
export const CACHE_CONTROL_BY_OPERATION: Readonly<Record<string, string>> = {
  getCalendarFeed: 'private, max-age=3600', // D-465
  getCoverage: 'public, max-age=300, s-maxage=300', // E-TILE-06
  getDeclarationCalendar: 'private, max-age=3600', // D-465
  getMapMeta: 'public, max-age=60, s-maxage=60', // E-TILE-05
  getOpenApiDocument: 'public, max-age=300', // E-REF-03
  listIssues: 'public, max-age=3600', // E-REF-01
};
