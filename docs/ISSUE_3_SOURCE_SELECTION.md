# Preview 2026.12.03.1: preserve the extension capture

The .10 presence-only extension_capture.json rejection is replaced by a
transactional source marker in the adopted master, tied to its search session.
The extension file is neither deleted, renamed nor overwritten by adoption.
Its current hash is included in the approval token; changes require a fresh review.

GET /api/latest-capture selects the adopted chrome_capture.json regardless of an
extension file's timestamp. The frontend and ESeikatsu merge use the same adopted
source. After adoption, ESeikatsu merging writes only the master and preserves the
old extension bytes. Before adoption, display and merge use the same timestamp
rule (the UI's existing rule), fixing the previous extension-first merge behavior.
A deliberate subsequent new capture without the adoption marker uses timestamp
selection again for both readers. Selection is part of the existing
two-file transaction, so rollback restores the prior selection with the original.

Invalid or old unsupported markers never fall back to the extension. A missing or
corrupt master with transaction history also stops selection. Structured, safe
review error codes explain stale dates, count issues, original changes and other
rejections without exposing file contents or tokens.

Date protection is unchanged. The 2026-12-01 candidate is NOT a same-day list on
2026-12-03 and must not be adopted by changing dates or bypassing the check. The
home PC may install, check preservation and perform one read-only review, then
report the reason code and stop. No recapture or adoption is authorized by this
release. A new real-data run requires a separate instruction.

Tests cover future-timestamp extension data, exact-byte preservation, actual
adoption/selection over HTTP, ESeikatsu cache merge, frontend no legacy fallback,
invalid selection markers, missing/corrupt master and legacy behavior. Fixture
adoption is not proof of real-data adoption or provider snapshot consistency.
