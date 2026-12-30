-- Alpha security and payment-trust work (2026-12-29):
--   1. Admins need two-factor sign-in (audit H1), and every admin is told when
--      a new admin is added.
--   2. Pay in person: a seller can let buyers of a Buy Now item under $100 pay
--      cash or e-Transfer at the meetup instead of by card. No card hold, no
--      fee, no payout, and no buyer protection.
--   3. Keep less: home addresses on orders and locations shared in the order
--      chat are cleared 14 days after the order closes.
--   4. Reused photos: a fingerprint of every listing photo, so a listing using
--      another member's photos is held for a person.
--   5. Spike alerts: admins are emailed when sign-ups, saved cards, failed
--      payments, reports, new listings, suspensions or chargebacks jump.

-- ---------------------------------------------------------------------------
-- 1. Admin two-factor sign-in
-- ---------------------------------------------------------------------------
-- is_admin() is true only in a session that passed a second factor (aal2), so
-- every admin_* function and admin policy refuses a password-only session.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins where user_id = auth.uid())
     and coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2';
$$;

-- For the app's routing only (grants nothing): 'none' for members,
-- 'needs_mfa' for an admin whose session hasn't passed two-factor yet,
-- 'ok' for an admin who has.
create function public.admin_access()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when not exists (select 1 from public.admins where user_id = auth.uid()) then 'none'
           when coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2' then 'ok'
           else 'needs_mfa'
         end;
$$;
revoke all on function public.admin_access() from public, anon;
grant execute on function public.admin_access() to authenticated;

-- Every admin is emailed when a new admin is added.
create function public.on_admin_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_name text;
begin
  select coalesce(username, 'A member') into v_name from public.profiles where id = new.user_id;
  for r in select user_id from public.admins loop
    perform public.notify(r.user_id, 'security_alert', 'A new admin was added',
      coalesce(v_name, 'A member') || ' is now a Blockparty admin. If you didn''t expect this, remove them from the admins '
        || 'table, change your passwords and rotate the Supabase keys.',
      '/admin', null, null, true,
      'admin_added:' || new.user_id || ':' || extract(epoch from new.created_at)::bigint);
  end loop;
  return new;
end;
$$;
revoke all on function public.on_admin_added() from public, anon, authenticated;
create trigger admins_added after insert on public.admins
  for each row execute function public.on_admin_added();

-- ---------------------------------------------------------------------------
-- 2. Pay in person
-- ---------------------------------------------------------------------------
alter table public.listings add column pay_in_person boolean not null default false;
alter table public.transactions add column payment_method text not null default 'card'
  check (payment_method in ('card', 'in_person'));
grant select (pay_in_person) on public.listings to anon, authenticated;
grant select (payment_method) on public.transactions to authenticated;

-- Only Buy Now items under $100 that don't support a charity. A price raised
-- to $100 or more, or a switch to an auction, turns it off.
create function public.listing_pay_in_person_check()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.pay_in_person and not (new.listing_type = 'fixed' and new.buy_now_price_cents < 10000
                                and new.charity_id is null) then
    new.pay_in_person := false;
  end if;
  return new;
end;
$$;
create trigger listings_pay_in_person before insert or update on public.listings
  for each row execute function public.listing_pay_in_person_check();

