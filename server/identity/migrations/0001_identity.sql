CREATE TABLE lab_tenant (
  tenant_id text PRIMARY KEY,
  school_code text NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_tenant_school_code_key UNIQUE (school_code)
);

CREATE TABLE lab_account (
  tenant_id text NOT NULL REFERENCES lab_tenant (tenant_id) ON DELETE CASCADE,
  account_id text NOT NULL,
  login_id text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  password_hash text NOT NULL,
  roles text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, account_id),
  CONSTRAINT lab_account_login_key UNIQUE (tenant_id, login_id),
  CONSTRAINT lab_account_roles_check CHECK (
    cardinality(roles) > 0
    AND roles <@ ARRAY['student', 'teacher', 'school-admin']::text[]
  )
);

CREATE TABLE lab_member (
  tenant_id text NOT NULL REFERENCES lab_tenant (tenant_id) ON DELETE CASCADE,
  member_id text NOT NULL,
  account_id text NOT NULL,
  is_school_admin boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, member_id),
  CONSTRAINT lab_member_account_key UNIQUE (tenant_id, account_id),
  CONSTRAINT lab_member_account_fkey FOREIGN KEY (tenant_id, account_id)
    REFERENCES lab_account (tenant_id, account_id) ON DELETE CASCADE
);

CREATE TABLE lab_class (
  tenant_id text NOT NULL REFERENCES lab_tenant (tenant_id) ON DELETE CASCADE,
  class_id text NOT NULL,
  name text NOT NULL,
  grade_level text,
  department text,
  major text,
  PRIMARY KEY (tenant_id, class_id)
);

CREATE TABLE lab_class_member (
  tenant_id text NOT NULL,
  class_id text NOT NULL,
  member_id text NOT NULL,
  relation text NOT NULL,
  PRIMARY KEY (tenant_id, class_id, member_id, relation),
  CONSTRAINT lab_class_member_relation_check CHECK (relation IN ('teacher', 'student')),
  CONSTRAINT lab_class_member_class_fkey FOREIGN KEY (tenant_id, class_id)
    REFERENCES lab_class (tenant_id, class_id) ON DELETE CASCADE,
  CONSTRAINT lab_class_member_member_fkey FOREIGN KEY (tenant_id, member_id)
    REFERENCES lab_member (tenant_id, member_id) ON DELETE CASCADE
);

CREATE INDEX lab_class_members_by_member ON lab_class_member (tenant_id, member_id, relation);

CREATE TABLE lab_account_session (
  token_hash text PRIMARY KEY,
  tenant_id text NOT NULL,
  account_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_account_session_account_fkey FOREIGN KEY (tenant_id, account_id)
    REFERENCES lab_account (tenant_id, account_id) ON DELETE CASCADE
);

CREATE INDEX lab_account_sessions_by_account ON lab_account_session (tenant_id, account_id);

CREATE TABLE lab_platform_account (
  platform_account_id text PRIMARY KEY,
  login_id text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  password_hash text NOT NULL,
  roles text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_platform_account_login_key UNIQUE (login_id),
  CONSTRAINT lab_platform_account_roles_check CHECK (
    cardinality(roles) > 0
    AND roles <@ ARRAY['operations', 'content-author', 'device-author']::text[]
  )
);

CREATE TABLE lab_platform_session (
  token_hash text PRIMARY KEY,
  platform_account_id text NOT NULL REFERENCES lab_platform_account (platform_account_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX lab_platform_sessions_by_account ON lab_platform_session (platform_account_id);

ALTER TABLE lab_account ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_class ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_class_member ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_rows ON lab_account
  USING (tenant_id = nullif(current_setting('lab.tenant_id', true), ''))
  WITH CHECK (tenant_id = nullif(current_setting('lab.tenant_id', true), ''));

CREATE POLICY tenant_rows ON lab_member
  USING (tenant_id = nullif(current_setting('lab.tenant_id', true), ''))
  WITH CHECK (tenant_id = nullif(current_setting('lab.tenant_id', true), ''));

CREATE POLICY tenant_rows ON lab_class
  USING (tenant_id = nullif(current_setting('lab.tenant_id', true), ''))
  WITH CHECK (tenant_id = nullif(current_setting('lab.tenant_id', true), ''));

CREATE POLICY tenant_rows ON lab_class_member
  USING (tenant_id = nullif(current_setting('lab.tenant_id', true), ''))
  WITH CHECK (tenant_id = nullif(current_setting('lab.tenant_id', true), ''));
