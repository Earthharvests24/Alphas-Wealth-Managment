-- Alphas Wealth Management: core schema.
-- Every row belongs to one signed-in user; row level security keeps users apart.
-- is_sample marks the demo portfolio, which is cleared on the first real import.

create table public.holdings (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  asset_class text not null check (asset_class in ('mutual_fund','stock','ppf_epf','gold','cash','other')),
  account text not null,
  units numeric,
  invested numeric not null default 0 check (invested >= 0),
  value numeric not null check (value >= 0),
  short_term_gain numeric,            -- unrealised part held 12 months or less, when known
  one_year_return numeric,            -- percent
  deposited_this_fy numeric,          -- PPF only
  matures_on date,                    -- PPF only
  is_sample boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.sales (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  asset text not null,
  asset_class text not null check (asset_class in ('mutual_fund','stock')),
  account text not null,
  bought_on date,
  sold_on date not null,
  gain numeric not null,
  term text not null check (term in ('short','long')),
  is_sample boolean not null default false
);

create table public.net_worth_points (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  on_date date not null,
  value numeric not null,
  is_sample boolean not null default false,
  primary key (user_id, on_date)
);

create table public.period_reports (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null check (kind in ('month','quarter','year')),
  starts_on date not null,
  label text not null,
  new_money numeric,
  invested numeric,
  end_value numeric,
  return_pct numeric,
  benchmark_pct numeric,
  is_sample boolean not null default false,
  unique (user_id, kind, starts_on)
);

create table public.policies (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  kind text not null check (kind in ('life','health','endowment','other')),
  cover numeric not null,
  annual_premium numeric not null,
  due_note text,
  is_sample boolean not null default false
);

create table public.goals (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  on_track boolean not null,
  note text,
  is_sample boolean not null default false
);

create table public.reminders (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  due_on date not null,
  body text not null,
  is_sample boolean not null default false
);

create table public.portfolio_stats (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  xirr numeric,
  benchmark_xirr numeric,
  is_sample boolean not null default false
);

create table public.imports (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  source text not null,
  imported_on date not null default current_date,
  file_name text,
  row_count integer not null default 0,
  is_sample boolean not null default false
);

do $$
declare t text;
begin
  foreach t in array array['holdings','sales','net_worth_points','period_reports','policies','goals','reminders','portfolio_stats','imports'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "own rows" on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    if t not in ('net_worth_points','portfolio_stats','period_reports') then
      execute format('create index on public.%I (user_id)', t);
    end if;
  end loop;
end $$;

-- All functions run as the caller, so row level security still applies inside them.

create function public.clear_sample_data() returns void
language plpgsql security invoker set search_path = '' as $$
declare t text;
begin
  foreach t in array array['holdings','sales','net_worth_points','period_reports','policies','goals','reminders','portfolio_stats','imports'] loop
    execute format('delete from public.%I where is_sample and user_id = auth.uid()', t);
  end loop;
end $$;

-- Replaces one account's holdings of one asset class with the rows in a statement.
create function public.import_holdings(p_account text, p_asset_class text, p_file_name text, p_rows jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare n integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'No holdings found in the file';
  end if;
  perform public.clear_sample_data();
  delete from public.holdings
    where user_id = auth.uid() and account = p_account and asset_class = p_asset_class;
  insert into public.holdings (name, asset_class, account, units, invested, value)
    select r.name, p_asset_class, p_account, r.units, r.invested, r.value
    from jsonb_to_recordset(p_rows) as r(name text, units numeric, invested numeric, value numeric);
  get diagnostics n = row_count;
  insert into public.imports (source, file_name, row_count) values (p_account || ' holdings', p_file_name, n);
  insert into public.net_worth_points (on_date, value)
    select current_date, sum(value) from public.holdings where user_id = auth.uid()
    on conflict (user_id, on_date) do update set value = excluded.value, is_sample = false;
  return n;
end $$;

-- Replaces an account's sales for every financial year (April to March) the statement covers.
create function public.import_sales(p_account text, p_asset_class text, p_file_name text, p_rows jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare n integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'No sales found in the file';
  end if;
  perform public.clear_sample_data();
  delete from public.sales s
    where s.user_id = auth.uid() and s.account = p_account and s.asset_class = p_asset_class
      and extract(year from s.sold_on - interval '3 months') in (
        select extract(year from r.sold_on - interval '3 months')
        from jsonb_to_recordset(p_rows) as r(sold_on date));
  insert into public.sales (asset, asset_class, account, bought_on, sold_on, gain, term)
    select r.asset, p_asset_class, p_account, r.bought_on, r.sold_on, r.gain, r.term
    from jsonb_to_recordset(p_rows) as r(asset text, bought_on date, sold_on date, gain numeric, term text);
  get diagnostics n = row_count;
  insert into public.imports (source, file_name, row_count) values (p_account || ' capital gains', p_file_name, n);
  return n;
end $$;

-- Fills an empty account with the demo portfolio from the design.
create function public.load_sample_data() returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.holdings where user_id = auth.uid())
     or exists (select 1 from public.sales where user_id = auth.uid()) then
    raise exception 'This account already has data';
  end if;
  perform public.clear_sample_data();

  insert into public.holdings (name, asset_class, account, invested, value, short_term_gain, one_year_return, deposited_this_fy, matures_on, is_sample) values
    ('Parag Parikh Flexi Cap','mutual_fund','Groww',430000,640000,40000,18.2,null,null,true),
    ('Nifty 50 Index Fund','mutual_fund','Groww',400000,510000,60000,11.9,null,null,true),
    ('Reliance Industries','stock','ICICI Direct',500000,750000,30000,9.6,null,null,true),
    ('HDFC Bank','stock','ICICI Direct',330200,320000,-10200,-3.1,null,null,true),
    ('PPF, self','ppf_epf','SBI',670000,820000,null,7.1,120000,'2033-04-01',true),
    ('PPF, spouse','ppf_epf','Post office',340000,410000,null,7.1,null,null,true),
    ('Sovereign Gold Bond','gold','ICICI Direct',380000,550000,0,14.3,null,null,true),
    ('Other mutual funds','mutual_fund','Various',850000,1176000,60000,null,null,null,true),
    ('Other stocks','stock','Various',580000,845000,50200,null,null,null,true),
    ('Cash and fixed deposits','cash','Various',342000,342000,0,null,null,null,true),
    ('Other assets','other','Various',377800,477000,0,null,null,null,true);

  insert into public.sales (asset, asset_class, account, bought_on, sold_on, gain, term, is_sample) values
    ('Reliance Industries','stock','ICICI Direct','2024-03-10','2026-10-12',52000,'long',true),
    ('Parag Parikh Flexi Cap','mutual_fund','Groww','2022-06-10','2026-08-12',38000,'long',true),
    ('Infosys','stock','ICICI Direct','2026-01-12','2026-09-10',78000,'short',true),
    ('Tata Motors','stock','ICICI Direct','2026-04-10','2026-11-12',112000,'short',true);

  insert into public.net_worth_points (on_date, value, is_sample)
    select date '2026-11-15' + (i::int - 1) * 2, round(7000000 - y * 100000 / 30.0, -3), true
    from unnest(array[105,100,108,92,96,82,86,70,74,64,68,58,62,54,50,48]) with ordinality as p(y, i);

  insert into public.period_reports (kind, starts_on, label, new_money, invested, end_value, return_pct, benchmark_pct, is_sample) values
    ('month','2026-08-01','Aug 2026',45000,null,6400000,0.55,0.30,true),
    ('month','2026-09-01','Sep 2026',145000,null,6580000,0.55,0.90,true),
    ('month','2026-10-01','Oct 2026',45000,null,6540000,-1.29,-1.10,true),
    ('month','2026-11-01','Nov 2026',45000,null,6650000,1.00,1.30,true),
    ('month','2026-12-01','Dec 2026 to date',45000,null,6840000,2.18,1.60,true),
    ('quarter','2026-04-01','Apr to Jun',135000,null,null,4.1,3.2,true),
    ('quarter','2026-07-01','Jul to Sep',235000,null,null,2.6,2.2,true),
    ('quarter','2026-10-01','Oct to Dec so far',135000,null,null,1.9,1.8,true),
    ('year','2024-01-01','2024',null,4100000,5200000,null,null,true),
    ('year','2025-01-01','2025',null,4700000,6000000,null,null,true),
    ('year','2026-01-01','2026 to date',null,5200000,6840000,null,null,true);

  insert into public.policies (name, kind, cover, annual_premium, due_note, is_sample) values
    ('Term life','life',15000000,24500,'Renews Mar 12, 2027',true),
    ('Health, family floater','health',2500000,38000,'Renews Aug 2, 2027',true),
    ('Endowment policy','endowment',1000000,60000,'Matures 2031',true);

  insert into public.goals (name, on_track, note, is_sample) values
    ('House',true,null,true), ('Education',true,null,true),
    ('Retirement',false,'Retirement needs ₹6,000 more a month',true);

  insert into public.reminders (due_on, body, is_sample) values
    ('2027-01-05','SIPs debit, ₹45,000 on Groww',true),
    ('2027-01-05','Last day to deposit in PPF for January interest',true),
    ('2027-03-12','Term plan premium, ₹24,500',true),
    ('2027-03-15','Last advance tax instalment',true);

  insert into public.portfolio_stats (xirr, benchmark_xirr, is_sample) values (14.2, 12.1, true)
    on conflict (user_id) do nothing;

  insert into public.imports (source, imported_on, is_sample) values
    ('Groww','2026-12-01',true), ('ICICI Direct','2026-12-01',true),
    ('PPF passbooks','2026-11-28',true), ('Insurance','2026-10-15',true);
end $$;

revoke execute on function public.clear_sample_data(), public.load_sample_data(),
  public.import_holdings(text,text,text,jsonb), public.import_sales(text,text,text,jsonb) from public, anon;
grant execute on function public.clear_sample_data(), public.load_sample_data(),
  public.import_holdings(text,text,text,jsonb), public.import_sales(text,text,text,jsonb) to authenticated;
