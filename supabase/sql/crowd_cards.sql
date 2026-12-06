-- Crowdsourced cards and modules (Dec 2026, from student feedback).
-- Students can share their own flashcards with everyone on a module, suggest a fix to one of a module's ready-made
-- cards, and add a module that isn't in the catalogue yet.
--   card_suggestions: shared cards and fixes wait here until the owner approves them (dashboard Account →
--     Student suggestions, admin only). An approved card joins module_flashcards for everyone; an approved fix
--     changes the card.
--   ucl_modules.added_by / pending: a student-added module is in that student's modules straight away and opens like
--     any other (the marker writes its Module Map), but stays out of the module search (mark.js filters pending)
--     until the owner approves it. Rejecting deletes it (and, by cascade, it leaves everyone's my_modules).

create table if not exists public.card_suggestions (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code text not null,
  topic_pos integer,
  front text not null check (char_length(front) between 2 and 600),
  back text not null check (char_length(back) between 1 and 1200),
  target_id bigint references public.module_flashcards(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
comment on table public.card_suggestions is 'Flashcards students shared with a module, and fixes they suggested to its ready-made cards. Written only by suggest_card(); the owner approves or rejects them (review_card_suggestion).';
create index if not exists card_suggestions_status on public.card_suggestions (status, created_at);
create index if not exists card_suggestions_user on public.card_suggestions (user_id, created_at);
alter table public.card_suggestions enable row level security;
drop policy if exists "own suggestions read" on public.card_suggestions;
create policy "own suggestions read" on public.card_suggestions for select using ((select auth.uid()) = user_id);

alter table public.ucl_modules add column if not exists added_by uuid references auth.users(id) on delete set null;
alter table public.ucl_modules add column if not exists pending boolean not null default false;

create or replace function public._is_owner_admin() returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from analytics_excluded where user_id = auth.uid() and is_admin);
$$;
revoke all on function public._is_owner_admin() from public;

-- Share a card with everyone on a module (p_target null), or suggest a fix to one of its ready-made cards.
create or replace function public.suggest_card(p_code text, p_front text, p_back text, p_topic_pos integer default null, p_target bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  c text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  f text := btrim(coalesce(p_front, ''));
  b text := btrim(coalesce(p_back, ''));
  tgt module_flashcards;
begin
  if me is null then return jsonb_build_object('ok', false, 'message', 'Sign in to share cards.'); end if;
  if char_length(c) < 3 or char_length(c) > 16 or not exists (select 1 from ucl_modules where code = c) then
    return jsonb_build_object('ok', false, 'message', 'That module can’t be found.');
  end if;
  if char_length(f) < 2 or char_length(b) < 1 then return jsonb_build_object('ok', false, 'message', 'Write both sides of the card first.'); end if;
  if char_length(f) > 600 or char_length(b) > 1200 then
    return jsonb_build_object('ok', false, 'message', 'That card is too long to share: 600 characters on the front and 1,200 on the back at most.');
  end if;
  if (select count(*) from card_suggestions where user_id = me and created_at > now() - interval '1 day') >= 40 then
    return jsonb_build_object('ok', false, 'message', 'You’ve shared 40 cards today, the most for one day. Try again tomorrow.');
  end if;
  if p_target is not null then
    select * into tgt from module_flashcards where id = p_target;
    if not found or tgt.code <> c then return jsonb_build_object('ok', false, 'message', 'That card can’t be found.'); end if;
    if tgt.front = f and tgt.back = b then return jsonb_build_object('ok', false, 'message', 'Change the card before sending your fix.'); end if;
  elsif exists (select 1 from module_flashcards where code = c and lower(front) = lower(f)) then
    return jsonb_build_object('ok', true, 'already', true, 'message', c || ' already has that card.');
  end if;
  if exists (select 1 from card_suggestions where user_id = me and code = c and status = 'pending'
             and lower(front) = lower(f) and coalesce(target_id, 0) = coalesce(p_target, 0)) then
    return jsonb_build_object('ok', true, 'already', true, 'message', 'You’ve already shared this. It’s waiting to be checked.');
  end if;
  insert into card_suggestions (user_id, code, topic_pos, front, back, target_id)
  values (me, c, coalesce(tgt.topic_pos, p_topic_pos), f, b, p_target);
  return jsonb_build_object('ok', true, 'message', case when p_target is null
    then 'Shared. Once it’s checked, everyone studying ' || c || ' gets it.'
    else 'Thanks. Your fix will be checked before the card changes.' end);
end $$;
revoke all on function public.suggest_card(text, text, text, integer, bigint) from public;
grant execute on function public.suggest_card(text, text, text, integer, bigint) to authenticated;

-- Add a module that isn't in the catalogue. It goes into the student's modules at once; others can't search for it
-- until it's approved.
create or replace function public.add_own_module(p_code text, p_title text, p_uni text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  c text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  t text := btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g'));
  u text := lower(btrim(coalesce(p_uni, '')));
  ex ucl_modules;
begin
  if me is null then return jsonb_build_object('ok', false, 'message', 'Sign in to add a module.'); end if;
  if u not in ('ucl', 'imperial', 'qmul', 'lse', 'kcl') then return jsonb_build_object('ok', false, 'message', 'Choose your university first.'); end if;
  if char_length(c) < 3 or char_length(c) > 12 then return jsonb_build_object('ok', false, 'message', 'Enter the module code from your timetable, like ECON0013.'); end if;
  if char_length(t) < 3 or char_length(t) > 140 then return jsonb_build_object('ok', false, 'message', 'Enter the module’s full name.'); end if;
  select * into ex from ucl_modules where code = c;
  if found then
    insert into my_modules (user_id, code) values (me, c) on conflict do nothing;
    return jsonb_build_object('ok', true, 'exists', true, 'code', c, 'title', ex.title, 'uni', ex.uni,
      'message', c || ' is already on Unizy, so it’s been added to your modules.');
  end if;
  if (select count(*) from ucl_modules where added_by = me and updated_at > now() - interval '1 day') >= 5 then
    return jsonb_build_object('ok', false, 'message', 'You can add up to 5 modules a day. Try again tomorrow.');
  end if;
  insert into ucl_modules (code, title, uni, department, added_by, pending) values (c, t, u, 'Added by a student', me, true);
  insert into my_modules (user_id, code) values (me, c) on conflict do nothing;
  return jsonb_build_object('ok', true, 'added', true, 'code', c, 'title', t, 'uni', u,
    'message', c || ' is in your modules. Its questions are written the first time you open it.');
end $$;
revoke all on function public.add_own_module(text, text, text) from public;
grant execute on function public.add_own_module(text, text, text) to authenticated;

-- Owner only: what's waiting to be checked.
create or replace function public.admin_suggestions()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not _is_owner_admin() then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true,
    'cards', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'code', s.code, 'topic_pos', s.topic_pos, 'front', s.front, 'back', s.back,
        'target', s.target_id, 'old_front', m.front, 'old_back', m.back, 'created_at', s.created_at,
        'same', (select count(*) from card_suggestions s2 where s2.code = s.code and s2.status = 'pending' and lower(s2.front) = lower(s.front))) order by s.created_at)
      from (select * from card_suggestions where status = 'pending' order by created_at limit 200) s left join module_flashcards m on m.id = s.target_id), '[]'::jsonb),
    'modules', coalesce((select jsonb_agg(jsonb_build_object('code', x.code, 'title', x.title, 'uni', x.uni, 'added', x.updated_at,
        'students', (select count(*) from my_modules mm where mm.code = x.code)) order by x.updated_at)
      from ucl_modules x where x.pending), '[]'::jsonb));
