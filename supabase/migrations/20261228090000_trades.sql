-- Purchase and sale history, plus the extra figures in a broker's holdings file.
-- Safe to run more than once.
alter table public.holdings add column if not exists code text;
alter table public.holdings add column if not exists isin text;
alter table public.holdings add column if not exists day_change numeric; -- percent since the previous close
alter table public.holdings add column if not exists booked numeric;     -- profit already realised, from the broker

create table if not exists public.trades (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  account text not null,
  asset_class text not null check (asset_class in ('mutual_fund','stock')),
  name text not null,
  code text,
  isin text,
  traded_on date not null,
  side text not null check (side in ('buy','sell')),
  units numeric not null check (units > 0),
  price numeric not null check (price >= 0)
);
create index if not exists trades_user_id_idx on public.trades (user_id);
alter table public.trades enable row level security;
drop policy if exists "own rows" on public.trades;
create policy "own rows" on public.trades for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.trades from anon;
grant select, insert, update, delete on public.trades to authenticated;

create or replace function public.import_holdings(p_account text, p_asset_class text, p_file_name text, p_rows jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare n integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'No holdings found in the file';
  end if;
  perform public.clear_sample_data();
  delete from public.holdings
    where user_id = auth.uid() and account = p_account and asset_class = p_asset_class;
  insert into public.holdings (name, asset_class, account, units, invested, value, code, isin, day_change, booked)
    select r.name, p_asset_class, p_account, r.units, r.invested, r.value, r.code, r.isin, r.day_change, r.booked
    from jsonb_to_recordset(p_rows) as r(name text, units numeric, invested numeric, value numeric, code text, isin text, day_change numeric, booked numeric);
  get diagnostics n = row_count;
  insert into public.imports (source, file_name, row_count) values (p_account || ' holdings', p_file_name, n);
  insert into public.net_worth_points (on_date, value)
    select current_date, sum(value) from public.holdings where user_id = auth.uid()
    on conflict (user_id, on_date) do update set value = excluded.value, is_sample = false;
  return n;
end $$;

-- A report replaces what was saved for the same names between its first and last dates,
-- so yearly files add up and uploading one again does not double it.
create or replace function public.import_trades(p_account text, p_asset_class text, p_file_name text, p_rows jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare n integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'No transactions found in the file';
  end if;
  perform public.clear_sample_data();
  delete from public.trades t
    where t.user_id = auth.uid() and t.account = p_account and t.asset_class = p_asset_class
      and t.name in (select r.name from jsonb_to_recordset(p_rows) as r(name text))
      and t.traded_on between (select min(r.traded_on) from jsonb_to_recordset(p_rows) as r(traded_on date))
                          and (select max(r.traded_on) from jsonb_to_recordset(p_rows) as r(traded_on date));
  insert into public.trades (account, asset_class, name, code, isin, traded_on, side, units, price)
    select p_account, p_asset_class, r.name, r.code, r.isin, r.traded_on, r.side, r.units, r.price
    from jsonb_to_recordset(p_rows) as r(name text, code text, isin text, traded_on date, side text, units numeric, price numeric);
  get diagnostics n = row_count;
  insert into public.imports (source, file_name, row_count) values (p_account || ' transactions', p_file_name, n);
  return n;
end $$;
revoke execute on function public.import_trades(text, text, text, jsonb) from public, anon;
grant execute on function public.import_trades(text, text, text, jsonb) to authenticated;
notify pgrst, 'reload schema';
