DO $migration$
DECLARE
  target_constraint text;
BEGIN
  SELECT constraint_row.conname
  INTO target_constraint
  FROM pg_catalog.pg_constraint AS constraint_row
  WHERE constraint_row.conrelid = 'lab_tool_call'::regclass
    AND constraint_row.contype = 'u'
    AND (
      SELECT array_agg(attribute_row.attname::text ORDER BY key_row.ordinality)
      FROM unnest(constraint_row.conkey) WITH ORDINALITY AS key_row(attnum, ordinality)
      JOIN pg_catalog.pg_attribute AS attribute_row
        ON attribute_row.attrelid = constraint_row.conrelid
       AND attribute_row.attnum = key_row.attnum
    ) = ARRAY[
      'tenant_id',
      'conversation_id',
      'turn_id',
      'sdk_tool_call_id'
    ]::text[]
  ORDER BY constraint_row.conname
  LIMIT 1;

  IF target_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE lab_tool_call DROP CONSTRAINT %I', target_constraint);
  END IF;
END
$migration$;
