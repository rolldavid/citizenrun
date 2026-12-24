// Clears the sign-in and sign-up limits of the local seeded stack before a flow signs in: the phone
// app names no client address of its own, so every flow of a run counts against one, and together
// they pass its limits.
const scope = globalThis;
const origin = scope.LIMITS_ORIGIN === undefined ? 'http://localhost:8091' : scope.LIMITS_ORIGIN;
const response = scope.http.post(origin + '/sign-in-limits/clear', { body: '' });
if (response.status !== 204) throw new Error('The sign-in limits were not cleared');
