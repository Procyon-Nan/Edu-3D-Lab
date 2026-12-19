CREATE TABLE lab_outbox (
  tenant_id text,
  job_id text,
  project_id text NOT NULL,
  kind text NOT NULL CHECK (kind = 'review'),
  request_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  PRIMARY KEY (tenant_id, job_id),
  UNIQUE (tenant_id, project_id, kind, request_id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES lab_project
);

CREATE INDEX lab_outbox_pending ON lab_outbox (created_at, tenant_id) WHERE sent_at IS NULL;

ALTER TABLE lab_outbox ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_rows ON lab_outbox
  USING (tenant_id = nullif(current_setting('lab.tenant_id', true), ''))
  WITH CHECK (tenant_id = nullif(current_setting('lab.tenant_id', true), ''));
