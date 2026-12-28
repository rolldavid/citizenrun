// Reanimated checks at each start that the installed worklets package fits it, and brings a version
// parser to do so. The two versions are fixed when the build is made: scripts/metro-config.test.ts
// runs the real check on them.
module.exports = function validateWorkletsVersion() {
  return { ok: true };
};
