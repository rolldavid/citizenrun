/**
 * The hosts only a government has: .gov and .mil, and the names of the .us tree kept for governments
 * and their schools (RFC 1480), as in ci.alder.or.us and leg.state.or.us. Anybody can have another
 * name that ends in .us.
 */
export const OFFICIAL_HOST =
  /(?:\.(?:gov|mil)|(?:^|\.)(?:(?:ci|city|co|county|town|twp|township|village|vil|borough|boro|parish)\.[a-z0-9-]+|(?:[a-z0-9-]+\.)?(?:state|dst|cog|k12))\.[a-z]{2}\.us)$/;
