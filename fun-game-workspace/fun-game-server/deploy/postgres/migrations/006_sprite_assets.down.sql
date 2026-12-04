LOCK TABLE fp.fp_practice_profile, fp.fp_sprite, fp.fp_sprite_dex, fp.fp_ball_balance,
           fp.fp_asset_ledger, fp.fp_capture_pity IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM fp.fp_sprite)
        OR EXISTS (SELECT 1 FROM fp.fp_sprite_dex)
        OR EXISTS (SELECT 1 FROM fp.fp_ball_balance)
        OR EXISTS (SELECT 1 FROM fp.fp_asset_ledger)
        OR EXISTS (SELECT 1 FROM fp.fp_capture_pity) THEN
        RAISE EXCEPTION 'Cannot remove populated daily practice asset tables';
    END IF;
END $$;
ALTER TABLE fp.fp_practice_profile DROP COLUMN active_sprite;
DROP TABLE fp.fp_sprite, fp.fp_sprite_dex, fp.fp_ball_balance, fp.fp_asset_ledger, fp.fp_capture_pity;