create function public.set_listing_pay_in_person(p_listing_id bigint, p_on boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.listings;
begin
  select * into l from public.listings where id = p_listing_id for update;
  if not found or l.seller_id is distinct from auth.uid() then
    raise exception 'Listing not found' using errcode = 'P0001';
  end if;
  if l.status in ('sold', 'complete') then
    raise exception 'This item has already sold' using errcode = 'P0001';
  end if;
  if coalesce(p_on, false) and not (l.listing_type = 'fixed' and l.buy_now_price_cents < 10000 and l.charity_id is null) then
    raise exception 'Pay in person is only for Buy Now items under $100' using errcode = 'P0001';
  end if;
  update public.listings set pay_in_person = coalesce(p_on, false) where id = l.id;
  return coalesce(p_on, false);
end;
$$;
revoke all on function public.set_listing_pay_in_person(bigint, boolean) from public, anon;
grant execute on function public.set_listing_pay_in_person(bigint, boolean) to authenticated;

-- Buy an item and pay the seller at the meetup. Like claiming a free item:
-- the order goes straight to authorized (handoff code, deadline, notices) with
-- no card. A member can have 2 unfinished pay-in-person purchases at a time.
create function public.buy_in_person(p_listing_id bigint, p_handoff text default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  l public.listings;
  t public.transactions;
  v_method text;
  v_address text;
begin
  if uid is null then
    raise exception 'Sign in to buy' using errcode = 'P0001';
  end if;
  select * into l from public.listings where id = p_listing_id for update;
  if not found then
    raise exception 'This item is no longer available' using errcode = 'P0001';
  end if;
  if l.listing_type <> 'fixed' or not l.pay_in_person or l.buy_now_price_cents is null
     or l.buy_now_price_cents >= 10000 then
    raise exception 'This item can''t be paid for in person' using errcode = 'P0001';
  end if;
  if l.seller_id = uid then
    raise exception 'You can''t buy your own listing' using errcode = 'P0001';
  end if;

  -- A card purchase left unfinished for 15 minutes gives way (as in begin_purchase).
  select * into t from public.transactions
   where listing_id = l.id and status not in ('canceled', 'refunded')
   for update;
  if found then
    if t.status = 'pending' and t.created_at < now() - interval '15 minutes' then
      update public.transactions set status = 'canceled', canceled_at = now() where id = t.id;
      update public.listings set status = 'active' where id = l.id and status = 'sold';
      l.status := 'active';
    else
      raise exception 'Sorry, someone else just bought this item' using errcode = 'P0001';
    end if;
  end if;
  if l.status <> 'active' then
    raise exception 'This item is no longer available' using errcode = 'P0001';
  end if;
  if (select count(*) from public.transactions
       where buyer_id = uid and payment_method = 'in_person' and status in ('pending', 'authorized')) >= 2 then
    raise exception 'Finish the pay-in-person purchases you already have first (2 at a time)' using errcode = 'P0001';
  end if;

  v_method := coalesce(p_handoff, public.default_handoff(l));
  if v_method = 'delivery' or not public.listing_offers(l, v_method) then
    raise exception 'Paying in person works for a meetup or pickup. Choose one of those' using errcode = 'P0001';
  end if;
  if v_method = 'pickup' then
    select home_address into v_address from public.profiles where id = l.seller_id;
  end if;

  insert into public.transactions (listing_id, buyer_id, seller_id, amount_cents, platform_fee_cents, status,
                                   handoff_method, delivery_fee_cents, handoff_address, payment_method)
  values (l.id, uid, l.seller_id, l.buy_now_price_cents, 0, 'pending', v_method, 0, v_address, 'in_person')
  returning * into t;
  update public.transactions set status = 'authorized' where id = t.id;
  update public.listings set status = 'sold' where id = l.id;
  return t.id;
end;
$$;
revoke all on function public.buy_in_person(bigint, text) from public, anon;
grant execute on function public.buy_in_person(bigint, text) to authenticated;

-- The handoff: a pay-in-person order has no payout to schedule.
create or replace function public.complete_order(p_transaction_id bigint)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.transactions;
  due timestamptz;
begin
  select * into t from public.transactions where id = p_transaction_id for update;
  if not found then
    return null;
  end if;
  if t.status = 'completed' then
    return t.payout_due_at;
  end if;
  if t.status <> 'authorized' then
    return null;
  end if;

  due := case when t.payment_method = 'in_person' then null
              else now() + public.seller_payout_delay(t.seller_id) end;
  update public.transactions
     set status = 'completed', picked_up_at = now(), handoff_code = null, payout_due_at = due
   where id = t.id;
  update public.listings set status = 'complete' where id = t.listing_id;
  return due;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Keep less: clear addresses and shared locations after an order closes
-- ---------------------------------------------------------------------------
-- Handoff GPS points (handoff_locations) stay 90 days: they're the evidence
-- for a chargeback.
create function public.purge_closed_order_locations()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.transactions
     set handoff_address = null
   where handoff_address is not null
     and status in ('completed', 'canceled', 'refunded')
     and coalesce(picked_up_at, canceled_at, updated_at) < now() - interval '14 days';

  update public.order_messages m
     set lat = null, lng = null, accuracy_m = null
    from public.transactions t
   where t.id = m.transaction_id
     and m.kind = 'location' and m.lat is not null
     and t.status in ('completed', 'canceled', 'refunded')
     and coalesce(t.picked_up_at, t.canceled_at, t.updated_at) < now() - interval '14 days';

  -- Anything older than 90 days, whatever the order's state.
  update public.order_messages
     set lat = null, lng = null, accuracy_m = null
   where kind = 'location' and lat is not null and created_at < now() - interval '90 days';
end;
$$;
revoke all on function public.purge_closed_order_locations() from public, anon, authenticated;

select cron.unschedule('purge-shared-locations')
 where exists (select 1 from cron.job where jobname = 'purge-shared-locations');
select cron.schedule('purge-order-locations', '23 4 * * *', 'select public.purge_closed_order_locations()');

-- ---------------------------------------------------------------------------
-- 4. Reused photos
-- ---------------------------------------------------------------------------
-- dhash: a 64-bit difference hash of each photo (lib/moderation/photo-hash.ts).
-- Re-saved or resized copies of a photo land within a few bits of each other.
create table public.listing_photo_hashes (
  listing_id bigint not null references public.listings(id) on delete cascade,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  photo_path text not null,
  dhash bigint not null,
  created_at timestamptz not null default now(),
  primary key (listing_id, photo_path)
);
alter table public.listing_photo_hashes enable row level security;
revoke all on public.listing_photo_hashes from anon, authenticated;
grant all on public.listing_photo_hashes to service_role;

-- Records a listing's photo hashes and returns another member's listing that
-- uses a matching photo, if any. Near-blank photos (almost all bits the same)
-- are recorded but never matched.
create function public.record_listing_photo_hashes(p_listing_id bigint, p_paths text[], p_hashes bigint[])
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seller uuid;
  v_match bigint;
begin
  select seller_id into v_seller from public.listings where id = p_listing_id;
  if not found then
    return null;
  end if;
  delete from public.listing_photo_hashes where listing_id = p_listing_id;
  insert into public.listing_photo_hashes (listing_id, seller_id, photo_path, dhash)
  select p_listing_id, v_seller, x.path, x.hash
    from unnest(p_paths, p_hashes) as x(path, hash)
  on conflict do nothing;

  select h.listing_id into v_match
    from public.listing_photo_hashes h
    join unnest(p_hashes) as x(hash) on bit_count((h.dhash # x.hash)::bit(64)) <= 6
   where h.seller_id <> v_seller
     and bit_count(x.hash::bit(64)) between 6 and 58
   order by h.created_at
   limit 1;
  return v_match;
end;
$$;
revoke all on function public.record_listing_photo_hashes(bigint, text[], bigint[]) from public, anon, authenticated;
grant execute on function public.record_listing_photo_hashes(bigint, text[], bigint[]) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Spike alerts
-- ---------------------------------------------------------------------------
-- Runs at five past each hour over the last hour. One email per measure per
-- hour to every admin. Limits are set for alpha and early beta volumes.
create function public.security_spike_check()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  m record;
  r record;
  n integer := 0;
  hour_key text := to_char(date_trunc('hour', now()), 'YYYYMMDDHH24');
  since timestamptz := now() - interval '1 hour';
begin
  for m in
    select * from (values
      ('sign-ups', (select count(*) from auth.users where created_at > since), 15),
      ('cards saved', (select count(*) from public.card_fingerprints where first_seen > since), 15),
      ('declined or abandoned card payments',
        (select count(*) from public.transactions
          where status = 'canceled' and authorized_at is null and payment_method = 'card' and canceled_at > since), 10),
      ('reports', (select count(*) from public.reports where created_at > since), 8),
      ('new listings', (select count(*) from public.listings where created_at > since), 40),
      ('suspensions', (select count(*) from public.profiles where suspended_at > since), 3),
      ('chargebacks and fraud warnings',
        (select count(*) from public.transactions where disputed_at > since or fraud_warning_at > since), 0)
    ) as v(metric, cnt, lim)
    where cnt > lim
  loop
    for r in select user_id from public.admins loop
      perform public.notify(r.user_id, 'security_alert', 'Unusual activity: ' || m.metric,
        m.cnt || ' ' || m.metric || ' in the last hour (alert limit ' || m.lim || '). '
          || 'Check the admin page, Stripe and the Supabase logs.',
        '/admin', null, null, true, 'spike:' || m.metric || ':' || hour_key);
    end loop;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.security_spike_check() from public, anon, authenticated;

select cron.schedule('security-spike-check', '5 * * * *', 'select public.security_spike_check()');
