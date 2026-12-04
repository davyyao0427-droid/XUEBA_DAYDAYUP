SELECT relation || '_already_exists', 1
FROM (VALUES ('fp.fp_content_release'), ('fp.fp_textbook'), ('fp.fp_unit'), ('fp.fp_word'),
             ('fp.fp_sentence'), ('fp.fp_plan_day'), ('fp.fp_vocab_level')) AS content(relation)
WHERE to_regclass(relation) IS NOT NULL;
