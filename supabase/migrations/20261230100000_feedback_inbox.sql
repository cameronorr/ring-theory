-- Applied to the "Ring Theory" Supabase project (ca-central-1) on 2026-12-30.
-- Private inbox for the owner's feedback button. Only the "feedback" edge function and the
-- database owner can reach it: the schema isn't served by the API and no API role has any rights.
create schema feedback;
revoke all on schema feedback from public, anon, authenticated;

-- Every site that may show the button, with each address it's served from. Add a row to add a site.
create table feedback.sites (
  id text primary key,
  name text not null,
  origins text[] not null
);

-- Ring Theory accounts that may turn the button on. Filled in by hand.
create table feedback.owners (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- One key per browser and site. Only its hash is kept. Delete a row to switch that browser off.
create table feedback.devices (
  id uuid primary key default gen_random_uuid(),
  site text not null references feedback.sites (id) on delete cascade,
  key_hash text not null unique,
  browser text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

-- Single-use links that turn the button on somewhere else.
create table feedback.tickets (
  hash text primary key,
  site text not null references feedback.sites (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '15 minutes'
);

create table feedback.notes (
  id bigint generated always as identity primary key,
  client_id uuid not null unique, -- made by the browser, so a note sent twice is stored once
  created_at timestamptz not null default now(),
  written_at timestamptz,
  site text not null references feedback.sites (id),
  device_id uuid references feedback.devices (id) on delete set null,
  body text not null check (length(body) between 1 and 5000),
  page text check (length(page) <= 1000),
  place text check (length(place) <= 200),
  screen text check (length(screen) <= 100),
  version text check (length(version) <= 100),
  browser text check (length(browser) <= 400),
  picture bytea check (length(picture) <= 1000000),
  picture_type text check (picture_type in ('image/jpeg', 'image/png', 'image/webp')),
  picture_token uuid unique,
  shown_at timestamptz -- set once the note has been passed on
);
create index notes_device_recent on feedback.notes (device_id, created_at);

alter table feedback.sites enable row level security;
alter table feedback.owners enable row level security;
alter table feedback.devices enable row level security;
alter table feedback.tickets enable row level security;
alter table feedback.notes enable row level security;
revoke all on all tables in schema feedback from public, anon, authenticated;

-- What's waiting to be passed on, oldest first.
create view feedback.inbox with (security_invoker = true) as
select n.id, s.name as site,
  to_char(coalesce(n.written_at, n.created_at) at time zone 'America/Toronto', 'Mon DD, HH12:MI AM') as written,
  n.body as note, n.page, n.place, n.screen, n.version, n.browser,
  case when n.picture is not null then
    'https://vsvjuwpgdmtcejaelsqc.supabase.co/functions/v1/feedback/picture/' || n.picture_token end as picture
from feedback.notes n join feedback.sites s on s.id = n.site
where n.shown_at is null
order by n.id;
revoke all on feedback.inbox from public, anon, authenticated;

insert into feedback.sites (id, name, origins) values
  ('ring-theory', 'Ring Theory', '{https://ring-theory.orrca14.workers.dev}'),
  ('whole-field', 'Whole Field', '{https://whole-field.vercel.app}'),
  ('scrambled-ink', 'Scrambled Ink', '{https://www.scrambled.ink,https://scrambled.ink}'),
  ('datamosh', 'Datamosh World', '{https://datamosh.world,https://www.datamosh.world}');
