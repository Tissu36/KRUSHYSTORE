-- KRUSHYSTORE marketplace schema
-- Run once in the SQL Editor of a dedicated Supabase project.
-- Never expose a Supabase secret/service-role key in browser code.

create extension if not exists pgcrypto;

create schema if not exists private;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null default 'Player',
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_username_length check (char_length(username) between 2 and 24)
);

create table if not exists public.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('member', 'admin')),
  is_suspended boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  description text not null default '',
  price_cad numeric(10,2) not null check (price_cad > 0 and price_cad <= 100000),
  category text not null check (category in ('Competitive','OG','Stacked','Rare','Exclusive','Starter','NFA')),
  platform text not null check (platform in ('PC','PlayStation','Xbox','Nintendo Switch','Multi-platform','Other')),
  access_type text not null check (access_type in ('Full Access','Email Change','Other')),
  seller_terms_version text not null default '2026-12-16',
  seller_terms_accepted_at timestamptz not null default now(),
  cosmetic_count integer check (cosmetic_count is null or cosmetic_count between 0 and 10000),
  screenshot_urls text[] not null default '{}',
  status text not null default 'pending' check (status in ('draft','pending','approved','rejected','removed')),
  moderation_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Keep existing KRUSHYSTORE databases compatible when this schema is re-run.
alter table public.listings
  add column if not exists seller_terms_version text not null default '2026-12-16',
  add column if not exists seller_terms_accepted_at timestamptz not null default now();

create table if not exists public.listing_reports (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (char_length(reason) between 8 and 1000),
  status text not null default 'open' check (status in ('open','resolved','dismissed')),
  created_at timestamptz not null default now(),
  unique (listing_id, reporter_id)
);

create index if not exists listings_public_feed_idx on public.listings(status, created_at desc);
create index if not exists listings_seller_idx on public.listings(seller_id, created_at desc);
create index if not exists reports_status_idx on public.listing_reports(status, created_at desc);

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, username)
  values (
    new.id,
    case
      when char_length(coalesce(new.raw_user_meta_data ->> 'username', '')) between 2 and 24
        then left(new.raw_user_meta_data ->> 'username', 24)
      else 'Player'
    end
  )
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, 'member')
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_krushystore on auth.users;
create trigger on_auth_user_created_krushystore
after insert on auth.users
for each row execute procedure private.handle_new_user();
revoke all on function private.handle_new_user() from public, anon, authenticated;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at before update on public.profiles
for each row execute procedure public.set_updated_at();

drop trigger if exists listings_set_updated_at on public.listings;
create trigger listings_set_updated_at before update on public.listings
for each row execute procedure public.set_updated_at();

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.listings enable row level security;
alter table public.listing_reports enable row level security;

-- Public profile fields intentionally contain no email or role information.
drop policy if exists "Public can view seller profiles" on public.profiles;
create policy "Public can view seller profiles"
on public.profiles for select to anon, authenticated using (true);

drop policy if exists "Users update their own profile" on public.profiles;
create policy "Users update their own profile"
on public.profiles for update to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);

drop policy if exists "Users can read their own role" on public.user_roles;
create policy "Users can read their own role"
on public.user_roles for select to authenticated
using ((select auth.uid()) = user_id);

-- Only approved listings are public. Sellers can see their own moderation state.
drop policy if exists "Public and sellers can read listings" on public.listings;
create policy "Public and sellers can read listings"
on public.listings for select to anon, authenticated
using (
  status = 'approved'
  or seller_id = (select auth.uid())
  or exists (
    select 1 from public.user_roles r
    where r.user_id = (select auth.uid()) and r.role = 'admin'
  )
);

drop policy if exists "Authenticated users can submit listings" on public.listings;
create policy "Authenticated users can submit listings"
on public.listings for insert to authenticated
with check (
  seller_id = (select auth.uid())
  and status in ('draft','pending')
  and exists (select 1 from public.user_roles r where r.user_id = (select auth.uid()) and r.is_suspended = false)
);

drop policy if exists "Sellers can edit unapproved listings" on public.listings;
create policy "Sellers can edit unapproved listings"
on public.listings for update to authenticated
using (
  seller_id = (select auth.uid())
  and status in ('draft','rejected')
)
with check (
  seller_id = (select auth.uid())
  and status in ('draft','pending')
  and exists (select 1 from public.user_roles r where r.user_id = (select auth.uid()) and r.is_suspended = false)
);

drop policy if exists "Admins can moderate listings" on public.listings;
create policy "Admins can moderate listings"
on public.listings for update to authenticated
using (
  exists (select 1 from public.user_roles r
          where r.user_id = (select auth.uid()) and r.role = 'admin')
)
with check (
  exists (select 1 from public.user_roles r
          where r.user_id = (select auth.uid()) and r.role = 'admin')
);

drop policy if exists "Sellers delete their drafts" on public.listings;
create policy "Sellers delete their drafts"
on public.listings for delete to authenticated
using (
  seller_id = (select auth.uid()) and status in ('draft','rejected')
);

drop policy if exists "Admins delete listings" on public.listings;
create policy "Admins delete listings"
on public.listings for delete to authenticated
using (
  exists (select 1 from public.user_roles r
          where r.user_id = (select auth.uid()) and r.role = 'admin')
);

drop policy if exists "Users can report listings" on public.listing_reports;
create policy "Users can report listings"
on public.listing_reports for insert to authenticated
with check (reporter_id = (select auth.uid()));

drop policy if exists "Users and admins can read reports" on public.listing_reports;
create policy "Users and admins can read reports"
on public.listing_reports for select to authenticated
using (
  reporter_id = (select auth.uid())
  or exists (select 1 from public.user_roles r
             where r.user_id = (select auth.uid()) and r.role = 'admin')
);

drop policy if exists "Admins can update reports" on public.listing_reports;
create policy "Admins can update reports"
on public.listing_reports for update to authenticated
using (
  exists (select 1 from public.user_roles r
          where r.user_id = (select auth.uid()) and r.role = 'admin')
)
with check (
  exists (select 1 from public.user_roles r
          where r.user_id = (select auth.uid()) and r.role = 'admin')
);

-- Least-privilege Data API grants.
grant select on public.profiles to anon, authenticated;
grant update (username, avatar_url) on public.profiles to authenticated;
grant select on public.listings to anon, authenticated;
grant insert, update, delete on public.listings to authenticated;
grant select on public.user_roles to authenticated;
grant select, insert, update on public.listing_reports to authenticated;

-- Public listing screenshots; uploads are isolated into each user's UUID folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('listing-images','listing-images',true,5242880,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Anyone can view listing images" on storage.objects;
create policy "Anyone can view listing images"
on storage.objects for select to anon, authenticated
using (bucket_id = 'listing-images');

drop policy if exists "Users upload their own listing images" on storage.objects;
create policy "Users upload their own listing images"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'listing-images'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Users delete their own listing images" on storage.objects;
create policy "Users delete their own listing images"
on storage.objects for delete to authenticated
using (
  bucket_id = 'listing-images'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- After the first account signs up and confirms its email, promote that exact
-- account manually from the SQL Editor. Replace the email before running:
-- update public.user_roles r
-- set role = 'admin'
-- from auth.users u
-- where r.user_id = u.id and lower(u.email) = lower('YOUR_ADMIN_EMAIL');
