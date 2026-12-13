export default {
  provider: "Claude",
  cliVersion: "2.1.339",
  model: "claude-sonnet-5-5",
  capturedOn: "2026-12-12",
  mode: "plan",
  permissionDenials: [],
  response:
    '```json\n{"requestedAt":"2026-12-12T10:00:00.000Z","summary":"Plan a tiny offline notes app, split into a parent proposal (Notes app) with two child proposals: Store notes (local persistence) and List notes (display saved notes). Listing depends on storage being in place first.","decisions":["The app works fully offline, so notes are stored locally on the device.","Work is split into three proposals: Notes app (parent), Store notes, and List notes.","Store notes and List notes are both children of Notes app.","List notes depends on Store notes, so storage is built before the listing."],"openQuestions":[],"tasks":[{"key":"notes-app","title":"Notes app"},{"key":"store-notes","title":"Store notes","parent":"notes-app"},{"key":"list-notes","title":"List notes","parent":"notes-app","dependsOn":["store-notes"]}]}\n```',
};
