CREATE TABLE lab_template (
  tenant_id text NOT NULL REFERENCES lab_tenant (tenant_id),
  template_id text NOT NULL,
  owner_id text NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  content jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, template_id),
  UNIQUE (tenant_id, template_id, owner_id),
  FOREIGN KEY (tenant_id, owner_id) REFERENCES lab_member (tenant_id, member_id)
);

CREATE TABLE lab_assignment (
  tenant_id text NOT NULL REFERENCES lab_tenant (tenant_id),
  assignment_id text NOT NULL,
  class_id text NOT NULL,
  template_id text NOT NULL,
  teacher_id text NOT NULL,
  publish_request_id text NOT NULL,
  template_revision integer NOT NULL CHECK (template_revision > 0),
  published_at timestamptz NOT NULL DEFAULT now(),
  content jsonb NOT NULL,
  PRIMARY KEY (tenant_id, assignment_id),
  UNIQUE (tenant_id, teacher_id, publish_request_id),
  FOREIGN KEY (tenant_id, class_id) REFERENCES lab_class (tenant_id, class_id),
  FOREIGN KEY (tenant_id, template_id, teacher_id)
    REFERENCES lab_template (tenant_id, template_id, owner_id)
);

CREATE INDEX lab_templates_by_owner
  ON lab_template (tenant_id, owner_id, updated_at DESC, template_id DESC);

CREATE INDEX lab_assignments_by_class
  ON lab_assignment (tenant_id, class_id, published_at DESC, assignment_id DESC);

CREATE INDEX lab_assignments_by_template
  ON lab_assignment (tenant_id, template_id);

DO $policy$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['lab_template', 'lab_assignment'] LOOP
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
