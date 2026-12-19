ALTER TABLE lab_project ADD COLUMN title text;
ALTER TABLE lab_project_copy ADD COLUMN title text;

UPDATE lab_project p
SET title = COALESCE(
  (SELECT a.content #>> '{content,title}' FROM lab_assignment a
   WHERE a.tenant_id = p.tenant_id AND a.assignment_id = p.assignment_id),
  (SELECT chapter->>'title' FROM lab_course_edition c,
     LATERAL jsonb_array_elements(c.content->'chapters') chapter
   WHERE c.course_id = p.course_id AND c.version = p.course_version AND chapter->>'id' = p.chapter_id),
  '新建项目'
);

UPDATE lab_project_copy c SET title = p.title
FROM lab_project p
WHERE p.tenant_id = c.tenant_id AND p.project_id = c.project_id;

ALTER TABLE lab_project ALTER COLUMN title SET NOT NULL,
  ADD CONSTRAINT project_title_nonempty CHECK (btrim(title) <> '');
ALTER TABLE lab_project_copy ALTER COLUMN title SET NOT NULL,
  ADD CONSTRAINT project_copy_title_nonempty CHECK (btrim(title) <> '');

CREATE INDEX lab_projects_by_owner_saved
  ON lab_project (tenant_id, owner_id, saved_at DESC NULLS LAST, project_id DESC);
