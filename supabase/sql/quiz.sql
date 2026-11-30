-- Quiz (dashboard → Quiz, every course except medicine and dentistry, which get Anatomy): timed games built from
-- each module's flashcards. A "set" is one topic of one module ('ECON0013:3') or the whole module ('ECON0013:all').
-- Two timed modes have leaderboards:
--   test  — pick the right answer out of four for every card; +5 s per wrong pick
--   match — pair every prompt with its answer, six at a time; +2 s per wrong pair
-- Score = time in ms + penalties (worked out in the page, re-checked here). Only each person's best score per set
-- and mode is ranked.

create table if not exists public.quiz_runs (
  id bigserial primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  set_id text not null check (set_id ~ '^[A-Za-z0-9]{2,14}:(all|[0-9]{1,2})$'),
  mode text not null check (mode in ('test', 'match')),
  cards int not null check (cards between 4 and 40),
  ms int not null,
  misses int not null default 0 check (misses >= 0),
  score_ms int not null,
  uni text,
  created_at timestamptz not null default now()
);
create index if not exists quiz_runs_set_score on public.quiz_runs (set_id, mode, score_ms);
create index if not exists quiz_runs_user on public.quiz_runs (user_id, set_id, mode);
alter table public.quiz_runs enable row level security;
-- no table policies: reads and writes go through the functions below
revoke all on public.quiz_runs from anon, authenticated;

-- the name shown on boards: the name chosen for Unwind if there is one, else "First L." from the profile
create or replace function public.quiz_name(uid uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select shown_name from unwind_scores where user_id = uid and shown_name is not null order by day desc limit 1),
    (select case when array_length(w, 1) > 1 then w[1] || ' ' || left(w[array_length(w, 1)], 1) || '.' else w[1] end
       from (select regexp_split_to_array(btrim(display_name), '\s+') w from profiles where user_id = uid and nullif(btrim(display_name), '') is not null) x),
    'A student');
$$;

create or replace function public.quiz_board(p_set text, p_mode text)
returns json language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); res json;
begin
  if uid is null then raise exception 'sign in'; end if;
  with best as (
    select distinct on (user_id) user_id, score_ms, uni, created_at
    from quiz_runs where set_id = p_set and mode = p_mode
    order by user_id, score_ms asc, created_at asc
  ), ranked as (
    select b.*, rank() over (order by score_ms asc, created_at asc) rk from best b
  )
  select json_build_object(
    'total', (select count(*) from ranked),
    'rows', coalesce((select json_agg(json_build_object('rank', rk, 'name', quiz_name(user_id), 'uni', uni, 'score', score_ms, 'me', user_id = uid) order by rk)
                      from (select * from ranked order by rk limit 10) t), '[]'::json),
    'mine', (select json_build_object('rank', rk, 'name', quiz_name(user_id), 'uni', uni, 'score', score_ms, 'me', true) from ranked where user_id = uid)
  ) into res;
  return res;
end $$;

create or replace function public.quiz_submit(p_set text, p_mode text, p_cards int, p_ms int, p_misses int, p_uni text)
returns json language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); sc int; prev int;
begin
  if uid is null then raise exception 'sign in'; end if;
  if p_set !~ '^[A-Za-z0-9]{2,14}:(all|[0-9]{1,2})$' or p_mode not in ('test', 'match') or p_cards not between 4 and 40 then raise exception 'bad set'; end if;
  -- the module must exist and have cards (or quick-recall questions) for that many prompts
  if not exists (select 1 from ucl_modules where code = split_part(p_set, ':', 1)) then raise exception 'bad set'; end if;
  -- at least ~0.4 s a card and at most an hour: anything else isn't a real run
  if p_ms < p_cards * 400 or p_ms > 3600000 or p_misses < 0 or p_misses > 400 then raise exception 'bad run'; end if;
  -- no more than 40 runs per person per set and mode per day
  if (select count(*) from quiz_runs where user_id = uid and set_id = p_set and mode = p_mode and created_at > now() - interval '1 day') >= 40 then
    return json_build_object('saved', false, 'board', quiz_board(p_set, p_mode));
  end if;
  sc := p_ms + (case when p_mode = 'test' then 5000 else 2000 end) * p_misses;
  select min(score_ms) into prev from quiz_runs where user_id = uid and set_id = p_set and mode = p_mode;
  insert into quiz_runs (user_id, set_id, mode, cards, ms, misses, score_ms, uni)
  values (uid, p_set, p_mode, p_cards, p_ms, p_misses, sc, left(nullif(btrim(p_uni), ''), 12));
  return json_build_object('saved', true, 'score', sc, 'best', least(sc, coalesce(prev, sc)), 'pb', prev is null or sc < prev, 'prev', prev, 'board', quiz_board(p_set, p_mode));
end $$;

-- your best score per set and mode, keyed 'ECON0013:3/test'
create or replace function public.quiz_me()
returns json language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then return '{}'::json; end if;
  return coalesce((select json_object_agg(set_id || '/' || mode, s) from (select set_id, mode, min(score_ms) s from quiz_runs where user_id = uid group by set_id, mode) t), '{}'::json);
end $$;

revoke execute on function public.quiz_name(uuid) from public, anon, authenticated;
revoke execute on function public.quiz_board(text, text), public.quiz_submit(text, text, int, int, int, text), public.quiz_me() from public, anon;
grant execute on function public.quiz_board(text, text), public.quiz_submit(text, text, int, int, int, text), public.quiz_me() to authenticated;

-- cards per topic for the Quiz picker (a topic without its own flashcards yet falls back to its quick-recall questions)
create or replace view public.quiz_topic_counts with (security_invoker = true) as
select t.code, t.position as topic_pos, t.title,
  (select count(*) from module_flashcards f where f.code = t.code and f.topic_pos = t.position)::int as cards,
  (select count(*) from module_questions q where q.code = t.code and q.topic_pos = t.position and q.tier = 'foundation' and q.kind = 'recall' and q.answer is not null)::int as recall
from module_topics t;
grant select on public.quiz_topic_counts to anon, authenticated;
