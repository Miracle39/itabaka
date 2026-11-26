-- Customer storefront content and product discovery foundation.
-- Safe to apply on top of the existing Itabaka schema.

alter table public.products
  add column if not exists featured boolean not null default false;

create table if not exists public.site_pages (
  slug text primary key,
  title text not null,
  content text not null default '',
  active boolean not null default true,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);

insert into public.site_pages (slug, title, content, sort_order) values
  ('about-us', 'Tentang Kami', 'Kenali Circle Itabaka dan cerita di balik setiap koleksi kami.', 10),
  ('terms-and-conditions', 'Terms and Conditions', 'Syarat dan ketentuan pemesanan akan ditampilkan di halaman ini.', 20),
  ('itasha-faqs', 'Itasha FAQs', 'Temukan jawaban untuk pertanyaan seputar Itasha.', 30),
  ('itazaki-akane-info', 'Itazaki Akane Info', 'Informasi mengenai Itazaki Akane akan ditampilkan di halaman ini.', 40),
  ('design-print-and-wrap-services', 'Design, Print and Wrap Services', 'Informasi layanan desain, printing, dan wrapping Itabaka.', 50)
on conflict (slug) do nothing;

alter table public.site_pages enable row level security;
drop policy if exists "site_pages_public_select" on public.site_pages;
create policy "site_pages_public_select" on public.site_pages
  for select to anon, authenticated using (active = true or public.is_admin());
drop policy if exists "site_pages_admin_insert" on public.site_pages;
create policy "site_pages_admin_insert" on public.site_pages
  for insert to authenticated with check (public.is_admin());
drop policy if exists "site_pages_admin_update" on public.site_pages;
create policy "site_pages_admin_update" on public.site_pages
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "site_pages_admin_delete" on public.site_pages;
create policy "site_pages_admin_delete" on public.site_pages
  for delete to authenticated using (public.is_admin());
grant select on public.site_pages to anon, authenticated;
grant insert, update, delete on public.site_pages to authenticated;

-- Search and product-interest events are stored for the planned admin analytics.
create table if not exists public.product_search_events (
  id uuid primary key default gen_random_uuid(),
  search_term text not null check (char_length(search_term) between 1 and 120),
  created_at timestamptz not null default now()
);

create table if not exists public.product_view_events (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.product_search_events enable row level security;
alter table public.product_view_events enable row level security;
drop policy if exists "product_search_events_public_insert" on public.product_search_events;
create policy "product_search_events_public_insert" on public.product_search_events
  for insert to anon, authenticated with check (true);
drop policy if exists "product_search_events_admin_select" on public.product_search_events;
create policy "product_search_events_admin_select" on public.product_search_events
  for select to authenticated using (public.is_admin());
drop policy if exists "product_view_events_public_insert" on public.product_view_events;
create policy "product_view_events_public_insert" on public.product_view_events
  for insert to anon, authenticated with check (
    exists (select 1 from public.products p where p.id = product_id and p.active = true)
  );
drop policy if exists "product_view_events_admin_select" on public.product_view_events;
create policy "product_view_events_admin_select" on public.product_view_events
  for select to authenticated using (public.is_admin());
grant insert on public.product_search_events, public.product_view_events to anon, authenticated;
grant select on public.product_search_events, public.product_view_events to authenticated;

create index if not exists product_search_events_created_at_idx on public.product_search_events (created_at desc);
create index if not exists product_view_events_product_created_idx on public.product_view_events (product_id, created_at desc);
