-- =====================================================================
--  Claude Usage Tracker — Supabase schema (free tier friendly)
--
--  Security model
--  * Every table has Row Level Security ON and NO policies, so nobody can
--    read or write tables directly with the public (anon/publishable) key.
--  * Employee laptops call ONE function: ingest(device_token, payload).
--    The token is checked against a SHA-256 hash; a device can only write
--    rows for itself. Tokens can be revoked from the dashboard.
--  * The owner signs in with Supabase Auth (email + password). Every
--    admin_* function checks that the caller is listed in public.admins.
--  * Prompt / chat CONTENT is never uploaded — only titles, models,
--    timestamps and token counts.
--
--  Run this whole file once in Supabase → SQL Editor. It is safe to run
--  again later (idempotent) when you update the app.
-- =====================================================================

-- ---------- tables ----------------------------------------------------

create table if not exists public.admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.devices (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,                 -- employee name
  token_hash     text not null unique,
  created_at     timestamptz not null default now(),
  revoked_at     timestamptz,
  last_seen_at   timestamptz,
  hostname       text,
  os_user        text,
  platform       text,
  agent_version  text,
  account_uuid   text,                          -- Claude account currently signed in
  status         jsonb not null default '{}'::jsonb
);

create table if not exists public.accounts (
  account_uuid  text primary key,
  email         text,
  display_name  text,
  org_uuid      text,
  org_name      text,
  plan_tier     text,
  billing_type  text,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now()
);

create table if not exists public.sessions (
  session_id         text primary key,          -- Claude Code session id
  device_id          uuid not null references public.devices(id) on delete cascade,
  account_uuid       text,
  desktop_session_id text,
  title              text,
  title_source       text,
  project            text,
  cwd                text,
  source             text,                      -- desktop | cli | sdk | ...
  kind               text,                      -- local | cloud
  model              text,
  archived           boolean,
  created_at         timestamptz,
  last_activity_at   timestamptz,
  updated_at         timestamptz not null default now()
);

create table if not exists public.usage_events (
  id            text primary key,               -- Anthropic message id (dedupe key)
  device_id     uuid not null references public.devices(id) on delete cascade,
  account_uuid  text,
  session_id    text,
  model         text not null,
  ts            timestamptz not null,
  input_tokens  bigint not null default 0,
  output_tokens bigint not null default 0,
  cache_write   bigint not null default 0,
  cache_read    bigint not null default 0,
  sidechain     boolean not null default false, -- subagent call
  source        text,
  received_at   timestamptz not null default now()
);
create index if not exists usage_events_ts_idx       on public.usage_events (ts);
create index if not exists usage_events_acct_ts_idx  on public.usage_events (account_uuid, ts);
create index if not exists usage_events_session_idx  on public.usage_events (session_id);
create index if not exists usage_events_device_ts_idx on public.usage_events (device_id, ts);

-- latest plan-limit reading per organisation and source
create table if not exists public.plan_limits (
  org_uuid     text not null,
  source       text not null,                   -- oauth | desktop
  buckets      jsonb not null,                  -- {"five_hour":{"pct":12,"resets_at":"..."}, ...}
  captured_at  timestamptz not null,
  device_id    uuid references public.devices(id) on delete set null,
  account_uuid text,
  primary key (org_uuid, source)
);

create table if not exists public.plan_limit_history (
  id          bigint generated always as identity primary key,
  org_uuid    text not null,
  source      text not null,
  buckets     jsonb not null,
  captured_at timestamptz not null,
  device_id   uuid references public.devices(id) on delete set null
);
create index if not exists plan_limit_history_idx on public.plan_limit_history (org_uuid, captured_at);

-- Claude accounts (organisations) the admin removed for good. A laptop's Claude
-- Desktop can keep old readings of accounts that once signed in on it; without
-- this list those readings would be uploaded again after every delete.
--   hide one:  select public.admin_hide_org('<org_uuid>');   (or from the SQL Editor:
--              insert into public.hidden_orgs (org_uuid) values ('<org_uuid>') on conflict do nothing;)
create table if not exists public.hidden_orgs (
  org_uuid  text primary key,
  hidden_at timestamptz not null default now()
);

-- every time somebody actually hit a limit (HTTP 429 in their transcript)
create table if not exists public.limit_hits (
  id           text primary key,
  device_id    uuid not null references public.devices(id) on delete cascade,
  account_uuid text,
  session_id   text,
  ts           timestamptz not null,
  limit_type   text,
  resets_at    timestamptz,
  status       text
);
create index if not exists limit_hits_ts_idx on public.limit_hits (ts);

-- the moment a person sent a prompt (the TEXT is never uploaded)
create table if not exists public.prompts (
  id           text primary key,                -- transcript line uuid
  device_id    uuid not null references public.devices(id) on delete cascade,
  account_uuid text,
  session_id   text,
  ts           timestamptz not null,
  source       text,
  received_at  timestamptz not null default now()
);
create index if not exists prompts_session_idx   on public.prompts (session_id, ts);
create index if not exists prompts_device_ts_idx on public.prompts (device_id, ts);

-- API-equivalent prices (USD per 1M tokens) used to weight usage.
-- Longest matching LIKE pattern wins. Edit freely in Table Editor.
create table if not exists public.model_prices (
  pattern       text primary key,
  label         text,
  input_per_m   numeric not null,
  output_per_m  numeric not null,
  cache_write_per_m numeric not null,
  cache_read_per_m  numeric not null
);

