SELECT 'parent_controls_already_exist', 1
WHERE to_regclass('fp.fp_parent_control') IS NOT NULL
   OR to_regclass('fp.fp_parent_control_log') IS NOT NULL;
