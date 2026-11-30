-- Pack queue, 30 Nov 2026 15:40 (Ammaar): UCL and Imperial (applied as migrations pack_queue_ucl_imperial and
-- pack_queue_imperial_first_years; supersedes the UCL-only scope in ucl_focus_review.sql).
-- Order: 1) modules students use that only need flashcards, 2) any other module a student uses (most students first;
-- the two Imperial Maths first-years who joined with ICFINTECH put MATH40001-40008 here), 3) UCL and Imperial taking
-- turns. Within UCL: years 1-3 first, then pack_priority (HPE/PPE/Economics/Management first), year, dissertations last.
-- Within Imperial: years 1-3 first, first-year modules before second and third, Mathematics first, then engineering
-- and Computing, then everything else; dissertations and projects last.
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
    from pack_gaps g left join demand d using (code)),
  open as (
    select g.code, m.uni, g.cards_first, g.users,
      row_number() over (partition by m.uni order by
        (coalesce(m.year_of_study, m.level - 3, 99) between 1 and 3) desc,
        case when m.uni = 'imperial' then (coalesce(m.year_of_study, m.level - 3, 99) = 1)::int else 0 end desc,
        case when m.uni = 'imperial' then
          case when m.department = 'Mathematics' then 0
               when m.department in ('Mechanical Engineering', 'Civil and Environmental Engineering', 'Chemical Engineering', 'Aeronautics',
                                     'Bioengineering', 'Computing', 'Materials', 'Earth Science and Engineering', 'Dyson School of Design Engineering',
                                     'Electrical and Electronic Engineering') then 1
               else 2 end
        else 0 end,
        (m.title ~* '(dissertation|research project|individual project|independent study|extended essay|placement|year abroad|study abroad|internship|thesis)') asc,
        public.pack_priority(m), coalesce(m.year_of_study, m.level - 3, 99), (g.topics > 0) desc, g.code) rn
    from g2 g
    join ucl_modules m using (code)
    left join pack_locks l using (code)
    where (g.topics = 0 or g.missing > 0)
      and (l.code is null or (l.finished_at is null and l.locked_at < now() - interval '75 minutes') or l.finished_at < now() - interval '2 hours')
      and m.uni in ('ucl', 'imperial'))
  select code into c from open
  order by cards_first desc, case when cards_first then users else 0 end desc, (users > 0) desc, users desc, rn, uni desc
  limit 1;
  if c is null then return null; end if;
  insert into pack_locks (code, locked_at, finished_at) values (c, now(), null)
    on conflict (code) do update set locked_at = now(), finished_at = null;
  return c;
end $function$;
revoke execute on function public.claim_pack_module() from public, anon, authenticated;
