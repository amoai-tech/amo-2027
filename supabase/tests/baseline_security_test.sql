BEGIN;
SELECT plan(14);

SELECT ok(
  NOT (rolsuper OR rolinherit OR rolcreaterole OR rolcreatedb OR rolcanlogin OR rolreplication OR rolbypassrls),
  'amo_app_writer is NOLOGIN and has no elevated attributes'
) FROM pg_roles WHERE rolname = 'amo_app_writer';

SELECT ok(
  has_schema_privilege('amo_app_writer', 'private', 'USAGE'),
  'amo_app_writer can use the private schema'
);

SELECT ok(
  NOT has_schema_privilege('anon', 'private', 'USAGE'),
  'anon cannot use the private schema'
);

SELECT ok(
  has_schema_privilege('authenticated', 'private', 'USAGE'),
  'authenticated can use the private schema for invoker RPC wrappers'
);

SELECT ok(
  NOT has_schema_privilege('service_role', 'private', 'USAGE'),
  'service_role cannot use the private schema by default'
);

SELECT ok(
  NOT has_schema_privilege('amo_app_writer', 'public', 'CREATE'),
  'amo_app_writer cannot create objects in public'
);

SELECT is(
  (SELECT count(*)::int FROM auth.users WHERE email LIKE 'seed-user-%@example.invalid'),
  2,
  'two synthetic seed users exist'
);

SELECT is(
  (SELECT count(*)::int FROM auth.users WHERE email LIKE 'seed-user-%@example.invalid' AND (
    confirmation_token IS NULL OR recovery_token IS NULL OR email_change IS NULL
    OR email_change_token_new IS NULL OR email_change_token_current IS NULL
    OR phone_change IS NULL OR phone_change_token IS NULL OR reauthentication_token IS NULL
  )),
  0,
  'seed users have empty token columns (no NULL token strings)'
);

SELECT ok(
  (SELECT count(*) FROM pg_default_acl d
   JOIN pg_namespace n ON n.oid = d.defaclnamespace
   WHERE n.nspname = 'public'
     AND pg_get_userbyid(d.defaclrole) = 'postgres'
     AND d.defaclacl::text ~ '(anon|authenticated|service_role)') = 0,
  'public default privileges do not grant anon/authenticated/service_role'
);

SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM pg_default_acl d
    JOIN pg_namespace n ON n.oid = d.defaclnamespace
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE pg_get_userbyid(d.defaclrole) = 'postgres'
      AND n.nspname = 'public' AND a.grantee = 0
  ),
  'public default privileges do not grant PUBLIC'
);

SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM pg_default_acl d
    LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE pg_get_userbyid(d.defaclrole) = 'postgres'
      AND (n.nspname = 'private' OR n.nspname IS NULL)
      AND a.grantee <> 0
      AND a.grantee <> (SELECT r.oid FROM pg_roles r WHERE r.rolname = 'postgres')
  ),
  'postgres global/private default privileges grant only postgres'
);

CREATE FUNCTION public.pgtap_public_default_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';
CREATE FUNCTION private.pgtap_private_default_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';
CREATE TABLE private.pgtap_private_default_table (id integer);

SELECT ok(
  NOT has_function_privilege('anon', 'public.pgtap_public_default_fn()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.pgtap_public_default_fn()', 'EXECUTE'),
  'new public functions are not executable by anon/authenticated by default'
);

SELECT ok(
  NOT has_table_privilege('anon', 'private.pgtap_private_default_table', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'private.pgtap_private_default_table', 'SELECT'),
  'new private tables grant no SELECT to anon/authenticated by default'
);

SELECT ok(
  NOT has_function_privilege('anon', 'private.pgtap_private_default_fn()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.pgtap_private_default_fn()', 'EXECUTE'),
  'new private functions are not executable by anon/authenticated by default'
);

SELECT * FROM finish();
ROLLBACK;
