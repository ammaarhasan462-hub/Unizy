-- Anatomy Recall (dashboard → Anatomy, medicine students): timed "Test" runs and a leaderboard per 3D set.
-- Score = time in ms + 2 s per wrong key + 2 s per hinted letter + 5 s per answer shown (worked out in the page,
-- re-checked here). Only each person's best score per set is ranked.

create table if not exists public.anatomy_runs (
  id bigserial primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  set_id text not null check (set_id ~ '^[a-z]{2,16}$'),
  parts int not null check (parts between 1 and 40),
  ms int not null,
  misses int not null default 0 check (misses >= 0),
  hints int not null default 0 check (hints >= 0),
  reveals int not null default 0 check (reveals >= 0),
  score_ms int not null,
  uni text,
  created_at timestamptz not null default now()
);
create index if not exists anatomy_runs_set_score on public.anatomy_runs (set_id, score_ms);
create index if not exists anatomy_runs_user on public.anatomy_runs (user_id, set_id);
alter table public.anatomy_runs enable row level security;
-- no table policies: reads and writes go through the functions below
revoke all on public.anatomy_runs from anon, authenticated;

-- the name shown on boards: the name chosen for Unwind if there is one, else "First L." from the profile
create or replace function public.anatomy_name(uid uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select shown_name from unwind_scores where user_id = uid and shown_name is not null order by day desc limit 1),
    (select case when array_length(w, 1) > 1 then w[1] || ' ' || left(w[array_length(w, 1)], 1) || '.' else w[1] end
       from (select regexp_split_to_array(btrim(display_name), '\s+') w from profiles where user_id = uid and nullif(btrim(display_name), '') is not null) x),
    'A medic');
$$;

create or replace function public.anatomy_board(p_set text)
returns json language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); res json;
begin
  if uid is null then raise exception 'sign in'; end if;
  with best as (
    select distinct on (user_id) user_id, score_ms, ms, misses + hints + reveals as slips, uni, created_at
    from anatomy_runs where set_id = p_set
    order by user_id, score_ms asc, created_at asc
  ), ranked as (
    select b.*, rank() over (order by score_ms asc, created_at asc) rk from best b
  )
  select json_build_object(
    'total', (select count(*) from ranked),
    'rows', coalesce((select json_agg(json_build_object('rank', rk, 'name', anatomy_name(user_id), 'uni', uni, 'score', score_ms, 'me', user_id = uid) order by rk)
                      from (select * from ranked order by rk limit 10) t), '[]'::json),
    'mine', (select json_build_object('rank', rk, 'name', anatomy_name(user_id), 'uni', uni, 'score', score_ms, 'me', true) from ranked where user_id = uid)
  ) into res;
  return res;
end $$;

create or replace function public.anatomy_submit(p_set text, p_parts int, p_ms int, p_misses int, p_hints int, p_reveals int, p_uni text)
returns json language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); sc int; prev int;
begin
  if uid is null then raise exception 'sign in'; end if;
  if p_set !~ '^[a-z]{2,16}$' or p_parts not between 1 and 40 then raise exception 'bad set'; end if;
  -- at least ~0.5 s a part and at most an hour: anything else isn't a real run
  if p_ms < p_parts * 500 or p_ms > 3600000 or p_misses < 0 or p_hints < 0 or p_reveals < 0 then raise exception 'bad run'; end if;
  -- no more than 40 runs per person per set per day
  if (select count(*) from anatomy_runs where user_id = uid and set_id = p_set and created_at > now() - interval '1 day') >= 40 then
    return json_build_object('saved', false, 'board', anatomy_board(p_set));
  end if;
  sc := p_ms + 2000 * p_misses + 2000 * p_hints + 5000 * p_reveals;
  select min(score_ms) into prev from anatomy_runs where user_id = uid and set_id = p_set;
  insert into anatomy_runs (user_id, set_id, parts, ms, misses, hints, reveals, score_ms, uni)
  values (uid, p_set, p_parts, p_ms, p_misses, p_hints, p_reveals, sc, left(nullif(btrim(p_uni), ''), 12));
  return json_build_object('saved', true, 'score', sc, 'best', least(sc, coalesce(prev, sc)), 'pb', prev is null or sc < prev, 'prev', prev, 'board', anatomy_board(p_set));
end $$;

-- your best score per set, and whether this account can see Anatomy without a medicine course (owner/admin accounts)
create or replace function public.anatomy_me()
returns json language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then return json_build_object('admin', false, 'best', '{}'::json); end if;
  return json_build_object(
    'admin', exists (select 1 from analytics_excluded where user_id = uid and is_admin),
    'best', coalesce((select json_object_agg(set_id, s) from (select set_id, min(score_ms) s from anatomy_runs where user_id = uid group by set_id) t), '{}'::json));
end $$;

revoke execute on function public.anatomy_name(uuid) from public, anon, authenticated;
revoke execute on function public.anatomy_board(text), public.anatomy_submit(text, int, int, int, int, int, text), public.anatomy_me() from public, anon;
grant execute on function public.anatomy_board(text), public.anatomy_submit(text, int, int, int, int, int, text), public.anatomy_me() to authenticated;
