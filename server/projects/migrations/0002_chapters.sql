ALTER TABLE lab_project
  ADD COLUMN course_id text,
  ADD COLUMN course_version text,
  ADD COLUMN chapter_id text,
  ADD CONSTRAINT project_course_version
    FOREIGN KEY (course_id, course_version) REFERENCES lab_course_edition,
  ADD CONSTRAINT project_chapter_source CHECK (
    (course_id IS NULL AND course_version IS NULL AND chapter_id IS NULL)
    OR (course_id IS NOT NULL AND course_version IS NOT NULL AND chapter_id IS NOT NULL AND assignment_id IS NULL)
  );

CREATE UNIQUE INDEX lab_project_chapter_owner
  ON lab_project (tenant_id, owner_id, course_id, course_version, chapter_id)
  WHERE course_id IS NOT NULL;
