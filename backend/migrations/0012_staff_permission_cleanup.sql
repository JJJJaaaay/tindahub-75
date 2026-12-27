-- Merchant staff management is outside the approved dropshipping scope.
-- Remove stale staff.* permission codes from role templates and any existing merchant roles,
-- while preserving all users, tenant memberships and roles (no account deletion).

UPDATE roles
SET permissions = ARRAY(SELECT p FROM unnest(permissions) AS p WHERE p NOT LIKE 'staff.%')
WHERE EXISTS (SELECT 1 FROM unnest(permissions) AS p WHERE p LIKE 'staff.%');
