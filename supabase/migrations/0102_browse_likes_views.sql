-- Wave 78 — Browse feed likes + views (Dec 26 2026).
-- Real counts only: no seeding, new public items start at 0.
-- Likes: one per account per public item. Views: one counted view
-- per viewer per item per day (viewer_key = account id signed-in,
-- else an on-device random id). Only is_public items can be liked,
-- viewed, or counted — enforced in policies and RPCs.
-- Apply in Supabase SQL editor; code degrades gracefully (counts
-- hidden, like button explains) until then.

create table if not exists public.browse_likes (
  user_id uuid not null references auth.users (id) on delete cascade,
  guide_id uuid not null references public.study_guides (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, guide_id)
);
create index if not exists browse_likes_guide_idx
  on public.browse_likes (guide_id);

create table if not exists public.browse_views (
  guide_id uuid not null references public.study_guides (id) on delete cascade,
  viewer_key text not null check (char_length(viewer_key) between 8 and 80),
  view_day date not null default current_date,
  created_at timestamptz not null default now(),
  primary key (guide_id, viewer_key, view_day)
);
create index if not exists browse_views_guide_idx
  on public.browse_views (guide_id);

alter table public.browse_likes enable row level security;
alter table public.browse_views enable row level security;

-- Users manage only their own likes, and only on public items.
drop policy if exists browse_likes_own_read on public.browse_likes;
create policy browse_likes_own_read on public.browse_likes
  for select using (auth.uid() = user_id);
drop policy if exists browse_likes_own_insert on public.browse_likes;
create policy browse_likes_own_insert on public.browse_likes
  for insert with check (
    auth.uid() = user_id
    and exists (select 1 from public.study_guides g
                where g.id = guide_id and g.is_public = true)
  );
drop policy if exists browse_likes_own_delete on public.browse_likes;
create policy browse_likes_own_delete on public.browse_likes
  for delete using (auth.uid() = user_id);
grant select, insert, delete on public.browse_likes to authenticated;

-- Views: no direct client access; record/count via RPCs below.
revoke all on public.browse_views from anon, authenticated;

-- Counts for public items only. Returns
-- { "<guide_id>": {"likes": n, "views": n}, ... } for ids that are
-- actually public; private/unknown ids are simply absent.
create or replace function public.browse_feed_counts(p_guide_ids uuid[])
returns jsonb language sql security definer set search_path = public stable as $$
  select coalesce(jsonb_object_agg(g.id::text, jsonb_build_object(
    'likes', (select count(*) from public.browse_likes l where l.guide_id = g.id),
    'views', (select count(*) from public.browse_views v where v.guide_id = g.id)
  )), '{}'::jsonb)
  from public.study_guides g
  where g.id = any(p_guide_ids) and g.is_public = true;
$$;
grant execute on function public.browse_feed_counts(uuid[]) to anon, authenticated;

-- Record a deduped view; returns the item's total views, or -1 when
-- the item is not public (nothing recorded).
create or replace function public.record_browse_view(p_guide_id uuid, p_viewer_key text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_total bigint;
begin
  if p_viewer_key is null or char_length(p_viewer_key) not between 8 and 80 then
    return -1;
  end if;
  if not exists (select 1 from public.study_guides
                 where id = p_guide_id and is_public = true) then
    return -1;
  end if;
  insert into public.browse_views (guide_id, viewer_key)
  values (p_guide_id, p_viewer_key)
  on conflict (guide_id, viewer_key, view_day) do nothing;
  select count(*) into v_total from public.browse_views where guide_id = p_guide_id;
  return v_total;
end;
$$;
grant execute on function public.record_browse_view(uuid, text) to anon, authenticated;

-- Toggle the caller's like; returns {"liked": bool, "likes": n}
-- or null when signed out / item not public.
create or replace function public.toggle_browse_like(p_guide_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_liked boolean; v_total bigint;
begin
  if v_uid is null then return null; end if;
  if not exists (select 1 from public.study_guides
                 where id = p_guide_id and is_public = true) then
    return null;
  end if;
  delete from public.browse_likes where user_id = v_uid and guide_id = p_guide_id;
  if found then
    v_liked := false;
  else
    insert into public.browse_likes (user_id, guide_id) values (v_uid, p_guide_id)
    on conflict do nothing;
    v_liked := true;
  end if;
  select count(*) into v_total from public.browse_likes where guide_id = p_guide_id;
  return jsonb_build_object('liked', v_liked, 'likes', v_total);
end;
$$;
grant execute on function public.toggle_browse_like(uuid) to authenticated;

notify pgrst, 'reload schema';
