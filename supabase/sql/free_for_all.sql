-- 23 Dec 2026: Unizy is free for every student. No trial and nothing to buy.
-- Everyone signed in: 3 answers marked and 5 tutor questions a day (UK days). Change the numbers in ai_settings
-- (free_daily_assess, free_daily_actions). The daily £ budget (daily_budget_gbp) still caps the total spend.
-- "Boost" is the old Pro (up to 30 answers a day): society codes, coursemate invites and shared marked answers still switch
-- it on through public.billing, so every code already given out keeps working until its date. It is never sold.
-- To go back: re-run trial_3day.sql, then the plan_status in the previous version of the database.

alter table public.ai_settings
  add column if not exists free_daily_assess int not null default 3,
  add column if not exists free_daily_actions int not null default 5;

-- plan: 'pro' (shown to students as Boost) or 'free'. No 'trial' any more.
create or replace function public.plan_status(p_user uuid)
 returns jsonb language plpgsql stable security definer set search_path to ''
as $function$
declare
  s public.ai_settings; created timestamptz; trial_end timestamptz; b public.billing; sub public.stripe_subscriptions;
begin
  select * into s from public.ai_settings where id;
  select created_at into created from auth.users where id = p_user;
  trial_end := greatest(coalesce(created, now()), s.trial_launch) + make_interval(days => s.trial_days);
  select * into sub from public.stripe_subscriptions where user_id = p_user and status in ('active','trialing','past_due') and coalesce(period_end, now() + interval '1 day') > now() order by period_end desc nulls first limit 1;
  if found then
    return jsonb_build_object('tier', 'pro', 'plan', 'monthly', 'until', sub.period_end, 'renews', not sub.cancel_at_period_end and sub.status <> 'past_due', 'trialEnds', trial_end);
  end if;
  select * into b from public.billing where user_id = p_user;
  if found and b.pass_until is not null and b.pass_until > now() then
    return jsonb_build_object('tier', 'pro', 'plan', b.pass_plan, 'until', b.pass_until, 'renews', false, 'trialEnds', trial_end);
  end if;
  return jsonb_build_object('tier', 'free', 'plan', null, 'until', null, 'renews', false, 'trialEnds', trial_end);
end $function$;

create or replace function public.ai_take_plan(p_user uuid, p_units integer, p_kind text)
 returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare
  s public.ai_settings; st jsonb; tier text; v_day date := (now() at time zone 'Europe/London')::date;
  v_global int; v_used int; cap int; u public.ai_usage; spent numeric; is_mark boolean := p_kind = 'assess';
