CREATE TABLE lab_grade (
  tenant_id text NOT NULL REFERENCES lab_tenant (tenant_id),
  project_id text NOT NULL,
  reviewer_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  score numeric NOT NULL,
  feedback text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  PRIMARY KEY (tenant_id, project_id, revision),
  FOREIGN KEY (tenant_id, project_id) REFERENCES lab_project (tenant_id, project_id),
  FOREIGN KEY (tenant_id, reviewer_id) REFERENCES lab_member (tenant_id, member_id)
);

CREATE INDEX lab_grades_published_by_project
  ON lab_grade (tenant_id, project_id, revision DESC)
  WHERE published_at IS NOT NULL;

ALTER TABLE lab_grade ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_rows ON lab_grade
  USING (tenant_id = nullif(current_setting('lab.tenant_id', true), ''))
  WITH CHECK (tenant_id = nullif(current_setting('lab.tenant_id', true), ''));
