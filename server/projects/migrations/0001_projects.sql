CREATE TABLE lab_project (
  tenant_id text NOT NULL REFERENCES lab_tenant (tenant_id),
  project_id text NOT NULL,
  owner_id text NOT NULL,
  assignment_id text,
  saved_at timestamptz,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  status text NOT NULL DEFAULT 'editable',
  design jsonb NOT NULL,
  report_id text,
  report_version text,
  submitted_at timestamptz,
  submission_request_id text,
  assessment jsonb,
  CHECK (assessment IS NULL OR (status = 'submitted' AND jsonb_typeof(assessment) = 'object')),
  PRIMARY KEY (tenant_id, project_id),
  UNIQUE (tenant_id, assignment_id, owner_id),
  FOREIGN KEY (tenant_id, owner_id) REFERENCES lab_member (tenant_id, member_id),
  FOREIGN KEY (tenant_id, assignment_id) REFERENCES lab_assignment (tenant_id, assignment_id),
  CHECK ((report_id IS NULL) = (report_version IS NULL)),
  CHECK (
    (status = 'editable' AND submitted_at IS NULL AND submission_request_id IS NULL)
    OR
    (status = 'submitted' AND assignment_id IS NOT NULL
      AND submitted_at IS NOT NULL AND submission_request_id IS NOT NULL)
  )
);

CREATE TABLE lab_project_copy (
  tenant_id text NOT NULL,
  owner_id text NOT NULL,
  request_id text NOT NULL,
  source_project_id text NOT NULL,
  source_revision integer NOT NULL CHECK (source_revision > 0),
  project_id text NOT NULL,
  PRIMARY KEY (tenant_id, owner_id, request_id),
  FOREIGN KEY (tenant_id, owner_id) REFERENCES lab_member (tenant_id, member_id),
  FOREIGN KEY (tenant_id, source_project_id) REFERENCES lab_project (tenant_id, project_id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES lab_project (tenant_id, project_id)
);

CREATE TABLE lab_report_file (
  tenant_id text NOT NULL,
  project_id text NOT NULL,
  file_id text NOT NULL,
  file_version text NOT NULL,
  object_key text NOT NULL,
  digest text NOT NULL,
  PRIMARY KEY (tenant_id, project_id, file_id, file_version),
  FOREIGN KEY (tenant_id, project_id) REFERENCES lab_project (tenant_id, project_id)
);

ALTER TABLE lab_project ADD FOREIGN KEY
  (tenant_id, project_id, report_id, report_version)
  REFERENCES lab_report_file (tenant_id, project_id, file_id, file_version);

CREATE TABLE lab_project_asset (
  tenant_id text NOT NULL,
  project_id text NOT NULL,
  asset_id text NOT NULL,
  version text NOT NULL,
  PRIMARY KEY (tenant_id, project_id, asset_id, version),
  FOREIGN KEY (tenant_id, project_id) REFERENCES lab_project (tenant_id, project_id),
  FOREIGN KEY (asset_id, version) REFERENCES lab_asset_version (asset_id, version)
);

CREATE INDEX lab_projects_by_owner
  ON lab_project (tenant_id, owner_id, status);
CREATE INDEX lab_projects_by_assignment
  ON lab_project (tenant_id, assignment_id, owner_id);
CREATE INDEX lab_project_copies_by_source
  ON lab_project_copy (tenant_id, source_project_id, source_revision);
CREATE INDEX lab_report_files_by_project
  ON lab_report_file (tenant_id, project_id);
CREATE INDEX lab_report_files_by_key
  ON lab_report_file (object_key);
CREATE INDEX lab_project_assets_by_version
  ON lab_project_asset (asset_id, version, tenant_id, project_id);

DO $policy$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'lab_project', 'lab_project_copy', 'lab_report_file', 'lab_project_asset'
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