begin
  select * into s from public.ai_settings where id;
  st := public.plan_status(p_user); tier := st->>'tier';
  select coalesce(usd, 0) into spent from public.ai_spend where day = v_day;
  if coalesce(spent, 0) >= s.daily_budget_gbp * s.usd_per_gbp then return jsonb_build_object('ok', false, 'tier', tier, 'reason', 'budget'); end if;
  select coalesce(sum(units), 0) into v_global from public.ai_usage where day = v_day;
  if v_global + p_units > s.global_daily_units then return jsonb_build_object('ok', false, 'tier', tier, 'reason', 'global'); end if;
  insert into public.ai_usage (user_id, day, units) values (p_user, v_day, 0) on conflict (user_id, day) do nothing;

  if tier = 'pro' then
    cap := s.pro_daily_units;
    update public.ai_usage set units = units + p_units, assess = assess + is_mark::int, actions = actions + (not is_mark)::int
      where user_id = p_user and day = v_day and units + p_units <= cap returning units into v_used;
    if v_used is null then return jsonb_build_object('ok', false, 'tier', tier, 'reason', 'daily'); end if;
    return jsonb_build_object('ok', true, 'tier', tier, 'left', cap - v_used, 'period', 'day');
  end if;

  -- free: a daily allowance for everyone, for as long as they like
  update public.ai_usage set units = units + p_units, assess = assess + is_mark::int, actions = actions + (not is_mark)::int
    where user_id = p_user and day = v_day and units + p_units <= s.user_daily_units
      and case when is_mark then assess + 1 <= s.free_daily_assess else actions + 1 <= s.free_daily_actions end
    returning * into u;
  if u.user_id is null then
    select * into u from public.ai_usage where user_id = p_user and day = v_day;
    if is_mark and u.assess >= s.free_daily_assess then
      return jsonb_build_object('ok', false, 'tier', tier, 'reason', 'free_daily_assess', 'message',
        'That’s today’s ' || s.free_daily_assess || ' marked answers. You get ' || s.free_daily_assess || ' more after midnight (UK time). Want more today? Invite a coursemate from Account and you both get 7 days of Boost.');
    elsif not is_mark and u.actions >= s.free_daily_actions then
      return jsonb_build_object('ok', false, 'tier', tier, 'reason', 'free_daily_actions', 'message',
        'That’s today’s ' || s.free_daily_actions || ' tutor questions. You get ' || s.free_daily_actions || ' more after midnight (UK time). Practice questions and flashcards still work.');
    end if;
    return jsonb_build_object('ok', false, 'tier', tier, 'reason', 'daily');
  end if;
  return jsonb_build_object('ok', true, 'tier', tier, 'period', 'day',
    'left', case when is_mark then s.free_daily_assess - u.assess else s.free_daily_actions - u.actions end);
end $function$;

create or replace function public.ai_refund_plan(p_user uuid, p_units integer, p_kind text, p_tier text)
 returns void language plpgsql security definer set search_path to ''
as $function$
declare is_mark boolean := p_kind = 'assess';
begin
  update public.ai_usage set units = greatest(0, units - p_units),
    assess = greatest(0, assess - is_mark::int), actions = greatest(0, actions - (not is_mark)::int)
    where user_id = p_user and day = (now() at time zone 'Europe/London')::date;
end $function$;

create or replace function public.my_plan()
 returns jsonb language plpgsql stable security definer set search_path to ''
as $function$
declare me uuid := auth.uid(); st jsonb; s public.ai_settings; u public.ai_usage;
begin
  if me is null then raise exception 'not signed in'; end if;
  select * into s from public.ai_settings where id;
  st := public.plan_status(me);
  select * into u from public.ai_usage where user_id = me and day = (now() at time zone 'Europe/London')::date;
  if st->>'tier' = 'free' then
    return st || jsonb_build_object('unitsLeft', s.user_daily_units - coalesce(u.units, 0),
      'assessLeft', greatest(0, s.free_daily_assess - coalesce(u.assess, 0)), 'actionsLeft', greatest(0, s.free_daily_actions - coalesce(u.actions, 0)),
      'assessPerDay', s.free_daily_assess, 'actionsPerDay', s.free_daily_actions, 'trialOver', false);
  end if;
  return st || jsonb_build_object('unitsLeft', s.pro_daily_units - coalesce(u.units, 0));
end $function$;

-- words students see: Pro -> Boost
do $do$
declare f text; d text;
begin
  foreach f in array array['redeem_code', 'claim_referral'] loop
    select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = f;
    d := replace(replace(replace(d, 'code: Pro is on until', 'code: Boost is on until'), '|| '' Pro is on until ', '|| '' Boost is on until '), '7 days of Pro', '7 days of Boost');
    execute d;
  end loop;
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = '_review_gate';
  d := replace(d, 'Start your free trial first: open Unizy and set up your university and course. You don''''t need to use the tutor.', 'Set up Unizy first: open your dashboard and pick your university and course.');
  execute d;
end $do$;

-- counts for the "Beat my mark" links (anonymous daily totals, like every other event)
do $do$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'track_event';
  if position('beat_share' in d) = 0 then
    d := replace(d, '''share_grade'',', '''share_grade'', ''beat_share'', ''beat_open'', ''beat_done'', ''beat_won'',');
    execute d;
  end if;
end $do$;
