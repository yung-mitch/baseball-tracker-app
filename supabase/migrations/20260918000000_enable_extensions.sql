-- pgcrypto provides gen_random_uuid() for default primary keys.
create extension if not exists pgcrypto;

-- pgTAP provides the test assertion functions used by `supabase test db`.
create extension if not exists pgtap with schema extensions;
