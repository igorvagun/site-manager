-- Checks the access rules in supabase/schema.sql. Any failed check raises an error.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

-- Two projects; a foreman and a worker on project A only.
INSERT INTO users (id, name, email, role) VALUES
  ('00000000-0000-0000-0000-000000000001', 'Manager', 'manager@test', 'manager'),
  ('00000000-0000-0000-0000-000000000002', 'Foreman', 'foreman@test', 'foreman'),
  ('00000000-0000-0000-0000-000000000003', 'Worker',  'worker@test',  'worker');
INSERT INTO projects (id, name) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'A'), ('00000000-0000-0000-0000-0000000000b1', 'B');
INSERT INTO workers (id, name, user_id, project_id) VALUES
  ('00000000-0000-0000-0000-0000000000f1', 'Foreman', '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000f2', 'Worker',  '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000f3', 'Other',   NULL,                                   '00000000-0000-0000-0000-0000000000b1');
INSERT INTO tasks (name, start_date, end_date, project_id) VALUES
  ('Task A', '2026-12-01', '2026-12-10', '00000000-0000-0000-0000-0000000000a1'),
  ('Task B', '2026-12-01', '2026-12-10', '00000000-0000-0000-0000-0000000000b1');
INSERT INTO expenses (description, amount, date, category, project_id)
  SELECT 'Cement', 1000, '2026-12-01', 'materials', '00000000-0000-0000-0000-0000000000a1';
INSERT INTO todos (user_id, title, project_id) VALUES ('00000000-0000-0000-0000-000000000001', 'Private', '00000000-0000-0000-0000-0000000000a1');
INSERT INTO documents (name, project_id) SELECT 'Permit', '00000000-0000-0000-0000-0000000000a1';

CREATE OR REPLACE FUNCTION pg_temp.expect(label TEXT, got BIGINT, want BIGINT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FAIL %: got %, expected %', label, got, want; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.denied(label TEXT, statement TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE n BIGINT;
BEGIN
  BEGIN
    EXECUTE statement;
    GET DIAGNOSTICS n = ROW_COUNT;
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN n := 0;
  END;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL %: % row(s) changed, expected none', label, n; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.expect(TEXT, BIGINT, BIGINT), pg_temp.denied(TEXT, TEXT) TO anon, authenticated;
SET client_min_messages = notice;

-- Anonymous key: nothing.
SET ROLE anon;
SELECT pg_temp.denied('anon reads projects', 'SELECT 1 FROM projects');
RESET ROLE;

-- Signed in, but no profile in `users`: nothing.
SET ROLE authenticated;
SET request.jwt.claims = '{"email":"stranger@test"}';
SELECT pg_temp.expect('stranger sees projects', (SELECT count(*) FROM projects), 0);
SELECT pg_temp.expect('stranger sees users', (SELECT count(*) FROM users), 0);
SELECT pg_temp.denied('stranger adds a project', $q$INSERT INTO projects (name) VALUES ('X')$q$);

-- Manager: everything.
SET request.jwt.claims = '{"email":"Manager@Test"}';
SELECT pg_temp.expect('manager sees projects', (SELECT count(*) FROM projects), 2);
SELECT pg_temp.expect('manager sees tasks', (SELECT count(*) FROM tasks), 2);
SELECT pg_temp.expect('manager sees expenses', (SELECT count(*) FROM expenses), 1);
SELECT pg_temp.expect('manager sees own to-do', (SELECT count(*) FROM todos), 1);
INSERT INTO budget_lines (category, planned, project_id) VALUES ('materials', 5000, '00000000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect('manager adds a budget line', (SELECT count(*) FROM budget_lines), 1);

-- Foreman: own project only, no money, no private to-dos, can run the site.
SET request.jwt.claims = '{"email":"foreman@test"}';
SELECT pg_temp.expect('foreman sees projects', (SELECT count(*) FROM projects), 1);
SELECT pg_temp.expect('foreman sees tasks', (SELECT count(*) FROM tasks), 1);
SELECT pg_temp.expect('foreman sees crew', (SELECT count(*) FROM workers), 2);
SELECT pg_temp.expect('foreman sees expenses', (SELECT count(*) FROM expenses), 0);
SELECT pg_temp.expect('foreman sees budget', (SELECT count(*) FROM budget_lines), 0);
SELECT pg_temp.expect('foreman sees manager to-do', (SELECT count(*) FROM todos), 0);
SELECT pg_temp.expect('foreman sees documents', (SELECT count(*) FROM documents), 1);
SELECT pg_temp.denied('foreman adds an expense', $q$INSERT INTO expenses (description, amount, date, category, project_id) VALUES ('x', 1, '2026-12-01', 'other', '00000000-0000-0000-0000-0000000000a1')$q$);
SELECT pg_temp.denied('foreman changes an expense', $q$UPDATE expenses SET amount = 1$q$);
SELECT pg_temp.denied('foreman adds a task on project B', $q$INSERT INTO tasks (name, start_date, end_date, project_id) VALUES ('x', '2026-12-01', '2026-12-02', '00000000-0000-0000-0000-0000000000b1')$q$);
SELECT pg_temp.denied('foreman edits a project', $q$UPDATE projects SET name = 'x'$q$);
SELECT pg_temp.denied('foreman promotes own account to manager', $q$UPDATE users SET role = 'manager'$q$);
INSERT INTO tasks (name, start_date, end_date, project_id) VALUES ('New', '2026-12-01', '2026-12-02', '00000000-0000-0000-0000-0000000000a1');
INSERT INTO documents (name, project_id) VALUES ('Insurance', '00000000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect('foreman adds task and document', (SELECT count(*) FROM tasks) + (SELECT count(*) FROM documents), 4);
INSERT INTO activity (action, collection, user_id, project_id) VALUES ('add', 'tasks', '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1');
SELECT pg_temp.denied('foreman writes history as someone else', $q$INSERT INTO activity (action, collection, user_id, project_id) VALUES ('add', 'tasks', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1')$q$);

-- Worker: reads own project, writes only site actions.
SET request.jwt.claims = '{"email":"worker@test"}';
SELECT pg_temp.expect('worker sees projects', (SELECT count(*) FROM projects), 1);
SELECT pg_temp.expect('worker sees tasks', (SELECT count(*) FROM tasks), 2);
SELECT pg_temp.expect('worker sees expenses', (SELECT count(*) FROM expenses), 0);
SELECT pg_temp.expect('worker sees history of others', (SELECT count(*) FROM activity), 0);
INSERT INTO shifts (worker_id, date, clock_in, project_id) VALUES ('00000000-0000-0000-0000-0000000000f2', '2026-12-05', now(), '00000000-0000-0000-0000-0000000000a1');
INSERT INTO issues (title, project_id) VALUES ('Crack', '00000000-0000-0000-0000-0000000000a1');
UPDATE tasks SET status = 'active' WHERE name = 'Task A';
SELECT pg_temp.expect('worker clocks in, raises an issue, starts a task', (SELECT count(*) FROM shifts) + (SELECT count(*) FROM issues) + (SELECT count(*) FROM tasks WHERE status = 'active'), 3);
SELECT pg_temp.denied('worker adds a document', $q$INSERT INTO documents (name, project_id) VALUES ('x', '00000000-0000-0000-0000-0000000000a1')$q$);
SELECT pg_temp.denied('worker deletes the crew', $q$DELETE FROM workers$q$);
SELECT pg_temp.denied('worker writes the daily log', $q$INSERT INTO logs (date, project_id) VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000a1')$q$);
RESET ROLE;
\echo ALL RLS CHECKS PASSED
