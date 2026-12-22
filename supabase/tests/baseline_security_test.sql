BEGIN;
SELECT plan(8);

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

SELECT ok(
  (SELECT count(*) FROM pg_default_acl d
   JOIN pg_namespace n ON n.oid = d.defaclnamespace
   WHERE n.nspname = 'public'
     AND pg_get_userbyid(d.defaclrole) = 'postgres'
     AND d.defaclacl::text ~ '(anon|authenticated|service_role)') = 0,
  'public default privileges do not grant anon/authenticated/service_role'
);

SELECT * FROM finish();
ROLLBACK;