end $$;
revoke all on function public.admin_suggestions() from public;
grant execute on function public.admin_suggestions() to authenticated;

-- Owner only: approve (optionally after editing) or reject a shared card or fix.
create or replace function public.review_card_suggestion(p_id bigint, p_approve boolean, p_front text default null, p_back text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s card_suggestions; f text; b text; tp integer;
begin
  if not _is_owner_admin() then return jsonb_build_object('ok', false, 'message', 'Not allowed.'); end if;
  select * into s from card_suggestions where id = p_id for update;
  if not found or s.status <> 'pending' then return jsonb_build_object('ok', false, 'message', 'Already checked.'); end if;
  if not p_approve then
    update card_suggestions set status = 'rejected', reviewed_at = now() where id = p_id;
    return jsonb_build_object('ok', true, 'message', 'Rejected.');
  end if;
  f := coalesce(nullif(btrim(p_front), ''), s.front); b := coalesce(nullif(btrim(p_back), ''), s.back);
  if s.target_id is not null then
    update module_flashcards set front = f, back = b where id = s.target_id;
  else
    tp := coalesce(s.topic_pos, (select min(position) from module_topics where code = s.code), 0);
    insert into module_flashcards (code, topic_pos, position, front, back)
    values (s.code, tp, coalesce((select max(position) + 1 from module_flashcards where code = s.code and topic_pos = tp), 0), f, b)
    on conflict (code, front) do nothing;
  end if;
  -- the same card shared by others is approved with it
  update card_suggestions set status = 'approved', reviewed_at = now()
  where status = 'pending' and code = s.code and coalesce(target_id, 0) = coalesce(s.target_id, 0) and lower(front) = lower(s.front);
  return jsonb_build_object('ok', true, 'message', case when s.target_id is null then 'Added to ' || s.code || '.' else 'Card updated.' end);
end $$;
revoke all on function public.review_card_suggestion(bigint, boolean, text, text) from public;
grant execute on function public.review_card_suggestion(bigint, boolean, text, text) to authenticated;

-- Owner only: approve a student-added module (it shows in search) or reject it (deleted).
create or replace function public.review_module(p_code text, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not _is_owner_admin() then return jsonb_build_object('ok', false, 'message', 'Not allowed.'); end if;
  if p_approve then
    update ucl_modules set pending = false where code = p_code and pending;
    return jsonb_build_object('ok', found, 'message', case when found then p_code || ' approved.' else 'Already checked.' end);
  end if;
  delete from ucl_modules where code = p_code and pending;
  return jsonb_build_object('ok', found, 'message', case when found then p_code || ' removed.' else 'Already checked.' end);
end $$;
revoke all on function public.review_module(text, boolean) from public;
grant execute on function public.review_module(text, boolean) to authenticated;
