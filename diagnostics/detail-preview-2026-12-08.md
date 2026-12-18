# Detail resume preview verification (2026-12-08 JST)

Preview EXE: `property-list-automation-windows-2026.12.08.1.exe`.
SHA-256: `A9F45672C6382127EB63F8BD7C997FE9BA3ABF718FC1A24B634628CB53342F85`.
This is a local preview only. No official manifest or installed company app was updated.

## 1,000-room application run

Used the staged application UI, HTTP server, and bundled Python. The portal
responses were simulated locally, and the browser was restricted to loopback.
The run saved 600 rooms, observed an injected error at the next request, then
requested only the remaining 400 rooms. All 1,000 IDs were requested once in
successful batches. All 900 expected candidates matched the final saved data.
One deliberately mismatched response revision triggered a saved-data reload,
without requesting the portal again for that batch.

## Windows Sandbox EXE

Installed the exact 2026.12.04.1 stable EXE and then the exact 2026.12.08.1
preview EXE in a fresh sandbox with networking disabled. The installer
accepted the legacy silent-update flag. It returned exit code 20 before any
writes while acquisition was marked running and while an unfinished adoption
journal existed. All six protected data, CSV, and backup fixtures kept their
SHA-256 hashes. Desktop and Start menu each had one valid launcher. The
installed server and UI responded, and four installed regression suites passed:
detail resume and delta, validation mode, HTTP adoption, and write safety.
The sandbox was shut down after the report was saved.

## Live check with a 1,004-room Realpro search

The earlier dedicated-Chrome live run verified 23 details and a 20-saved /
3-remaining resume, documented in `detail-resume-delta-2026-12-08.md`.
After the user opened a narrower search, the installed app fetched all 23
pages (1,004 rooms, exact displayed count). The packaged preview used
that actual list and the same 3,140-room ESeikatsu cache in a separate
data directory. Once the installed app was idle, it queried the 269
app-selected detail targets against Realpro through dedicated Chrome.

- After two 20-room batches, an intentional stop occurred before the next
  portal request. CSV was blocked. After reloading the saved snapshot, all
  40 verified rooms were reused and only the remaining 229 were requested.
- All 14 real detail batches returned HTTP 200. Across both phases, 269
  distinct rooms were requested and none twice. The final display matched
  the saved snapshot and the installed app's five candidate IDs.
- The app used incremental responses for 12 of 14 batches. HTTP response
  bodies totaled 3,803,816 bytes, vs 25,230,182 equivalent full bytes
  (84.9% less). This is a transfer-size comparison, not a speed claim
  for the full search. Measured server detail time was 802,149 ms.
- The ten-candidate display threshold was not reached in this live search.
  The threshold remains covered by the earlier isolated browser tests.
- The 135 protected installed files matched their pre-test SHA-256 hashes.
  No business CSV was written, no listing was registered, and the release
  manifest was not updated.

## December 17: detail authentication stop (Issue #4)

Ran the packaged preview server, UI, and bundled Python on the company PC
with isolated Chrome and a local provider. The browser executed the actual
detail JavaScript. The fixture left the list tab open but redirected detail
requests to a login page that returned HTTP 200.

- After 20 confirmed rooms were saved, two detail requests reached the login
  page. Both were saved as `LOGIN_REQUIRED` with no confirmed application
  count or reusable proof. The detail batch showed 0 of 20 confirmed and
  stopped with CSV blocked.
- After simulated credential recovery, clicking the actual resume button
  requested only the remaining 40 of 60 rooms. No saved list pages or confirmed
  rooms were reread. The two failed, unconfirmed rooms were eligible for retry.
  The first 20 room records were unchanged, and the final screen equaled disk.
- The alert heading is Japanese, but the cause and sign-in instruction are
  still in English. The test did not exercise a real portal login or establish
  what caused the browser to lose access on the home PC.

Run `node automation/test_large_detail_update_system.mjs <staged-root> --login-redirect`
with `PYTHON` pointing to the staged embedded interpreter.
