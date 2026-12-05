// The device-calendar read-back of the milestone 4 close: asks the read-back tool the close runs on
// this machine, at READBACK_URL, to compare the events the app added with the run plan's dates, and
// fails the flow unless it answers that they match. run.yaml calls it after the app confirms the
// events and before the withdrawal, which deletes them on Android. Maestro runs scripts on the host
// and puts `http`, `json` and the `env` values on the global object. Nothing is printed.
const scope = globalThis;
const response = scope.http.post(scope.READBACK_URL, {
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ office: scope.OFFICE }),
});
if (response.status !== 200) {
  throw new Error('The calendar read-back answered ' + response.status);
}
const answer = scope.json(response.body);
if (!answer || answer.pass !== true) {
  throw new Error("The device calendar does not hold the run plan's dates");
}
