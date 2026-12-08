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

## Early candidate display

- While detail capture is running, reveal the provisional table once at least
  ten current, detail-verified work targets exist. Management-company and
  other review-only cases do not count. Until then the progress count is shown
  without room rows. Once revealed, the 100-room visual refresh cadence remains.
- The provisional rows are not the final candidate set. Formal CSV buttons and
  actions stay blocked during acquisition or after a stopped detail phase, and
  ordinary output guards apply on successful completion.
- Browser fixture: nine work targets after 20 details did not show any rows;
  ten after 40 details showed ten provisional rows. CSV remained blocked at both
  checkpoints. On completion the provisional label cleared and the ordinary
  candidate table included review rows again. Other stop/disconnect paths passed.
