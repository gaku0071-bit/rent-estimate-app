# Realpro detail resume and incremental responses

## Scope

- Explicit resume reloads the saved master first and checks that its capture time,
  criteria, and search session are the same as on screen. Only successful details
  with matching room/status evidence, current rule, explicit availability and
  application count are reusable within 60 minutes and on the same Japan date.
  Old data without evidence is read again. A saved result is not a live guarantee.
- Every 20-room checkpoint still saves a full snapshot. The first reply is full;
  later replies can use a SHA-256 revision of the on-disk bytes and replace only
  the affected rooms. Metadata, order, duplicate IDs and unknown changes are
  checked. An unverifiable base or delta falls back to a full saved snapshot
  without resending the capture. Old clients still get the full response.
- The ten-candidate provisional display and existing completed CSV checks remain.
  No production install, manifest change, CSV generation, or registration.

## Actual application verification

The application UI, HTTP server, bundled Python and existing dedicated Chrome
were used against current Realpro and the current same-organization ESeikatsu
full cache. The QA server bound loopback port 18883 and wrote only its separate
worktree data directory. No business data was uploaded or committed.

- Realpro sample: 12 pages, 225 rooms; ESeikatsu full cache: 3,140 rooms.
- Same 23-room sample: actual first run 53.841 s for the first 20 and 8.242 s
  for the next 3, totaling 62.083 s of server time. Restored the actual first
  save in QA to simulate interruption. Conventional limited-scope selection had
  23 targets; reuse selected and actually requested only 3, taking 8.421 s.
  That is 20 fewer requests and about 54 s vs the initial 23-room run, not a
  paired 23-room resume timing or a claim for every search.
- Second saved batch sent 6,521 bytes instead of a 943,074-byte equivalent
  full JSON response. Applying it reconstructed the on-disk snapshot exactly.
  The same 12 candidate rows and actions remained after resume.
- The follow-up real HTTP reload test accepted all 23 verified details from
  the completed QA save, declined a different on-screen list, and did not
  contact Realpro again. Browser regression injected a bad base and verified
  one saved-data reload and no duplicate detail request.

## Isolated performance comparison

With the saved 2,962-room / 3,123-room dataset, 20 updates measured 3,816,382
bytes full vs 24,121 bytes delta (about 99.4% smaller); final 97 rows matched.
Median loopback, decode and display import including server preparation was
143.5 ms full vs 127.3 ms delta. The CPU cost of creating a delta makes this a
small timing benefit on this PC; file I/O, live provider waits and real run
variance were not included. The initial hash/stringify implementation was
slower and was replaced with hashing the saved bytes and comparing structures.

Regression checks: resume proof rejection cases, exact delta and fallback,
provisional threshold/stop/disconnect browser cases, candidate policy, detail
status and retries, write safety, validation mode and HTTP adoption passed.
All 136 backup copies retained their recorded hashes. Compared with that backup,
134 installed files were unchanged, including all 130 CSVs, the Realpro list
cache and extension data. The installed master and the ESeikatsu cache changed
at 15:31:09 JST, before QA server startup. The master differences were limited to
`eSeikatsu` and `eSeikatsuCache`; Realpro list and details were equal, and the
3,140 ESeikatsu rows and API page records matched the updated cache. No restore
was performed. Raw reports remain local.
