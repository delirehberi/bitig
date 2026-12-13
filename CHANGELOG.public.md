# Bitig changelog

User-facing changes per deployed version. Features and deprecations only; generated on each deploy from Git history since the previous deploy.

## [0.13.1] - 2026-12-13

No notable user-facing changes.

## [0.13.0] - 2026-12-12

### Features

- **worker:** serve text deploy changelog at GET /changelog (`d0398f7`)
- **t3:** route roles for tasks drafted from conversations #BIT-424 (`574b6c5`)
- **web:** view, edit, pin, and unpin the project brief on the memory tab #BIT-403 (`1ca00e2`)
- **web:** move project details to /projects/:ref full-page route (`e855abf`)
- **t3:** sync umbrella from base and warn on cross-umbrella deps (`965ccd7`)
- **t3:** attach or escalate untracked umbrella child launches #BIT-440 (`4ae4275`)
- **t3:** label and settle orphan same-worktree siblings #BIT-439 (`5417439`)
- **notifications:** email digests when a run needs someone and Bitig is closed (`711ae52`)
- **dashboard:** show While you were away summary and separate Backlog approvals (`0fc4f33`)
- **runs:** nudge once when a T3 turn ends with the task unfinished #BIT-396 (`ef7c465`)
- **t3:** create task drafts from planning conversations without agent writes #BIT-395 (`1091f3c`)
- **t3:** explain permission requests and answer questions in conversations #BIT-394 (`d0f6747`)
- **runs:** restart silent T3 runs from Needs you #BIT-393 (`6ba67eb`)
