-- AMO-37 — isolated local database baseline: private writer role, private schema,
-- default privileges and baseline revokes.
--
-- Scope: this migration intentionally creates NO application tables. AMO-39 owns
-- the five core tables, constraints, indexes, RLS policies and per-object grants.
-- AMO-40/41 own the SECURITY DEFINER helpers and the ownership transfer.
--
-- Idempotency / replay:
--   * PostgreSQL roles are cluster-scoped and survive `supabase db reset`, which
--     recreates the database. A bare CREATE ROLE therefore fails on the second
--     reset; the DO block + ALTER ROLE below make replay idempotent and also
--     re-assert the least-privilege attributes on an existing role.
--   * ALTER DEFAULT PRIVILEGES only affects future objects created by `postgres`
--     (the migration runner role on local Supabase and hosted Supabase). If a
--     hosted deployment runs migrations as a different role, review and harden
--     that role's default privileges separately and verify `pg_default_acl`.
--
-- Security intent (docs/01-implementation-plan.md §4.3/§4.5 and
-- supabase-verification §4.3):
--   * `amo_app_writer` is NOLOGIN, NOINHERIT, NOSUPERUSER, NOCREATEDB,
--     NOCREATEROLE, NOREPLICATION, NOBYPASSRLS. Future SECURITY DEFINER helpers
--     (AMO-40/41) MUST be owned by this role via
--     `ALTER FUNCTION ... OWNER TO amo_app_writer;` so that RLS applies to them.
--     A helper left owned by `postgres` would bypass RLS. Ownership transfer is
--     deliberately not done here because no helpers exist yet.
--   * `private` is never exposed through the Data API (`api.schemas = ["public"]`).
--   * Future objects in `public` created by postgres do not inherit automatic
--     grants for anon/authenticated/service_role, and functions created by
--     postgres do not inherit the global PUBLIC EXECUTE default.

begin;

-- 1. Dedicated writer role (cluster-scoped; idempotent across resets).
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'amo_app_writer') then
    create role amo_app_writer
      nologin
      noinherit
      nosuperuser
      nocreatedb
      nocreaterole
      noreplication
      nobypassrls;
  end if;
end
$$;

-- Guard: on Supabase the migration runner (`postgres`) is not a superuser
-- (supabase_admin is). Only a superuser can create or demote a SUPERUSER role,
-- and PostgreSQL rejects `ALTER ROLE ... NOSUPERUSER` from a non-superuser even
-- when the target is not a superuser ("Only roles with the SUPERUSER attribute
-- may alter roles with the SUPERUSER attribute"). If an existing
-- amo_app_writer somehow has SUPERUSER, stop loudly instead of continuing with
-- an elevated writer role.
do $$
declare
  v_rolsuper boolean;
begin
  select r.rolsuper into v_rolsuper
    from pg_catalog.pg_roles r
   where r.rolname = 'amo_app_writer';

  if v_rolsuper then
    raise exception
      'amo_app_writer must not have SUPERUSER; refusing to continue. A superuser must run: ALTER ROLE amo_app_writer NOSUPERUSER;';
  end if;
end
$$;

-- Re-assert the remaining least-privilege attributes even when the role already
-- exists from an earlier reset or a misconfigured environment. (NOSUPERUSER is
-- intentionally omitted; see the guard above.)
alter role amo_app_writer
  nologin
  noinherit
  nocreatedb
  nocreaterole
  noreplication
  nobypassrls;

-- 2. Unexposed `private` schema for SECURITY DEFINER helpers and trigger functions.
create schema if not exists private;

revoke all on schema private from public;
revoke all on schema private from anon, authenticated, service_role;

-- USAGE for authenticated is required so the public SECURITY INVOKER wrappers
-- (AMO-40/41) can resolve and execute private helpers in the same call chain.
-- It exposes no objects by itself: every object in `private` still needs an
-- explicit grant, and the schema is not listed in `api.schemas`.
grant usage on schema private to authenticated;

-- The writer role owns future private helpers and may call helper-to-helper
-- functions inside `private`. It gets no table privileges here; AMO-39 grants
-- only the exact table privileges each helper needs.
grant usage on schema private to amo_app_writer;

-- 3. Public schema hardening. Keep USAGE for authenticated (the Data API needs
-- it); only remove CREATE from PUBLIC (already the PG15+ default, re-asserted).
revoke create on schema public from public;
grant usage on schema public to amo_app_writer;

-- 4. Default privileges for future objects created by the migration runner.
-- Supabase's default setup automatically grants new `public` objects to
-- anon/authenticated/service_role. Remove those defaults so AMO-39 can grant
-- only what each table/function needs. A revoke limited to a schema cannot
-- remove the global PUBLIC EXECUTE default for functions, so that is revoked
-- separately (below).
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated, service_role;

-- Global function default (applies to every schema, including `private`):
-- PostgreSQL makes functions executable by PUBLIC by default; helpers must be
-- granted explicitly to authenticated only.
alter default privileges for role postgres
  revoke execute on functions from public;

-- Defense in depth for the private schema: never auto-grant future private
-- objects to Data API roles or PUBLIC.
alter default privileges for role postgres in schema private
  revoke all on tables from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema private
  revoke all on sequences from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema private
  revoke all on functions from public, anon, authenticated, service_role;

commit;
