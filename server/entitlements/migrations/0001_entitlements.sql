CREATE TABLE lab_grant_request (
  tenant_id text NOT NULL REFERENCES lab_tenant (tenant_id),
  request_id text NOT NULL,
  contract_ref text NOT NULL,
  request_body jsonb NOT NULL,
  first_result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, request_id)
);

CREATE TABLE lab_grant_source (
  tenant_id text NOT NULL,
  grant_id text NOT NULL,
  request_id text NOT NULL,
  item_kind text NOT NULL CHECK (item_kind IN ('product', 'course', 'service', 'bundle')),
  item_id text NOT NULL,
  valid_from timestamptz NOT NULL,
  valid_until timestamptz NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  platform_account_id text NOT NULL,
  rights jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_until > valid_from),
  PRIMARY KEY (tenant_id, grant_id),
  FOREIGN KEY (tenant_id, request_id) REFERENCES lab_grant_request (tenant_id, request_id)
);

CREATE TABLE lab_entitlement (
  tenant_id text NOT NULL,
  grant_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('product', 'course', 'service')),
  resource_id text NOT NULL,
  PRIMARY KEY (tenant_id, grant_id, kind, resource_id),
  FOREIGN KEY (tenant_id, grant_id) REFERENCES lab_grant_source (tenant_id, grant_id) ON DELETE CASCADE
);

CREATE INDEX lab_entitlements_by_resource
  ON lab_entitlement (tenant_id, kind, resource_id, grant_id);

CREATE INDEX lab_grant_sources_by_period
  ON lab_grant_source (tenant_id, valid_from, valid_until);

DO $policy$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'lab_grant_request', 'lab_grant_source', 'lab_entitlement'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', relation_name);
    EXECUTE format(
      'CREATE POLICY tenant_rows ON %I
       USING (tenant_id = nullif(current_setting(''lab.tenant_id'', true), ''''))
       WITH CHECK (tenant_id = nullif(current_setting(''lab.tenant_id'', true), ''''))',
      relation_name
    );
  END LOOP;
END
$policy$;
