# Preparing a GoatTech catalog refresh

From a checkout whose `HEAD` contains the last approved catalog, run:

```sh
node scripts/update-projects.mjs
```

The script checks the saved HTML/JSON pair and the new one. It prints JSON with the base and the ID of one local candidate commit containing both assets. It does not edit the worktree or the real Git index, move a ref, push, or deploy. Git needs a local author identity. Inspect that specific candidate with `git show <commit>` before adopting it. Only adopt and publish the whole commit, against its reviewed base; do not copy the two files separately. Keep the candidate hash if review is deferred because an unreferenced commit can be garbage-collected.

If a refresh loses a previously listed repo, stop. Confirm the exact identity and get a recorded decision before running `node scripts/update-projects.mjs --decision decision.json`. The record must name the exact base commit and every removed repository, with no extra entries. Use a non-sensitive approval reference: the decision record is copied into the candidate commit message. The script checks the record's scope, not whether the cited approval is genuine.

```json
{
  "base": "<full base commit ID>",
  "removals": [
    {"repo": "GoatTech-42/example", "reason": "Archived", "reference": "review-123"}
  ]
}
```

This check covers the saved catalog generator. It does not change the browser's live GitHub refresh policy.