insert into public.model_prices (pattern, label, input_per_m, output_per_m, cache_write_per_m, cache_read_per_m) values
  ('claude-fable-5-2%',  'Fable 5.2',   8,    40,   16,    0.20),
  ('claude-fable-5-1%',  'Fable 5.1',  10,    50,   20,    1.00),
  ('claude-fable%',      'Fable',      10,    50,   20,    1.00),
  ('claude-mythos%',     'Mythos',      8,    40,   16,    0.20),
  ('claude-opus-5-5%',   'Opus 5.5',    4,    20,    8,    0.20),
  ('claude-opus-5%',     'Opus 5',      5,    25,   10,    0.50),
  ('claude-opus%',       'Opus',        5,    25,   10,    0.50),
  ('claude-sonnet-5-5%', 'Sonnet 5.5',  2,    10,    4,    0.10),
  ('claude-sonnet%',     'Sonnet',      2,    10,    4,    0.20),
  ('claude-haiku-5-5%',  'Haiku 5.5',   0.10, 0.50,  0.20, 0.01),
  ('claude-haiku%',      'Haiku',       1,     5,    2,    0.10),
  ('%',                  'Other',       4,    20,    8,    0.40)
on conflict (pattern) do nothing;

-- ---------- lock everything down -------------------------------------

alter table public.admins             enable row level security;
alter table public.devices            enable row level security;
alter table public.accounts           enable row level security;
alter table public.sessions           enable row level security;
alter table public.usage_events       enable row level security;
alter table public.plan_limits        enable row level security;
alter table public.plan_limit_history enable row level security;
alter table public.limit_hits         enable row level security;
alter table public.model_prices       enable row level security;
alter table public.prompts            enable row level security;
alter table public.hidden_orgs        enable row level security;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- ---------- helpers ---------------------------------------------------

create or replace function public._hash_token(p_token text)
returns text language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
$$;

create or replace function public._new_token()
returns text language sql volatile set search_path = public as $$
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
$$;

create or replace function public._ts(p_ms text)
returns timestamptz language sql immutable set search_path = public as $$
  -- accepts epoch-millis or ISO strings
  select case
    when p_ms is null or p_ms = '' then null
    when p_ms ~ '^\d+(\.\d+)?$' then to_timestamp(p_ms::double precision / 1000.0)
    else p_ms::timestamptz end;
$$;

