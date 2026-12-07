-- Runs automatically at startup. Safe to run again: it only creates what is missing.
create table if not exists leads (
  id uuid primary key,
  status text not null default 'new' check (status in ('new', 'partial', 'ready')),
  fields jsonb not null default '{}'::jsonb,
  summary_sent boolean not null default false,
  closed boolean not null default false,
  agent_messages integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists lead_messages (
  id bigserial primary key,
  lead_id uuid not null references leads(id) on delete cascade,
  role text not null check (role in ('customer', 'agent')),
  text text not null,
  created_at timestamptz not null default now()
);

create index if not exists lead_messages_lead_idx on lead_messages (lead_id, id);
create index if not exists leads_updated_idx on leads (updated_at desc);
