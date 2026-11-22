-- Circle Itabaka: Midtrans Snap integration.
-- Safe additive migration: existing manual-payment orders and proof history remain intact.

begin;

alter table public.site_settings
  add column if not exists midtrans_enabled boolean not null default false;

alter table public.orders
  add column if not exists payment_provider text not null default 'MANUAL',
  add column if not exists payment_gateway_status text,
  add column if not exists payment_gateway_payment_type text,
  add column if not exists payment_gateway_bank text,
  add column if not exists payment_gateway_order_id text,
  add column if not exists payment_gateway_transaction_id text,
  add column if not exists payment_gateway_transaction_time timestamptz,
  add column if not exists payment_gateway_settlement_time timestamptz;

alter table public.orders drop constraint if exists orders_payment_provider_check;
alter table public.orders add constraint orders_payment_provider_check
  check (payment_provider in ('MANUAL', 'MIDTRANS'));

create table if not exists public.midtrans_transactions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  midtrans_order_id text not null unique,
  snap_token text,
  redirect_url text,
  gross_amount bigint not null check (gross_amount > 0),
  transaction_status text not null default 'CREATING',
  transaction_id text,
  payment_type text,
  bank text,
  fraud_status text,
  status_code text,
  transaction_time timestamptz,
  settlement_time timestamptz,
  notification_payload jsonb,
  signature_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists midtrans_transactions_order_created_idx
  on public.midtrans_transactions(order_id, created_at desc);

-- Only one active Snap attempt per order. Expired/failed attempts can be replaced.
create unique index if not exists midtrans_transactions_one_active_per_order_idx
  on public.midtrans_transactions(order_id)
  where transaction_status in ('CREATING', 'PENDING');

create unique index if not exists midtrans_transactions_transaction_id_idx
  on public.midtrans_transactions(transaction_id)
  where transaction_id is not null;

alter table public.midtrans_transactions enable row level security;
revoke all on public.midtrans_transactions from anon, authenticated;
grant select on public.midtrans_transactions to authenticated;
grant all on public.midtrans_transactions to service_role;

drop policy if exists midtrans_transactions_admin_select on public.midtrans_transactions;
create policy midtrans_transactions_admin_select
  on public.midtrans_transactions for select to authenticated
  using (public.is_admin());

commit;

notify pgrst, 'reload schema';
