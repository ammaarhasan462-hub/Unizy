-- Pack queue, 30 Nov 2026 (Ammaar): every UCL module, first-, second- and third-year modules first.
-- Medicine and dentistry at other universities, and Imperial, LSE, King's and Queen Mary modules, are out of the
-- queue until Ammaar says otherwise. Within years 1-3, pack_priority still puts HPE, PPE, Economics, Management and
-- the Global Business School for Health first, and dissertations and placements last.
--
-- Peer review (accuracy): each pack-writing run starts by checking one module that another run finished.
-- pack_locks.reviewed_at marks the module as taken for review, so two runs never review the same one.

alter table public.pack_locks add column if not exists reviewed_at timestamptz;

create or replace function public.claim_pack_module()
returns text language plpgsql security definer set search_path to 'public' as $function$
declare c text;
begin
  perform pg_advisory_xact_lock(424242);
  with demand as (
    select code, count(distinct user_id) users from (
      select code, user_id from my_modules union select code, user_id from mark_attempts
      union select code, user_id from recall_log union select code, user_id from topic_ratings) d group by code),
  g2 as (
    select g.*, coalesce(coalesce(d.users, 0) > 0 and g.missing_q = 0 and g.missing_cards > 0, false) cards_first, coalesce(d.users, 0) users
    from pack_gaps g left join demand d using (code))
  select g.code into c
  from g2 g
  join ucl_modules m using (code)
  left join pack_locks l using (code)
  where (g.topics = 0 or g.missing > 0)
    and (l.code is null or (l.finished_at is null and l.locked_at < now() - interval '75 minutes') or l.finished_at < now() - interval '2 hours')
    -- Scope (Ammaar, 30 Nov 2026): UCL modules only, years 1-3 first.
    and m.uni = 'ucl'
  -- first: modules students already use whose questions are complete and only need flashcards, most students first (Ammaar, 23 Nov 2026)
  order by g.cards_first desc,
    case when g.cards_first then g.users else 0 end desc,
    (coalesce(m.year_of_study, m.level - 3, 99) between 1 and 3) desc,
    public.pack_priority(m),
    coalesce(m.year_of_study, m.level - 3, 99),
    g.users desc, (g.topics > 0) desc, g.code
  limit 1;
  if c is null then return null; end if;
  insert into pack_locks (code, locked_at, finished_at) values (c, now(), null)
    on conflict (code) do update set locked_at = now(), finished_at = null;
  return c;
end $function$;

-- the next finished module for a peer review (oldest unreviewed first, finished in the last 3 days)
create or replace function public.claim_review_module()
returns text language plpgsql security definer set search_path to 'public' as $function$
declare c text;
begin
  perform pg_advisory_xact_lock(424243);
  select l.code into c from pack_locks l join pack_gaps g using (code)
  where l.finished_at > now() - interval '3 days' and l.reviewed_at is null and g.missing = 0
  order by l.finished_at limit 1;
  if c is null then return null; end if;
  update pack_locks set reviewed_at = now() where code = c;
  return c;
end $function$;

revoke execute on function public.claim_pack_module() from public, anon, authenticated;
revoke execute on function public.claim_review_module() from public, anon, authenticated;
