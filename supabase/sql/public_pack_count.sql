-- Homepage: the live number of modules with a full practice pack ("N modules with full practice packs"),
-- so the page never shows a stale or conflicting figure. Read-only, no identifiers. (28 Nov 2026)
create or replace function public.public_pack_count()
returns integer
language sql
stable
security definer
set search_path to 'public'
as $$
  select count(*)::int from module_packs where status = 'done';
$$;
grant execute on function public.public_pack_count() to anon, authenticated;
