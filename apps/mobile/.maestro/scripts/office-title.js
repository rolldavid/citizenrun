// The title of the office OFFICE names, read from the local stack; output.officeTitle keeps it.
const scope = globalThis;
const origin = scope.API_ORIGIN === undefined ? 'http://localhost:8080' : scope.API_ORIGIN;
const response = scope.http.get(origin + '/v1/offices/' + scope.OFFICE, {
  headers: { 'X-OS-Client': 'ios/1.0.0' },
});
if (response.status !== 200) throw new Error('Could not read the office');
const { title } = scope.json(response.body);
if (typeof title !== 'string' || title === '') throw new Error('The office has no title');
scope.output.officeTitle = title;
