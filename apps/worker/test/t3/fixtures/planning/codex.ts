export default {
  provider: "Codex",
  cliVersion: "0.175.0",
  model: null,
  capturedOn: "2026-12-12",
  mode: "read-only exec (not T3 plan mode)",
  response:
    '```json\n{\n  "requestedAt": "2026-12-12T10:00:00.000Z",\n  "summary": "Plan a tiny offline app for saving and listing notes.",\n  "decisions": ["Store notes locally so saving and listing work offline."],\n  "openQuestions": [],\n  "tasks": [\n    {\n      "key": "notes-app",\n      "title": "Notes app",\n      "parent": null,\n      "dependsOn": []\n    },\n    {\n      "key": "store-notes",\n      "title": "Store notes",\n      "parent": "notes-app",\n      "dependsOn": []\n    },\n    {\n      "key": "list-notes",\n      "title": "List notes",\n      "parent": "notes-app",\n      "dependsOn": ["store-notes"]\n    }\n  ]\n}\n```',
};