-- A limit reading with "resets_at" rounded to the minute. Anthropic sends the same
-- reset time with different milliseconds on every call; without this every
-- unchanged reading would be stored again in plan_limit_history.
create or replace function public._norm_buckets(b jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select coalesce(jsonb_object_agg(e.k,
           case when jsonb_typeof(e.v) = 'object' and e.v ? 'resets_at'
                then e.v || jsonb_build_object('resets_at',
                       to_char(date_trunc('minute', public._ts(e.v ->> 'resets_at') + interval '30 seconds') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI'))
                else e.v end), '{}'::jsonb)
  from jsonb_each(coalesce(b, '{}'::jsonb)) e(k, v);
$$;

-- clean-up: drop history rows that only repeat the reading before them
delete from public.plan_limit_history h
using (
  select id, public._norm_buckets(buckets) nb,
         lag(public._norm_buckets(buckets)) over (partition by org_uuid, source order by captured_at, id) prev_nb
  from public.plan_limit_history
) d
where h.id = d.id and d.nb = d.prev_nb;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

create or replace function public._assert_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
end $$;

-- ---------- ingest (called by every laptop every 10 s) -----------------

create or replace function public.ingest(p_token text, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_dev   public.devices%rowtype;
  v_n_ev  int := 0;
  v_n_ses int := 0;
  v_n_pr  int := 0;
  v_acct  jsonb := p_payload -> 'account';
  v_lim   jsonb;
begin
  select * into v_dev from public.devices
   where token_hash = public._hash_token(p_token) and revoked_at is null;
  if not found then
    raise exception 'invalid or revoked device token' using errcode = '28000';
  end if;

  if jsonb_array_length(coalesce(p_payload -> 'events',   '[]'::jsonb)) > 2000
  or jsonb_array_length(coalesce(p_payload -> 'sessions', '[]'::jsonb)) > 1000
  or jsonb_array_length(coalesce(p_payload -> 'prompts',  '[]'::jsonb)) > 5000 then
    raise exception 'batch too large' using errcode = '54000';
  end if;

  -- heartbeat
  update public.devices set
    last_seen_at  = now(),
    hostname      = left(coalesce(p_payload #>> '{device,hostname}', hostname), 120),
    os_user       = left(coalesce(p_payload #>> '{device,os_user}', os_user), 120),
    platform      = left(coalesce(p_payload #>> '{device,platform}', platform), 40),
    agent_version = left(coalesce(p_payload #>> '{device,version}', agent_version), 40),
    account_uuid  = coalesce(v_acct ->> 'uuid', account_uuid),
    status        = coalesce(p_payload -> 'status', status)
  where id = v_dev.id;

  -- account currently signed in on this laptop
  if v_acct ? 'uuid' and coalesce(v_acct ->> 'uuid', '') <> '' then
    insert into public.accounts as a (account_uuid, email, display_name, org_uuid, org_name, plan_tier, billing_type)
    values (v_acct ->> 'uuid', v_acct ->> 'email', v_acct ->> 'name', v_acct ->> 'org',
            v_acct ->> 'org_name', v_acct ->> 'tier', v_acct ->> 'billing')
    on conflict (account_uuid) do update set
      email        = coalesce(excluded.email, a.email),
      display_name = coalesce(excluded.display_name, a.display_name),
      org_uuid     = coalesce(excluded.org_uuid, a.org_uuid),
      org_name     = coalesce(excluded.org_name, a.org_name),
      plan_tier    = coalesce(excluded.plan_tier, a.plan_tier),
      billing_type = coalesce(excluded.billing_type, a.billing_type),
      last_seen_at = now();
  end if;

  -- sessions (titles, type, project)
  insert into public.sessions as s (session_id, device_id, account_uuid, desktop_session_id, title, title_source,
                                    project, cwd, source, kind, model, archived, created_at, last_activity_at)
  select distinct on (left(x.id, 200))
         left(x.id, 200), v_dev.id, x.a, x.dsid, null::text, null::text,   -- chat titles are not stored
         left(x.project, 200), left(x.cwd, 500), x.src, x.kind, x.m, x.arch, public._ts(x.c), public._ts(x.l)
  from jsonb_to_recordset(coalesce(p_payload -> 'sessions', '[]'::jsonb))
       as x(id text, a text, dsid text, title text, tsrc text, project text, cwd text,
            src text, kind text, m text, arch boolean, c text, l text)
  where x.id is not null
  order by left(x.id, 200), public._ts(x.l) desc nulls last
  on conflict (session_id) do update set
    account_uuid       = coalesce(excluded.account_uuid, s.account_uuid),
    desktop_session_id = coalesce(excluded.desktop_session_id, s.desktop_session_id),
    title              = coalesce(excluded.title, s.title),
    title_source       = coalesce(excluded.title_source, s.title_source),
    project            = coalesce(excluded.project, s.project),
    cwd                = coalesce(excluded.cwd, s.cwd),
    source             = coalesce(excluded.source, s.source),
    kind               = coalesce(excluded.kind, s.kind),
    model              = coalesce(excluded.model, s.model),
    archived           = coalesce(excluded.archived, s.archived),
    created_at         = least(s.created_at, excluded.created_at),
    last_activity_at   = greatest(s.last_activity_at, excluded.last_activity_at),
    updated_at         = now()
  where s.device_id = v_dev.id;            -- a device can only update its own sessions
  get diagnostics v_n_ses = row_count;

  -- token usage, one row per API response (deduped by message id)
  insert into public.usage_events as e (id, device_id, account_uuid, session_id, model, ts,
                                        input_tokens, output_tokens, cache_write, cache_read, sidechain, source)
  select distinct on (left(x.id, 200))   -- same message can arrive twice in one batch (partial, then final)
         left(x.id, 200), v_dev.id, x.a, x.s, left(coalesce(x.m, 'unknown'), 100), public._ts(x.t),
         greatest(coalesce(x.i, 0), 0), greatest(coalesce(x.o, 0), 0),
         greatest(coalesce(x.cw, 0), 0), greatest(coalesce(x.cr, 0), 0),
         coalesce(x.sc, false), x.src
  from jsonb_to_recordset(coalesce(p_payload -> 'events', '[]'::jsonb))
       as x(id text, a text, s text, m text, t text, i bigint, o bigint, cw bigint, cr bigint, sc boolean, src text)
  where x.id is not null and x.t is not null
  order by left(x.id, 200), coalesce(x.i, 0) + coalesce(x.o, 0) + coalesce(x.cw, 0) + coalesce(x.cr, 0) desc
  on conflict (id) do update set
    input_tokens  = greatest(e.input_tokens,  excluded.input_tokens),
    output_tokens = greatest(e.output_tokens, excluded.output_tokens),
    cache_write   = greatest(e.cache_write,   excluded.cache_write),
    cache_read    = greatest(e.cache_read,    excluded.cache_read)
  where e.device_id = v_dev.id;
  get diagnostics v_n_ev = row_count;

  -- prompt times
  insert into public.prompts (id, device_id, account_uuid, session_id, ts, source)
  select distinct on (left(x.id, 200)) left(x.id, 200), v_dev.id, x.a, left(x.s, 200), public._ts(x.t), left(x.src, 30)
  from jsonb_to_recordset(coalesce(p_payload -> 'prompts', '[]'::jsonb))
       as x(id text, a text, s text, t text, src text)
  where x.id is not null and x.t is not null
  on conflict (id) do nothing;
  get diagnostics v_n_pr = row_count;

  -- limit hits (429s)
  insert into public.limit_hits (id, device_id, account_uuid, session_id, ts, limit_type, resets_at, status)
  select distinct on (left(x.id, 200)) left(x.id, 200), v_dev.id, x.a, x.s, public._ts(x.t), x.type, public._ts(x.reset), x.status
  from jsonb_to_recordset(coalesce(p_payload -> 'limit_hits', '[]'::jsonb))
       as x(id text, a text, s text, t text, type text, reset text, status text)
  where x.id is not null and x.t is not null
  on conflict (id) do nothing;

  -- plan limit readings
  for v_lim in select * from jsonb_array_elements(coalesce(p_payload -> 'limits', '[]'::jsonb)) loop
    continue when coalesce(v_lim ->> 'org', '') = '' or jsonb_typeof(v_lim -> 'buckets') <> 'object';
    continue when exists (select 1 from public.hidden_orgs ho where ho.org_uuid = v_lim ->> 'org');
    if not exists (
      select 1 from public.plan_limits pl
       where pl.org_uuid = v_lim ->> 'org' and pl.source = v_lim ->> 'source'
         and public._norm_buckets(pl.buckets) = public._norm_buckets(v_lim -> 'buckets')) then
      insert into public.plan_limit_history (org_uuid, source, buckets, captured_at, device_id)
      values (v_lim ->> 'org', v_lim ->> 'source', v_lim -> 'buckets',
              coalesce(public._ts(v_lim ->> 't'), now()), v_dev.id);
    end if;
    insert into public.plan_limits as pl (org_uuid, source, buckets, captured_at, device_id, account_uuid)
    values (v_lim ->> 'org', v_lim ->> 'source', v_lim -> 'buckets',
            coalesce(public._ts(v_lim ->> 't'), now()), v_dev.id, v_lim ->> 'account')
    on conflict (org_uuid, source) do update set
      buckets = excluded.buckets, captured_at = excluded.captured_at,
      device_id = excluded.device_id, account_uuid = coalesce(excluded.account_uuid, pl.account_uuid)
    where excluded.captured_at >= pl.captured_at;
  end loop;

  return jsonb_build_object('ok', true, 'device', v_dev.name, 'events', v_n_ev, 'sessions', v_n_ses,
                            'prompts', v_n_pr, 'server_time', now());
end $$;

-- ---------- admin functions -------------------------------------------

create or replace function public.admin_whoami()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._assert_admin();
  return jsonb_build_object('ok', true, 'user_id', auth.uid());
end $$;

create or replace function public.admin_create_device(p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_token text := public._new_token(); v_id uuid;
begin
  perform public._assert_admin();
  if coalesce(trim(p_name), '') = '' then raise exception 'name required'; end if;
  insert into public.devices (name, token_hash) values (left(trim(p_name), 80), public._hash_token(v_token))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'name', trim(p_name), 'token', v_token);
end $$;

create or replace function public.admin_rotate_device(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_token text := public._new_token(); v_name text;
begin
  perform public._assert_admin();
  update public.devices set token_hash = public._hash_token(v_token), revoked_at = null
   where id = p_id returning name into v_name;
  if v_name is null then raise exception 'device not found'; end if;
  return jsonb_build_object('id', p_id, 'name', v_name, 'token', v_token);
end $$;

create or replace function public.admin_update_device(p_id uuid, p_name text default null, p_revoked boolean default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public._assert_admin();
  update public.devices set
    name       = coalesce(nullif(left(trim(p_name), 80), ''), name),
    revoked_at = case when p_revoked is null then revoked_at
                      when p_revoked then coalesce(revoked_at, now()) else null end
  where id = p_id;
  return jsonb_build_object('ok', found);
end $$;

create or replace function public.admin_delete_device(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public._assert_admin();
  delete from public.devices where id = p_id;   -- cascades to its usage
  return jsonb_build_object('ok', found);
end $$;

-- Current weekly window of every Claude account (organisation) with a limit
-- reading, and how much each laptop used inside that window. The dashboard
-- turns this into "Umair used X of the Y% that is used".
create or replace function public._plan_breakdown(p_account text default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  with
  orgs as (
    select distinct pl.org_uuid from public.plan_limits pl
    where p_account is null
       or pl.org_uuid in (select org_uuid from public.accounts where account_uuid = p_account)
       or pl.account_uuid = p_account
  ),
  reading as (   -- freshest weekly % per organisation (live or desktop)
    select distinct on (pl.org_uuid) pl.org_uuid, pl.source, pl.captured_at,
           (pl.buckets #>> '{seven_day,pct}')::numeric pct
    from public.plan_limits pl join orgs using (org_uuid)
    where jsonb_typeof(pl.buckets #> '{seven_day,pct}') = 'number'
    order by pl.org_uuid, pl.captured_at desc
  ),
  members as (   -- Claude accounts that belong to each organisation
    select a.org_uuid, a.account_uuid from public.accounts a join orgs using (org_uuid)
    union
    select pl.org_uuid, pl.account_uuid from public.plan_limits pl join orgs using (org_uuid)
    where pl.account_uuid is not null and pl.source = 'oauth'
  ),
  anchor as (    -- latest known weekly reset time
    select o.org_uuid, max(x.r) r
    from orgs o
    left join lateral (
      select public._ts(h.buckets #>> '{seven_day,resets_at}') r from public.plan_limit_history h
       where h.org_uuid = o.org_uuid and coalesce(h.buckets #>> '{seven_day,resets_at}', '') <> ''
      union all
      select public._ts(pl.buckets #>> '{seven_day,resets_at}') from public.plan_limits pl
       where pl.org_uuid = o.org_uuid and coalesce(pl.buckets #>> '{seven_day,resets_at}', '') <> ''
      union all
      select lh.resets_at from public.limit_hits lh join members m on m.account_uuid = lh.account_uuid
       where m.org_uuid = o.org_uuid and lh.limit_type = 'seven_day' and lh.resets_at is not null
    ) x on true
    group by o.org_uuid
  ),
  win as (
    select a.org_uuid, a.r is not null known,
           case when a.r is null then null
                when a.r > now() then a.r
                else a.r + make_interval(days => 7 * (floor(extract(epoch from now() - a.r) / 604800)::int + 1)) end resets_at
    from anchor a
  ),
  win1 as (
    select w.*, coalesce(w.resets_at - interval '7 days', now() - interval '7 days') base_start from win w
  ),
  drops as (     -- weekly % fell sharply inside this week: a reset in the middle of the
                 -- week (e.g. a free reset) that kept the old "resets_at" time
    select w.org_uuid, max(h.captured_at - (h.captured_at - h.prev_at) / 2) drop_at
    from win1 w
    join lateral (
      select captured_at,
             (buckets #>> '{seven_day,pct}')::numeric pct,
             lag(captured_at) over (partition by source order by captured_at) prev_at,
             lag((buckets #>> '{seven_day,pct}')::numeric) over (partition by source order by captured_at) prev_pct
      from public.plan_limit_history
      where org_uuid = w.org_uuid and captured_at >= w.base_start
        and jsonb_typeof(buckets #> '{seven_day,pct}') = 'number'
    ) h on h.prev_pct - h.pct >= 10
    group by w.org_uuid
  ),
  win2 as (
    select w.*, greatest(w.base_start, d.drop_at) week_start
    from win1 w left join drops d using (org_uuid)
  ),
  ev as (
    select w.org_uuid, e.device_id, e.model, e.ts, e.input_tokens i, e.output_tokens o, e.cache_write cw, e.cache_read cr
    from win2 w
    join (select distinct org_uuid, account_uuid from members) m on m.org_uuid = w.org_uuid
    join public.usage_events e on e.account_uuid = m.account_uuid and e.ts >= w.week_start
  ),
  pm as (
    select x.model, coalesce(p.input_per_m, 0) pi, coalesce(p.output_per_m, 0) po,
           coalesce(p.cache_write_per_m, 0) pcw, coalesce(p.cache_read_per_m, 0) pcr
    from (select distinct model from ev) x
    left join lateral (select * from public.model_prices mp where x.model like mp.pattern
                        order by length(mp.pattern) desc limit 1) p on true
  ),
  pev as (
    select ev.org_uuid, ev.device_id, ev.model, ev.ts, (ev.i + ev.o + ev.cw + ev.cr) tok,
           (ev.i * pm.pi + ev.o * pm.po + ev.cw * pm.pcw + ev.cr * pm.pcr) / 1e6 cost
    from ev join pm using (model)
  ),
  per_dev as (
    select org_uuid, device_id, count(*) requests, sum(tok) tokens, sum(cost) cost,
           sum(cost) filter (where model like 'claude-fable%' or model like 'claude-mythos%') fable_cost,
           max(ts) last_ts
    from pev group by 1, 2
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'org_uuid', w.org_uuid,
      'accounts', (select jsonb_agg(distinct m.account_uuid) from members m where m.org_uuid = w.org_uuid),
      'pct', r.pct, 'source', r.source, 'captured_at', r.captured_at,
      'resets_at', w.resets_at, 'reset_known', w.known, 'week_start', w.week_start,
      'weight_before_reading', (select round(coalesce(sum(cost), 0)::numeric, 4) from pev
                                 where pev.org_uuid = w.org_uuid and pev.ts < r.captured_at),
      'weight_total', (select round(coalesce(sum(cost), 0)::numeric, 4) from pev where pev.org_uuid = w.org_uuid),
      'by_device', coalesce((select jsonb_agg(jsonb_build_object(
                     'device_id', d.device_id, 'requests', d.requests, 'tokens', d.tokens,
                     'cost', round(d.cost::numeric, 4), 'fable_cost', round(coalesce(d.fable_cost, 0)::numeric, 4),
                     'last_ts', d.last_ts) order by d.cost desc)
                   from per_dev d where d.org_uuid = w.org_uuid), '[]'::jsonb)
    )), '[]'::jsonb)
  into v
  from win2 w left join reading r using (org_uuid);
  return v;
end $$;

-- Every API call and every prompt time of one session (for the timeline view).
create or replace function public.admin_session_detail(p_session_id text, p_tz text default 'UTC')
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  perform public._assert_admin();
  with
  ev as (select * from public.usage_events where session_id = p_session_id order by ts limit 20000),
  pm as (
    select x.model, coalesce(p.input_per_m, 0) pi, coalesce(p.output_per_m, 0) po,
           coalesce(p.cache_write_per_m, 0) pcw, coalesce(p.cache_read_per_m, 0) pcr
    from (select distinct model from ev) x
    left join lateral (select * from public.model_prices mp where x.model like mp.pattern
                        order by length(mp.pattern) desc limit 1) p on true
  )
  select jsonb_build_object(
    'session', (select to_jsonb(s) - 'title' - 'title_source' from public.sessions s where s.session_id = p_session_id),
    'calls', coalesce((select jsonb_agg(jsonb_build_object(
        't', ev.ts, 'm', ev.model, 'i', ev.input_tokens, 'o', ev.output_tokens, 'cw', ev.cache_write, 'cr', ev.cache_read,
        'sc', ev.sidechain, 'd', ev.device_id,
        'cost', round(((ev.input_tokens * pm.pi + ev.output_tokens * pm.po + ev.cache_write * pm.pcw + ev.cache_read * pm.pcr) / 1e6)::numeric, 5))
        order by ev.ts) from ev join pm using (model)), '[]'::jsonb),
    'prompts', coalesce((select jsonb_agg(jsonb_build_object('t', p.ts, 'd', p.device_id) order by p.ts)
        from (select * from public.prompts where session_id = p_session_id order by ts limit 5000) p), '[]'::jsonb)
  ) into v;
  return v;
end $$;

create or replace function public.admin_delete_account(p_account text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_org text; n_ev int; n_lim int;
begin
  perform public._assert_admin();
  select org_uuid into v_org from public.accounts where account_uuid = p_account;
  delete from public.usage_events where account_uuid = p_account;
  get diagnostics n_ev = row_count;
  delete from public.sessions   where account_uuid = p_account;
  delete from public.prompts    where account_uuid = p_account;
  delete from public.limit_hits where account_uuid = p_account;
  delete from public.accounts   where account_uuid = p_account;
  -- plan readings belong to the organisation: drop them unless another account still uses it
  delete from public.plan_limits pl
   where (pl.account_uuid = p_account or pl.org_uuid = v_org)
     and not exists (select 1 from public.accounts a where a.org_uuid = pl.org_uuid);
  get diagnostics n_lim = row_count;
  delete from public.plan_limit_history h
   where h.org_uuid = v_org and not exists (select 1 from public.accounts a where a.org_uuid = h.org_uuid);
  update public.devices set account_uuid = null where account_uuid = p_account;
  return jsonb_build_object('ok', true, 'events_deleted', n_ev, 'limit_rows_deleted', n_lim);
end $$;

-- Remove a limit reading for good: delete it and ignore future uploads of that organisation.
create or replace function public.admin_hide_org(p_org text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform public._assert_admin();
  insert into public.hidden_orgs (org_uuid) values (p_org) on conflict do nothing;
  delete from public.plan_limits where org_uuid = p_org;
  get diagnostics n = row_count;
  delete from public.plan_limit_history where org_uuid = p_org;
  return jsonb_build_object('ok', true, 'limit_rows_deleted', n);
end $$;

create or replace function public.admin_unhide_org(p_org text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public._assert_admin();
  delete from public.hidden_orgs where org_uuid = p_org;
  return jsonb_build_object('ok', true);
end $$;

-- Everything the dashboard needs in one round-trip.
create or replace function public.admin_overview(
  p_from    timestamptz,
  p_to      timestamptz,
  p_account text default null,
  p_tz      text default 'UTC')
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb;
  v_tz text := coalesce(nullif(p_tz, ''), 'UTC');
begin
  perform public._assert_admin();
  if not exists (select 1 from pg_timezone_names where name = v_tz) then v_tz := 'UTC'; end if;

  with
  ev as (
    select e.device_id, e.session_id, e.model, e.account_uuid,
           (e.ts at time zone v_tz)::date as d,
           extract(hour from e.ts at time zone v_tz)::int as h,
           e.input_tokens i, e.output_tokens o, e.cache_write cw, e.cache_read cr, e.ts
    from public.usage_events e
    where e.ts >= p_from and e.ts < p_to
      and (p_account is null or e.account_uuid = p_account)
  ),
  agg as (   -- small: device × account × model × day
    select device_id, account_uuid, model, d, count(*) n, sum(i) i, sum(o) o, sum(cw) cw, sum(cr) cr, max(ts) last_ts
    from ev group by 1, 2, 3, 4
  ),
  priced_models as (
    select m.model, p.label,
           coalesce(p.input_per_m, 0) pi, coalesce(p.output_per_m, 0) po,
           coalesce(p.cache_write_per_m, 0) pcw, coalesce(p.cache_read_per_m, 0) pcr
    from (select distinct model from agg) m
    left join lateral (
      select * from public.model_prices mp where m.model like mp.pattern
      order by length(mp.pattern) desc limit 1) p on true
  ),
  pa as (
    select a.*, (a.i + a.o + a.cw + a.cr) tok,
           (a.i * pm.pi + a.o * pm.po + a.cw * pm.pcw + a.cr * pm.pcr) / 1e6 cost
    from agg a join priced_models pm using (model)
  ),
  hagg as (  -- device × hour of day (local time)
    select device_id, h, count(*) n, sum(i + o + cw + cr) tok,
           sum(i * pm.pi + o * pm.po + cw * pm.pcw + cr * pm.pcr) / 1e6 cost
    from ev join priced_models pm using (model) group by 1, 2
  ),
  sagg as (  -- per session × model
    select session_id, device_id, model, count(*) n, sum(i + o + cw + cr) tok, sum(o) o,
           sum(i * pm.pi + o * pm.po + cw * pm.pcw + cr * pm.pcr) / 1e6 cost,
           min(ts) first_ts, max(ts) last_ts
    from ev join priced_models pm using (model)
    group by 1, 2, 3
  ),
  ses as (
    select s.session_id, s.device_id,
           sum(s.n) n, sum(s.tok) tok, sum(s.o) o, sum(s.cost) cost,
           min(s.first_ts) first_ts, max(s.last_ts) last_ts,
           jsonb_object_agg(s.model, round(s.cost::numeric, 4)) models
    from sagg s group by 1, 2
  ),
  shours as (  -- local hours in which each session was active
    select session_id, array_agg(distinct h order by h) hours from ev group by 1
  ),
  sprompts as (
    select p.session_id, count(*) prompts, min(p.ts) first_prompt
    from public.prompts p
    where p.ts >= p_from and p.ts < p_to and (p_account is null or p.account_uuid = p_account)
    group by 1
  ),
  ses_all as (
    select coalesce(x.session_id, ss.session_id) session_id,
           coalesce(x.device_id, ss.device_id) device_id,
           coalesce(x.n, 0) n, coalesce(x.tok, 0) tok, coalesce(x.o, 0) o, coalesce(x.cost, 0) cost,
           coalesce(x.first_ts, ss.created_at) first_ts,
           greatest(x.last_ts, ss.last_activity_at) last_ts,
           coalesce(x.models, case when ss.model is not null then jsonb_build_object(ss.model, 0) end) models,
           ss.title, ss.project, ss.source, ss.kind, ss.model meta_model, ss.account_uuid
    from ses x
    full join (
      select * from public.sessions
       where last_activity_at >= p_from and created_at < p_to
         and (p_account is null or account_uuid = p_account)
    ) ss on ss.session_id = x.session_id
  ),
  ses_final as (
    select a.session_id, a.device_id, a.n, a.tok, a.o, a.cost,
           least(a.first_ts, sp.first_prompt) first_ts, a.last_ts, a.models,
           sh.hours, coalesce(sp.prompts, 0) prompts,
           null::text title, coalesce(a.project, s.project) project,
           coalesce(a.source, s.source) source, coalesce(a.kind, s.kind) kind,
           coalesce(a.meta_model, s.model) meta_model
    from ses_all a left join public.sessions s on s.session_id = a.session_id
    left join shours sh on sh.session_id = a.session_id
    left join sprompts sp on sp.session_id = a.session_id
  )
  select jsonb_build_object(
    'generated_at', now(),
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'tz', v_tz, 'account', p_account),

    'totals', (select jsonb_build_object(
        'requests', coalesce(sum(n), 0), 'tokens', coalesce(sum(tok), 0),
        'input', coalesce(sum(i), 0), 'output', coalesce(sum(o), 0),
        'cache_write', coalesce(sum(cw), 0), 'cache_read', coalesce(sum(cr), 0),
        'cost', round(coalesce(sum(cost), 0)::numeric, 4)) from pa),

    'by_device', coalesce((select jsonb_agg(r order by r.cost desc) from (
        select device_id, sum(n) requests, sum(tok) tokens, sum(i) input, sum(o) output,
               sum(cw) cache_write, sum(cr) cache_read, round(sum(cost)::numeric, 4) cost, max(last_ts) last_ts
        from pa group by device_id) r), '[]'::jsonb),

    'by_model', coalesce((select jsonb_agg(r order by r.cost desc) from (
        select pa.model, max(pm.label) label, sum(n) requests, sum(tok) tokens, sum(o) output,
               round(sum(cost)::numeric, 4) cost
        from pa join priced_models pm using (model) group by pa.model) r), '[]'::jsonb),

    'by_device_model', coalesce((select jsonb_agg(r) from (
        select device_id, account_uuid, model, sum(n) requests, sum(tok) tokens, sum(o) output,
               round(sum(cost)::numeric, 4) cost
        from pa group by 1, 2, 3) r), '[]'::jsonb),

    'by_device_account', coalesce((select jsonb_agg(r order by r.cost desc) from (
        select device_id, account_uuid, sum(n) requests, sum(tok) tokens, sum(i) input, sum(o) output,
               sum(cw) cache_write, sum(cr) cache_read, round(sum(cost)::numeric, 4) cost, max(last_ts) last_ts
        from pa group by 1, 2) r), '[]'::jsonb),

    'by_hour', coalesce((select jsonb_agg(r) from (
        select device_id, h, n requests, tok tokens, round(cost::numeric, 4) cost from hagg) r), '[]'::jsonb),

    'prompt_counts', coalesce((select jsonb_object_agg(device_id, c) from (
        select device_id, count(*) c from public.prompts
        where ts >= p_from and ts < p_to and (p_account is null or account_uuid = p_account)
        group by 1) r), '{}'::jsonb),

    'plan', public._plan_breakdown(p_account),

    'daily', coalesce((select jsonb_agg(r order by r.d) from (
        select d, device_id, sum(tok) tokens, sum(o) output, round(sum(cost)::numeric, 4) cost
        from pa group by 1, 2) r), '[]'::jsonb),

    'sessions', coalesce((select jsonb_agg(r order by r.last_ts desc nulls last) from (
        select * from ses_final order by last_ts desc nulls last limit 300) r), '[]'::jsonb),

    'session_counts', coalesce((select jsonb_object_agg(device_id, c) from (
        select device_id, count(*) c from ses_final group by 1) r), '{}'::jsonb),

    'devices', coalesce((select jsonb_agg(r order by r.name) from (
        select d.id, d.name, d.created_at, d.revoked_at, d.last_seen_at, d.hostname, d.os_user,
               d.platform, d.agent_version, d.account_uuid, d.status,
               (d.last_seen_at > now() - interval '40 seconds') online
        from public.devices d) r), '[]'::jsonb),

    'accounts', coalesce((select jsonb_agg(r order by r.last_seen_at desc) from (
        select * from public.accounts) r), '[]'::jsonb),

    'limits', coalesce((select jsonb_agg(r order by r.captured_at desc) from (
        select pl.*, a.email from public.plan_limits pl
        left join public.accounts a on a.org_uuid = pl.org_uuid and a.account_uuid = pl.account_uuid
        where p_account is null
           or pl.org_uuid in (select org_uuid from public.accounts where account_uuid = p_account)
           or pl.account_uuid = p_account) r), '[]'::jsonb),

    'limit_history', coalesce((select jsonb_agg(r order by r.captured_at) from (
        select org_uuid, source, buckets, captured_at from public.plan_limit_history
        where captured_at >= greatest(p_from, now() - interval '8 days') and captured_at < p_to
        order by captured_at limit 2000) r), '[]'::jsonb),

    'limit_hits', coalesce((select jsonb_agg(r order by r.ts desc) from (
        select h.* from public.limit_hits h
        where h.ts >= p_from and h.ts < p_to
          and (p_account is null or h.account_uuid = p_account)
        order by h.ts desc limit 200) r), '[]'::jsonb),

    'prices', coalesce((select jsonb_agg(mp) from public.model_prices mp), '[]'::jsonb)
  ) into v;

  return v;
end $$;

-- Free-tier housekeeping: keep the database small. Run manually or via pg_cron:
--   select cron.schedule('cut-prune', '17 3 * * *', $$select public.prune_old_data(180)$$);
create or replace function public.prune_old_data(p_keep_days int default 180)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a int; b int;
begin
  delete from public.usage_events where ts < now() - make_interval(days => p_keep_days);
  get diagnostics a = row_count;
  delete from public.prompts where ts < now() - make_interval(days => p_keep_days);
  delete from public.plan_limit_history where captured_at < now() - interval '60 days';
  get diagnostics b = row_count;
  return jsonb_build_object('events_deleted', a, 'limit_rows_deleted', b);
end $$;

-- ---------- function permissions ---------------------------------------

revoke all on function public._hash_token(text)        from public, anon, authenticated;
revoke all on function public._new_token()             from public, anon, authenticated;
revoke all on function public._ts(text)                from public, anon, authenticated;
revoke all on function public._norm_buckets(jsonb)     from public, anon, authenticated;
revoke all on function public._assert_admin()          from public, anon, authenticated;
revoke all on function public.is_admin()               from public, anon, authenticated;
revoke all on function public.ingest(text, jsonb)      from public, anon, authenticated;
revoke all on function public.admin_whoami()           from public, anon, authenticated;
revoke all on function public.admin_create_device(text) from public, anon, authenticated;
revoke all on function public.admin_rotate_device(uuid) from public, anon, authenticated;
revoke all on function public.admin_update_device(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.admin_delete_device(uuid) from public, anon, authenticated;
revoke all on function public.admin_delete_account(text) from public, anon, authenticated;
revoke all on function public.admin_overview(timestamptz, timestamptz, text, text) from public, anon, authenticated;
revoke all on function public.prune_old_data(int)      from public, anon, authenticated;
revoke all on function public._plan_breakdown(text)    from public, anon, authenticated;
revoke all on function public.admin_session_detail(text, text) from public, anon, authenticated;

grant execute on function public.ingest(text, jsonb)   to anon, authenticated;
grant execute on function public.admin_whoami()        to authenticated;
grant execute on function public.admin_create_device(text) to authenticated;
grant execute on function public.admin_rotate_device(uuid) to authenticated;
grant execute on function public.admin_update_device(uuid, text, boolean) to authenticated;
grant execute on function public.admin_delete_device(uuid) to authenticated;
grant execute on function public.admin_delete_account(text) to authenticated;
revoke all on function public.admin_hide_org(text)     from public, anon, authenticated;
revoke all on function public.admin_unhide_org(text)   from public, anon, authenticated;
grant execute on function public.admin_hide_org(text)   to authenticated;
grant execute on function public.admin_unhide_org(text) to authenticated;
grant execute on function public.admin_overview(timestamptz, timestamptz, text, text) to authenticated;
grant execute on function public.admin_session_detail(text, text) to authenticated;

-- ---------- self-join: an employee asks, the admin approves ---------------
-- The laptop makes a random secret and sends it with the request. Only its
-- SHA-256 hash is stored. When the admin approves, a device is created whose
-- token hash IS that hash, so the laptop simply uses its secret as the device
-- token: no token ever travels or is stored in plain text.
create table if not exists public.device_requests (
  id           uuid primary key default gen_random_uuid(),
  secret_hash  text not null unique,
  name         text not null,
  hostname     text,
  os_user      text,
  platform     text,
  note         text,
  status       text not null default 'pending',     -- pending | approved | rejected
  device_id    uuid references public.devices(id) on delete set null,
  created_at   timestamptz not null default now(),
  decided_at   timestamptz
);
create index if not exists device_requests_status_idx on public.device_requests (status, created_at);
alter table public.device_requests enable row level security;
revoke all on public.device_requests from anon, authenticated;

create table if not exists public.app_settings (
  key   text primary key,
  value jsonb not null
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
insert into public.app_settings (key, value) values ('join_open', 'true'::jsonb) on conflict (key) do nothing;

create or replace function public.device_request(p_secret text, p_name text, p_info jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_hash text := public._hash_token(p_secret); v_row public.device_requests%rowtype;
begin
  if length(coalesce(p_secret, '')) < 40 then raise exception 'bad request secret'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Please enter your name'; end if;
  if coalesce((select value::text from public.app_settings where key = 'join_open'), 'true') <> 'true' then
    raise exception 'The admin has closed new join requests. Ask the admin for a setup code.';
  end if;
  -- old unanswered requests expire; keep the queue small
  delete from public.device_requests where status = 'pending' and created_at < now() - interval '14 days';
  if (select count(*) from public.device_requests where status = 'pending') >= 100 then
    raise exception 'Too many requests are waiting. Ask the admin to review them first.';
  end if;
  -- the same laptop asking again replaces its earlier pending request
  delete from public.device_requests
   where status = 'pending' and hostname is not distinct from left(p_info ->> 'hostname', 120)
     and os_user is not distinct from left(p_info ->> 'os_user', 120) and secret_hash <> v_hash;
  insert into public.device_requests (secret_hash, name, hostname, os_user, platform, note)
  values (v_hash, left(trim(p_name), 80), left(p_info ->> 'hostname', 120), left(p_info ->> 'os_user', 120),
          left(p_info ->> 'platform', 60), left(p_info ->> 'note', 200))
  on conflict (secret_hash) do update set name = excluded.name
  returning * into v_row;
  return jsonb_build_object('status', v_row.status, 'id', v_row.id);
end $$;

create or replace function public.device_request_status(p_secret text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_row public.device_requests%rowtype; v_dev public.devices%rowtype;
begin
  select * into v_row from public.device_requests where secret_hash = public._hash_token(p_secret);
  if not found then return jsonb_build_object('status', 'unknown'); end if;
  if v_row.status = 'approved' then
    select * into v_dev from public.devices where id = v_row.device_id;
    if not found then return jsonb_build_object('status', 'removed'); end if;
    return jsonb_build_object('status', case when v_dev.revoked_at is null then 'approved' else 'rejected' end, 'name', v_dev.name);
  end if;
  return jsonb_build_object('status', v_row.status, 'name', v_row.name);
end $$;

create or replace function public.admin_requests()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._assert_admin();
  return jsonb_build_object(
    'join_open', coalesce((select value from public.app_settings where key = 'join_open'), 'true'::jsonb),
    'requests', coalesce((select jsonb_agg(r order by r.created_at desc) from (
      select id, name, hostname, os_user, platform, note, status, created_at, decided_at, device_id
      from public.device_requests where status = 'pending' or decided_at > now() - interval '2 days'
      order by created_at desc limit 200) r), '[]'::jsonb));
end $$;

create or replace function public.admin_decide_request(p_id uuid, p_approve boolean, p_name text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_row public.device_requests%rowtype; v_dev uuid;
begin
  perform public._assert_admin();
  select * into v_row from public.device_requests where id = p_id for update;
  if not found then raise exception 'request not found'; end if;
  if v_row.status <> 'pending' then raise exception 'this request was already %', v_row.status; end if;
  if p_approve then
    insert into public.devices (name, token_hash, hostname, os_user, platform)
    values (left(coalesce(nullif(trim(p_name), ''), v_row.name), 80), v_row.secret_hash, v_row.hostname, v_row.os_user, v_row.platform)
    returning id into v_dev;
    update public.device_requests set status = 'approved', device_id = v_dev, decided_at = now() where id = p_id;
  else
    update public.device_requests set status = 'rejected', decided_at = now() where id = p_id;
  end if;
  return jsonb_build_object('ok', true, 'device_id', v_dev);
end $$;

create or replace function public.admin_set_join_open(p_open boolean)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public._assert_admin();
  insert into public.app_settings (key, value) values ('join_open', to_jsonb(p_open))
  on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('ok', true, 'join_open', p_open);
end $$;

revoke all on function public.device_request(text, text, jsonb) from public, anon, authenticated;
revoke all on function public.device_request_status(text) from public, anon, authenticated;
revoke all on function public.admin_requests() from public, anon, authenticated;
revoke all on function public.admin_decide_request(uuid, boolean, text) from public, anon, authenticated;
revoke all on function public.admin_set_join_open(boolean) from public, anon, authenticated;
grant execute on function public.device_request(text, text, jsonb) to anon, authenticated;
grant execute on function public.device_request_status(text) to anon, authenticated;
grant execute on function public.admin_requests() to authenticated;
grant execute on function public.admin_decide_request(uuid, boolean, text) to authenticated;
grant execute on function public.admin_set_join_open(boolean) to authenticated;

-- ---------- make yourself admin (run once, with YOUR email) ------------
-- 1) Supabase → Authentication → Users → "Add user" (email + strong password, Auto-confirm)
-- 2) then run:
--    insert into public.admins (user_id) select id from auth.users where email = 'owner@yourcompany.com';
