-- Money in and money out, from bank and card statements or typed in.
-- Safe to run more than once.
create table if not exists public.cashflow (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  account text not null,
  kind text not null check (kind in ('bank','card','typed')),
  on_date date not null,
  detail text not null,
  payee text not null default '',
  amount numeric not null check (amount > 0),
  direction text not null check (direction in ('in','out')),
  category text not null,
  chosen boolean not null default false,  -- the owner picked the category
  monthly boolean not null default false  -- typed in, and repeats every month
);
create index if not exists cashflow_user_id_idx on public.cashflow (user_id, on_date);
alter table public.cashflow enable row level security;
drop policy if exists "own rows" on public.cashflow;
create policy "own rows" on public.cashflow for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.cashflow from anon;
grant select, insert, update, delete on public.cashflow to authenticated;

-- A statement replaces what was saved for the same account between its first and last dates,
-- so monthly files add up and uploading one again does not double it.
create or replace function public.import_cashflow(p_account text, p_kind text, p_file_name text, p_rows jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare n integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'No payments found in the file';
  end if;
  perform public.clear_sample_data();
  delete from public.cashflow c
    where c.user_id = auth.uid() and c.account = p_account and c.kind <> 'typed'
      and c.on_date between (select min(r.on_date) from jsonb_to_recordset(p_rows) as r(on_date date))
                        and (select max(r.on_date) from jsonb_to_recordset(p_rows) as r(on_date date));
  insert into public.cashflow (account, kind, on_date, detail, payee, amount, direction, category, chosen)
    select p_account, p_kind, r.on_date, r.detail, r.payee, r.amount, r.direction, r.category, r.chosen
    from jsonb_to_recordset(p_rows) as r(on_date date, detail text, payee text, amount numeric, direction text, category text, chosen boolean);
  get diagnostics n = row_count;
  insert into public.imports (source, file_name, row_count) values (p_account || ' statement', p_file_name, n);
  return n;
end $$;
revoke execute on function public.import_cashflow(text, text, text, jsonb) from public, anon;
grant execute on function public.import_cashflow(text, text, text, jsonb) to authenticated;
notify pgrst, 'reload schema';
