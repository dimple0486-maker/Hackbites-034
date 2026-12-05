-- Creates a dedicated role and databases for NAVI-SYNC on your local PostgreSQL.
-- Run from the backend folder (psql asks for the postgres password; it is never stored):
--
--   & "C:\Program Files\PostgreSQL\17\bin\psql.exe" -U postgres -h localhost -f scripts\create_dev_db.sql
--
-- You will then be asked to choose a password for the new "navisync" role.
-- Put that password into backend\.env (NAVISYNC_DATABASE_URL and NAVISYNC_TEST_DATABASE_URL).

CREATE ROLE navisync LOGIN;
\echo 'Choose a password for the navisync database role:'
\password navisync
CREATE DATABASE navisync OWNER navisync;
CREATE DATABASE navisync_test OWNER navisync;
