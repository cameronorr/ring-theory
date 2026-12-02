-- Applied to the "Ring Theory" Supabase project (ca-central-1) on 2026-12-02.
-- One row per singer: their whole Ring Theory progress as JSON.
create table public.progress (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint progress_state_is_object check (jsonb_typeof(state) = 'object'),
  constraint progress_state_size check (pg_column_size(state) < 262144)
);

comment on table public.progress is 'Ring Theory progress: one JSON document per user, readable and writable only by that user.';

alter table public.progress enable row level security;

create policy "Users read their own progress" on public.progress
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users create their own progress" on public.progress
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users update their own progress" on public.progress
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users delete their own progress" on public.progress
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.progress from anon;
grant select, insert, update, delete on public.progress to authenticated;

-- Server-side timestamp on every write.
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger progress_touch_updated_at
  before insert or update on public.progress
  for each row execute function public.touch_updated_at();

-- Lets a signed-in user delete their own account (and, by cascade, their progress).
-- The security advisor flags this SECURITY DEFINER function on purpose: it only ever
-- deletes the caller's own auth.users row. App stores require in-app account deletion.
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
