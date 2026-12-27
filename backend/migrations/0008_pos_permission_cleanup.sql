-- POS was removed from the application. Remove stale POS permission codes from role templates
-- and any existing merchant roles so they can be edited without referencing removed resources.
UPDATE roles
SET permissions = ARRAY(SELECT p FROM unnest(permissions) AS p WHERE p NOT LIKE 'pos.%')
WHERE EXISTS (SELECT 1 FROM unnest(permissions) AS p WHERE p LIKE 'pos.%');

UPDATE roles
SET description = 'Front-desk orders and customer assistance'
WHERE is_template AND name = 'Cashier';
