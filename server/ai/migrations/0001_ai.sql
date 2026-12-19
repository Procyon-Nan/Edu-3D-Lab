CREATE TABLE model_provider (
  provider_id text PRIMARY KEY,
  name text NOT NULL,
  base_url text NOT NULL,
  api_key_ciphertext text NOT NULL,
  api_key_iv text NOT NULL,
  api_key_tag text NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (provider_id <> ''),
  CHECK (name <> ''),
  CHECK (base_url <> '')
);

CREATE TABLE provider_model (
  provider_id text NOT NULL REFERENCES model_provider (provider_id) ON DELETE CASCADE,
  model_id text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  PRIMARY KEY (provider_id, model_id),
  CHECK (model_id <> '')
);

CREATE TABLE model_assignment (
  purpose text PRIMARY KEY CHECK (purpose IN ('assistant', 'compaction', 'review')),
  provider_id text NOT NULL,
  model_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  platform_account_id text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (provider_id, model_id) REFERENCES provider_model (provider_id, model_id)
);

CREATE TABLE lab_agent_conversation (
  tenant_id text NOT NULL REFERENCES lab_tenant (tenant_id),
  conversation_id text NOT NULL,
  member_id text NOT NULL,
  title text NOT NULL,
  create_request_id text NOT NULL,
  project_id text,
  template_id text,
  summary text,
  summarized_through integer NOT NULL DEFAULT 0 CHECK (summarized_through >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, conversation_id),
  UNIQUE (tenant_id, member_id, create_request_id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES lab_member (tenant_id, member_id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES lab_project (tenant_id, project_id),
  FOREIGN KEY (tenant_id, template_id) REFERENCES lab_template (tenant_id, template_id),
  CHECK (conversation_id <> ''),
  CHECK (create_request_id <> ''),
  CHECK ((project_id IS NOT NULL) <> (template_id IS NOT NULL)),
  CHECK ((summary IS NULL) = (summarized_through = 0))
);

CREATE INDEX lab_agent_conversations_by_project
  ON lab_agent_conversation (tenant_id, member_id, project_id, updated_at DESC, conversation_id DESC)
  WHERE project_id IS NOT NULL;

CREATE INDEX lab_agent_conversations_by_template
  ON lab_agent_conversation (tenant_id, member_id, template_id, updated_at DESC, conversation_id DESC)
  WHERE template_id IS NOT NULL;

CREATE TABLE lab_agent_turn (
  tenant_id text NOT NULL,
  conversation_id text NOT NULL,
  turn_id text NOT NULL,
  turn_seq integer NOT NULL CHECK (turn_seq > 0),
  member_id text NOT NULL,
  session_id text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('guide', 'operate')),
  edit_seq integer NOT NULL CHECK (edit_seq >= 0),
  project_id text,
  template_id text,
  user_message text NOT NULL,
  reply text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'complete', 'cancelled', 'failed')),
  end_reason_code text,
  end_reason_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY (tenant_id, turn_id),
  UNIQUE (tenant_id, conversation_id, turn_seq),
  UNIQUE (tenant_id, conversation_id, turn_id),
  FOREIGN KEY (tenant_id, conversation_id)
    REFERENCES lab_agent_conversation (tenant_id, conversation_id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, member_id) REFERENCES lab_member (tenant_id, member_id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES lab_project (tenant_id, project_id),
  FOREIGN KEY (tenant_id, template_id) REFERENCES lab_template (tenant_id, template_id),
  CHECK (turn_id <> ''),
  CHECK (session_id <> ''),
  CHECK ((project_id IS NOT NULL) <> (template_id IS NOT NULL)),
  CHECK ((end_reason_code IS NULL) = (end_reason_message IS NULL)),
  CHECK (
    (status = 'running' AND completed_at IS NULL)
    OR (status <> 'running' AND completed_at IS NOT NULL)
  )
);

CREATE INDEX lab_agent_turns_by_conversation
  ON lab_agent_turn (tenant_id, conversation_id, turn_seq);

CREATE TABLE lab_tool_call (
  tenant_id text NOT NULL,
  conversation_id text NOT NULL,
  turn_id text NOT NULL,
  call_id text NOT NULL,
  call_order integer NOT NULL CHECK (call_order > 0),
  sdk_tool_call_id text NOT NULL,
  tool text NOT NULL,
  input jsonb NOT NULL,
  edit_seq integer NOT NULL CHECK (edit_seq >= 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed')),
  result jsonb,
  result_ok boolean,
  error_code text,
  error_message text,
  summary text,
  run_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  PRIMARY KEY (tenant_id, call_id),
  UNIQUE (tenant_id, conversation_id, turn_id, call_id),
  UNIQUE (tenant_id, conversation_id, turn_id, call_order),
  UNIQUE (tenant_id, conversation_id, turn_id, sdk_tool_call_id),
  FOREIGN KEY (tenant_id, conversation_id, turn_id)
    REFERENCES lab_agent_turn (tenant_id, conversation_id, turn_id) ON DELETE CASCADE,
  CHECK (call_id <> ''),
  CHECK (sdk_tool_call_id <> ''),
  CHECK (tool <> ''),
  CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL)),
  CHECK (status = 'pending' OR summary IS NOT NULL),
  CHECK (status = 'pending' OR result IS NOT NULL),
  CHECK (result_ok IS NULL OR status = 'confirmed')
);

CREATE INDEX lab_tool_calls_by_turn
  ON lab_tool_call (tenant_id, conversation_id, turn_id, call_order);

CREATE TABLE lab_review_job (
  tenant_id text NOT NULL REFERENCES lab_tenant (tenant_id),
  job_id text NOT NULL,
  project_id text NOT NULL,
  request_id text NOT NULL,
  requested_by text NOT NULL,
  requested_by_account text NOT NULL,
  requested_roles text[] NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  execution_id text,
  lease_until timestamptz,
  failure_reason text,
  failure_recoverable boolean,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY (tenant_id, job_id),
  UNIQUE (tenant_id, project_id, request_id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES lab_project (tenant_id, project_id),
  FOREIGN KEY (tenant_id, requested_by) REFERENCES lab_member (tenant_id, member_id),
  CHECK (job_id <> ''),
  CHECK (request_id <> ''),
  CHECK (
    status <> 'running'
    OR (execution_id IS NOT NULL AND lease_until IS NOT NULL)
  ),
  CHECK (status <> 'failed' OR failure_reason IS NOT NULL),
  CHECK (status <> 'completed' OR completed_at IS NOT NULL)
);

CREATE INDEX lab_review_jobs_by_status
  ON lab_review_job (tenant_id, status, created_at, job_id);

CREATE TABLE lab_review_draft (
  tenant_id text NOT NULL,
  job_id text NOT NULL,
  project_id text NOT NULL,
  execution_id text NOT NULL,
  content jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id),
  FOREIGN KEY (tenant_id, job_id)
    REFERENCES lab_review_job (tenant_id, job_id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, project_id) REFERENCES lab_project (tenant_id, project_id),
  CHECK (jsonb_typeof(content) = 'object')
);

CREATE INDEX lab_review_drafts_by_project
  ON lab_review_draft (tenant_id, project_id, job_id);

DO $policy$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'lab_agent_conversation',
    'lab_agent_turn',
    'lab_tool_call',
    'lab_review_job',
    'lab_review_draft'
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
