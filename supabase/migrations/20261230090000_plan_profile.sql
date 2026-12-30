-- One row per user: risk questionnaire answers and the "Also check" answers.
-- Safe to run more than once.
create table if not exists public.plan_profile (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  risk smallint[] check (risk is null or array_length(risk, 1) = 5),
  checks jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.plan_profile enable row level security;
drop policy if exists "own rows" on public.plan_profile;
create policy "own rows" on public.plan_profile for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.plan_profile from anon;
grant select, insert, update, delete on public.plan_profile to authenticated;
notify pgrst, 'reload schema';
