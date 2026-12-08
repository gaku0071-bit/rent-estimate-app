# Candidate preview refresh during Realpro detail capture

Every 20-room request, saved snapshot import, per-batch progress update, candidate
decision calculation and existing retry remains in place. Only the visual preview
is deferred until 100 saved-room updates, completion, or stop. An incomplete
coverage check renders immediately to avoid showing stale candidate rows. No
changes to the backend, response format, candidate rules, or application-count
requests. The unproven request-skipping experiment is not part of this branch.

## Validation

- In isolated Chrome, a 120-room run made six 20-room requests and painted the
  preview at 100 and 120. Exactly 100 rooms paint once. A dropped response at the
  100-room boundary resumed from the saved response without resending.
- A stop after 40 acknowledged details displayed the latest saved 45-room
  snapshot when available, or the previously loaded 40 if reloading failed.
  An incomplete ESeikatsu cache cleared the old table immediately.
- On a saved 2,962-room Realpro / 3,123-room ESeikatsu fixture, the implemented
  import option took a median 1.94 s for five batches vs 3.91 s with a preview on
  each. The final 97 candidates, actions and table HTML matched. This measures
  loopback/browser work only, not time spent waiting for the provider.
- Candidate policy, detail coverage, capture/source preservation, validation
  guards, HTTP adoption and basic sample checks passed.
- The installed app and 136 backed-up files, including 130 CSVs, matched by
  SHA-256. Backup is local and not attached to this worktree. No installation,
  live retrieval, export, registration or manifest update was made.
