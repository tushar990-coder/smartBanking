-- =========================================================================================
-- DEPRECATED & NEUTRALIZED (v2.6.67 SAFETY GUARD)
-- =========================================================================================
-- Previously this script unconditionally resequenced ALL active Members using
-- ORDER BY TRY_CAST(LegacyMemberNo AS INT) ASC (NULLS FIRST) and ran a single-phase
-- ShareAccounts.AccountNo update, which shuffled existing valid MemberCodes and could
-- collide with IX_ShareAccounts_AccountNo.
--
-- DO NOT USE THIS SCRIPT.
-- Use tools\heal_nominal_and_duplicate_member_codes.sql (v2.6.67+) instead, which:
--   1. Preserves all valid unique MemberCodes without shuffling
--   2. Purges 0-share orphan and deleted-customer ghost Members safely
--   3. Uses two-phase TMP_SA_ update for ShareAccounts.AccountNo
-- =========================================================================================

SET NOCOUNT ON;
PRINT '>> [SKIPPED] align_member_codes_1to1.sql is deprecated in v2.6.67 to protect existing MemberCodes. Use heal_nominal_and_duplicate_member_codes.sql instead.';
GO
