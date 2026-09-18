begin;
select plan(2);

select has_extension('pgcrypto', 'pgcrypto extension is installed');
select isnt(gen_random_uuid(), gen_random_uuid(), 'gen_random_uuid() returns distinct values');

select * from finish();
rollback;
