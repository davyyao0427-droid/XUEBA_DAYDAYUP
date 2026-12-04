SELECT relation || '_already_exists', 1
FROM (VALUES ('fp.fp_sprite'), ('fp.fp_sprite_dex'), ('fp.fp_ball_balance'),
             ('fp.fp_asset_ledger'), ('fp.fp_capture_pity')) AS assets(relation)
WHERE to_regclass(relation) IS NOT NULL;
