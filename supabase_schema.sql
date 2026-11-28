-- Run this once in your Supabase Dashboard -> SQL Editor

create table if not exists public.pages (
  id bigint generated always as identity primary key,
  slug text unique not null,
  user_id uuid references auth.users(id) on delete cascade,
  title text not null,
  subtitle text not null default '',
  logo_url text not null default '',
  theme_preset text not null default 'rose',
  theme_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.page_links (
  id bigint generated always as identity primary key,
  page_id bigint not null references public.pages(id) on delete cascade,
  position int not null,
  label text not null,
  url text not null
);

create index if not exists idx_pages_slug on public.pages(slug);
create index if not exists idx_pages_user_id on public.pages(user_id);
create index if not exists idx_page_links_page_id on public.page_links(page_id);

-- Enable Row Level Security (RLS)
alter table public.pages enable row level security;
alter table public.page_links enable row level security;

-- Public read access so anyone scanning a QR or opening ?p=<slug> can view the page
create policy "Public can read pages"
  on public.pages for select
  using (true);

create policy "Public can read page_links"
  on public.page_links for select
  using (true);

-- Authenticated users can create/manage their own pages
create policy "Authenticated users can insert own pages"
  on public.pages for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy "Users can delete own pages"
  on public.pages for delete
  to authenticated
  using (auth.uid() = user_id);

create policy "Authenticated users can insert links for own pages"
  on public.page_links for insert
  to authenticated
  with check (
    exists (
      select 1 from public.pages p
      where p.id = page_id and p.user_id = auth.uid()
    )
  );
