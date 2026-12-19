CREATE TABLE lab_asset_version (
  asset_id text NOT NULL,
  version text NOT NULL,
  kind text NOT NULL CHECK (kind IN (
    'device', 'visual', 'behavior', 'electrical', 'mechanical', 'library', 'content'
  )),
  title text NOT NULL,
  digest text NOT NULL,
  content jsonb,
  object_key text,
  content_type text,
  byte_length bigint,
  source text,
  publisher_platform_account_id text,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (asset_id, version),
  CHECK (asset_id <> ''),
  CHECK (version <> ''),
  CHECK (digest <> ''),
  CHECK (title <> ''),
  CHECK (content IS NULL OR object_key IS NULL),
  CHECK (byte_length IS NULL OR byte_length >= 0)
);

CREATE INDEX lab_asset_versions_by_kind
  ON lab_asset_version (kind, asset_id, version);

CREATE TABLE lab_asset_dependency (
  asset_id text NOT NULL,
  version text NOT NULL,
  dep_asset_id text NOT NULL,
  dep_version text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  PRIMARY KEY (asset_id, version, dep_asset_id, dep_version),
  FOREIGN KEY (asset_id, version)
    REFERENCES lab_asset_version (asset_id, version) ON DELETE CASCADE,
  FOREIGN KEY (dep_asset_id, dep_version)
    REFERENCES lab_asset_version (asset_id, version)
);

CREATE INDEX lab_asset_dependencies_by_dep
  ON lab_asset_dependency (dep_asset_id, dep_version, asset_id, version);

CREATE TABLE lab_device_draft (
  device_id text PRIMARY KEY,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  content jsonb NOT NULL,
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (device_id <> ''),
  CHECK (jsonb_typeof(content) = 'object')
);

CREATE TABLE lab_device_publication (
  job_id text PRIMARY KEY,
  device_id text NOT NULL REFERENCES lab_device_draft (device_id),
  revision integer NOT NULL CHECK (revision > 0),
  request_id text NOT NULL,
  target_version text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  submitted_by text NOT NULL,
  snapshot jsonb NOT NULL,
  sent_at timestamptz,
  result_version text,
  failure_message text,
  failure_part_path text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (device_id, request_id),
  CHECK (job_id <> ''),
  CHECK (request_id <> ''),
  CHECK (target_version <> ''),
  CHECK (jsonb_typeof(snapshot) = 'object'),
  CHECK ((status = 'completed') = (result_version IS NOT NULL)),
  CHECK (status = 'failed' OR failure_message IS NULL),
  CHECK (status <> 'failed' OR failure_message IS NOT NULL)
);

CREATE UNIQUE INDEX lab_device_publication_active_revision
  ON lab_device_publication (device_id, revision)
  WHERE status IN ('pending', 'running', 'completed');

CREATE INDEX lab_device_publication_pending
  ON lab_device_publication (created_at, job_id)
  WHERE sent_at IS NULL AND status = 'pending';

CREATE TABLE lab_course_draft (
  course_id text PRIMARY KEY,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  title text NOT NULL,
  content jsonb NOT NULL,
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (course_id <> ''),
  CHECK (jsonb_typeof(content) = 'object')
);

CREATE TABLE lab_course_edition (
  course_id text NOT NULL,
  version text NOT NULL,
  title text NOT NULL,
  content jsonb NOT NULL,
  draft_revision integer NOT NULL CHECK (draft_revision >= 0),
  publish_request_id text,
  publisher_platform_account_id text,
  published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (course_id, version),
  UNIQUE (course_id, publish_request_id),
  CHECK (course_id <> ''),
  CHECK (version <> ''),
  CHECK (jsonb_typeof(content) = 'object')
);

CREATE INDEX lab_course_editions_by_publish
  ON lab_course_edition (course_id, published_at DESC, version DESC);

CREATE TABLE lab_course_edition_asset (
  course_id text NOT NULL,
  version text NOT NULL,
  asset_id text NOT NULL,
  asset_version text NOT NULL,
  PRIMARY KEY (course_id, version, asset_id, asset_version),
  FOREIGN KEY (course_id, version)
    REFERENCES lab_course_edition (course_id, version) ON DELETE CASCADE,
  FOREIGN KEY (asset_id, asset_version)
    REFERENCES lab_asset_version (asset_id, version)
);

CREATE INDEX lab_course_edition_assets_by_asset
  ON lab_course_edition_asset (asset_id, asset_version, course_id, version);

CREATE TABLE lab_knowledge_document (
  document_id text PRIMARY KEY,
  source_kind text NOT NULL CHECK (source_kind IN ('course', 'asset')),
  source_id text NOT NULL,
  source_version text NOT NULL,
  title text NOT NULL,
  visibility text NOT NULL DEFAULT 'all' CHECK (visibility IN ('all', 'teacher')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_kind, source_id, source_version),
  CHECK (document_id <> ''),
  CHECK (title <> '')
);

CREATE TABLE lab_knowledge_section (
  document_id text NOT NULL
    REFERENCES lab_knowledge_document (document_id) ON DELETE CASCADE,
  section_id text NOT NULL,
  parent_section_id text,
  title text NOT NULL,
  position integer NOT NULL,
  heading_path text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (document_id, section_id),
  FOREIGN KEY (document_id, parent_section_id)
    REFERENCES lab_knowledge_section (document_id, section_id) ON DELETE CASCADE,
  CHECK (section_id <> ''),
  CHECK (title <> '')
);

CREATE TABLE lab_knowledge_passage (
  document_id text NOT NULL
    REFERENCES lab_knowledge_document (document_id) ON DELETE CASCADE,
  passage_id text NOT NULL,
  section_id text,
  position integer NOT NULL,
  text text NOT NULL,
  source jsonb NOT NULL,
  PRIMARY KEY (document_id, passage_id),
  FOREIGN KEY (document_id, section_id)
    REFERENCES lab_knowledge_section (document_id, section_id) ON DELETE CASCADE,
  CHECK (passage_id <> ''),
  CHECK (text <> ''),
  CHECK (jsonb_typeof(source) = 'object')
);

CREATE INDEX lab_knowledge_passages_by_section
  ON lab_knowledge_passage (document_id, section_id, position);

CREATE TABLE lab_knowledge_posting (
  document_id text NOT NULL
    REFERENCES lab_knowledge_document (document_id) ON DELETE CASCADE,
  layer text NOT NULL CHECK (layer IN ('document', 'section', 'passage')),
  node_id text NOT NULL,
  term text NOT NULL,
  PRIMARY KEY (document_id, layer, node_id, term),
  CHECK (node_id <> ''),
  CHECK (term <> '')
);

CREATE INDEX lab_knowledge_postings_by_term
  ON lab_knowledge_posting (term, document_id, layer, node_id);
