-- Pay in person: notices and emails for an in-person order don't talk about a
-- card hold, and the seller's "sold" notice says the buyer pays at the handoff.
-- (Both functions as last defined in 20261125020000_free_items and
-- 20261122030000_offers, with the in-person cases added.)

create or replace function public.on_transaction_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.listings;
  s public.meetup_spots;
  buyer text;
  seller text;
  amount text := public.fmt_cents(new.amount_cents);
  link text := '/orders/' || new.id;
  tm text;
  tz text;
  other uuid;
  proposer uuid;
  proposer_name text;
  heading text;
  place text;
  next_buyer text;
  next_seller text;
begin
  select * into l from public.listings where id = new.listing_id;
  select coalesce(username, 'The buyer') into buyer from public.profiles where id = new.buyer_id;
  select coalesce(username, 'The seller') into seller from public.profiles where id = new.seller_id;
  select * into s from public.meetup_spots where id = new.meetup_spot_id;
  select coalesce(s.timezone, a.timezone, 'America/Edmonton') into tz from public.areas a where a.id = l.area_id;
  tz := coalesce(tz, s.timezone, 'America/Edmonton');
  place := case new.handoff_method
    when 'pickup' then seller || '''s home'
    when 'delivery' then buyer || '''s home'
    else coalesce(s.name, 'a meetup spot')
  end;
  next_buyer := case new.handoff_method
    when 'pickup' then 'Next, agree on a time to pick it up from ' || seller || '''s home on the order page.'
    when 'delivery' then 'Next, agree on a delivery time on the order page.'
    else 'Next, agree on a meetup spot and time on the order page.'
  end;
  next_seller := case new.handoff_method
    when 'pickup' then buyer || ' will pick it up from your home. Suggest a few times on the order page.'
    when 'delivery' then buyer || ' chose delivery (' || public.fmt_cents(new.delivery_fee_cents)
                         || ' fee, paid to you). Suggest a few delivery times on the order page.'
    else 'Suggest a meetup spot and a few times on the order page.'
  end;

  if new.status is distinct from old.status then
    if new.status = 'authorized' and l.listing_type = 'auction' then
      perform public.notify(new.buyer_id, 'won', 'Payment confirmed: ' || l.title,
        amount || ' is on hold on your card. You''re only charged when you get the item from ' || seller
          || ' and accept it. ' || next_buyer,
        link, l.id, new.id, true, 'won:' || new.id);
      perform public.notify(new.seller_id, 'sold', l.title || ' sold for ' || amount,
        buyer || ' confirmed and paid. ' || next_seller,
        link, l.id, new.id, true, 'sold:' || new.id);

    elsif new.status = 'authorized' and l.listing_type = 'free' then
      perform public.notify(new.buyer_id, 'claimed', 'You claimed ' || l.title,
        'It''s free: no card, no fees. ' || next_buyer || ' Can''t make it? Cancel on the order page so someone else can have it.',
        link, l.id, new.id, true, 'purchased:' || new.id);
      perform public.notify(new.seller_id, 'sold', buyer || ' claimed ' || l.title,
        'Your free item has been claimed. ' || next_seller,
        link, l.id, new.id, true, 'sold:' || new.id);

    elsif new.status = 'authorized' and new.payment_method = 'in_person' then
      perform public.notify(new.buyer_id, 'purchased', 'You bought ' || l.title,
        'You''ll pay ' || seller || ' ' || amount || ' in person (cash or e-Transfer) once you''ve checked the item. '
          || 'You can undo this for 5 minutes; after that you agree on a time on the order page.',
        link, l.id, new.id, false, 'purchased:' || new.id);

    elsif new.status = 'authorized' and new.offer_id is not null then
      perform public.notify(new.buyer_id, 'offer_accepted', 'Offer accepted: ' || l.title,
        seller || ' accepted. ' || amount || ' is on hold on your card; you''re only charged once you''ve checked the item. '
          || next_buyer,
        link, l.id, new.id, true, 'purchased:' || new.id);
      perform public.notify(new.seller_id, 'sold', l.title || ' sold for ' || amount,
        'You accepted ' || buyer || '''s offer. ' || next_seller,
        link, l.id, new.id, false, 'sold:' || new.id);

    elsif new.status = 'authorized' then
      perform public.notify(new.buyer_id, 'purchased', 'You bought ' || l.title,
        amount || ' is on hold on your card. You can undo this for 5 minutes; after that you and ' || seller
          || ' agree on a time on the order page.',
        link, l.id, new.id, false, 'purchased:' || new.id);

    elsif old.status = 'pending' and new.status = 'canceled' and l.listing_type = 'auction' then
      if new.cancel_reason = 'win_not_confirmed' then
        perform public.notify(new.buyer_id, 'won_expired', 'Your win expired: ' || l.title,
          'You didn''t confirm and pay within 24 hours, so the item went to the next bidder. You weren''t charged.',
          '/listings/' || l.id, l.id, new.id, true, 'won_expired:' || new.id);
      elsif new.cancel_reason is null then
        perform public.notify(new.buyer_id, 'payment_failed', 'We couldn''t hold your card for ' || l.title,
          'We couldn''t place a hold on your card for your winning bid of ' || amount
            || ', so the item went to the next bidder. Check your payment method so this doesn''t happen again.',
          '/profile', l.id, new.id, true, 'payment_failed:' || new.id);
      end if;

    elsif old.status = 'authorized' and new.status = 'canceled' and new.cancel_reason is not null then
      if new.canceled_by is null and new.cancel_reason = 'payment_flagged' then
        perform public.notify(new.buyer_id, 'order_canceled', 'Order cancelled: ' || l.title,
          'Your card''s bank flagged this payment, so we cancelled the order and released the hold on your card. If this was you, contact your bank.',
          link, l.id, new.id, true, 'canceled:' || new.id);
        perform public.notify(new.seller_id, 'order_canceled', 'Order cancelled: ' || l.title,
          'The buyer''s bank flagged their payment as possible fraud, so we cancelled the order. Please don''t hand over the item.'
            || case when l.listing_type in ('fixed', 'free') then ' Your listing is paused; relist it in one tap from the order page.' else '' end,
          link, l.id, new.id, true, 'canceled:' || new.id);
      elsif new.canceled_by is null then
        perform public.notify(new.buyer_id, 'order_canceled', 'Order cancelled: ' || l.title,
          'The handoff didn''t happen before the deadline, so the order was cancelled.'
            || case when l.listing_type = 'free' or new.payment_method = 'in_person' then '' else ' The hold on your card has been released.' end,
          link, l.id, new.id, true, 'canceled:' || new.id);
        perform public.notify(new.seller_id, 'order_canceled', 'Order cancelled: ' || l.title,
          'The handoff didn''t happen before the deadline, so the order was cancelled.'
            || case when l.listing_type in ('fixed', 'free') then ' Your listing is paused; relist it in one tap from the order page.' else '' end,
          link, l.id, new.id, true, 'canceled:' || new.id);
      else
        other := case when new.canceled_by = new.buyer_id then new.seller_id else new.buyer_id end;
        perform public.notify(other, 'order_canceled',
          case when other = new.seller_id then buyer else seller end || ' cancelled the order for ' || l.title,
          'Reason: ' || public.cancel_reason_text(new.cancel_reason) || '. '
            || coalesce('Their note: "' || new.cancel_note || '" ', '')
            || case
                 when other = new.buyer_id and (l.listing_type = 'free' or new.payment_method = 'in_person') then ''
                 when other = new.buyer_id then 'The hold on your card has been released; you haven''t been charged.'
                 when l.listing_type in ('fixed', 'free') then 'Your listing is paused; relist it in one tap from the order page.'
                 when public.passes_to_next_bidder(new) then 'We''re offering it to the next-highest bidder who met your price; you''ll hear from us either way.'
                 else ''
               end,
          link, l.id, new.id, true, 'canceled:' || new.id);
      end if;

    elsif new.status = 'completed' and l.listing_type = 'free' then
      perform public.notify(new.seller_id, 'handed_over', 'Handed over: ' || l.title,
        'Thanks for giving ' || l.title || ' a new home. Leave ' || buyer || ' a review on the order page.',
        link, l.id, new.id, false, 'paid:' || new.id);
      perform public.notify(new.buyer_id, 'receipt', 'Enjoy your ' || l.title,
        'You picked it up from ' || seller || '. Leave them a review on the order page.',
        link, l.id, new.id, false, 'receipt:' || new.id);

    elsif new.status = 'completed' and new.payment_method = 'in_person' then
      perform public.notify(new.seller_id, 'handed_over', 'Sale complete: ' || l.title,
        buyer || ' paid you ' || amount || ' in person. No Blockparty fee on this sale. Leave them a review on the order page.',
        link, l.id, new.id, false, 'paid:' || new.id);
      perform public.notify(new.buyer_id, 'receipt', 'Receipt: ' || l.title,
        'You paid ' || seller || ' ' || amount || ' in person. Leave them a review on the order page.',
        link, l.id, new.id, false, 'receipt:' || new.id);

    elsif new.status = 'completed' then
      if new.payout_due_at > now() + interval '1 hour' then
        perform public.notify(new.seller_id, 'payment_scheduled', 'Sale complete: ' || l.title,
          'Your payout of ' || public.fmt_cents(new.amount_cents - new.platform_fee_cents) || ' ('
            || amount || ' minus the ' || public.fmt_cents(new.platform_fee_cents) || ' Blockparty fee) will be sent on '
            || to_char(new.payout_due_at at time zone tz, 'FMMonth FMDD')
            || '. Payouts for a new seller''s first sales are sent a few days after the handoff, to protect everyone from stolen cards.',
          link, l.id, new.id, true, 'paid:' || new.id);
      else
        perform public.notify(new.seller_id, 'payment_sent', 'You''ve been paid for ' || l.title,
          public.fmt_cents(new.amount_cents - new.platform_fee_cents) || ' is on its way to your bank ('
            || amount || ' minus the ' || public.fmt_cents(new.platform_fee_cents) || ' Blockparty fee).',
          link, l.id, new.id, true, 'paid:' || new.id);
      end if;
      perform public.notify(new.buyer_id, 'receipt', 'Receipt: ' || l.title,
        'You paid ' || amount || ' to ' || seller || '. Thanks for buying local!',
        link, l.id, new.id, true, 'receipt:' || new.id);
    end if;
  end if;

  if new.status = 'authorized' and old.status = 'authorized' then
    if new.proposed_times is not null and (
         new.proposed_times is distinct from old.proposed_times
         or new.meetup_spot_id is distinct from old.meetup_spot_id
         or new.proposed_by is distinct from old.proposed_by
         or new.proposal_note is distinct from old.proposal_note
       ) then
      proposer := coalesce(new.proposed_by, new.seller_id);
      proposer_name := case when proposer = new.buyer_id then buyer else seller end;
      other := case when proposer = new.buyer_id then new.seller_id else new.buyer_id end;
      heading := case
        when old.meetup_at is not null then proposer_name || ' wants to reschedule the handoff for ' || l.title
        when old.proposed_times is not null and coalesce(old.proposed_by, new.seller_id) <> proposer
          then proposer_name || ' suggested something else for ' || l.title
        else 'Pick a time for ' || l.title
      end;
      perform public.notify(other, 'meetup_proposed', heading,
        proposer_name || ' suggested '
          || case when new.handoff_method = 'meetup' then place || ' and ' else '' end
          || cardinality(new.proposed_times) || case when cardinality(new.proposed_times) = 1 then ' time' else ' times' end
          || case when new.handoff_method = 'meetup' then '' else ' at ' || place end
          || '.' || coalesce(' Their note: "' || new.proposal_note || '"', '')
          || ' Pick one, or suggest something else.',
        link, l.id, new.id, true);

    elsif new.meetup_at is not null and new.meetup_at is distinct from old.meetup_at then
      tm := public.fmt_meetup(new.meetup_at, tz);
      if new.handoff_method = 'pickup' then
        perform public.notify(new.seller_id, 'meetup_confirmed', 'Pickup set: ' || tm,
          buyer || ' will pick up ' || l.title || ' from your home.', link, l.id, new.id, true);
        perform public.notify(new.buyer_id, 'meetup_confirmed', 'Pickup set: ' || tm,
          'You''re picking up ' || l.title || ' from ' || seller || '''s home. The address shows on your order page 2 hours before. '
            || 'Check the item, then show them the handoff code.', link, l.id, new.id, true);
      elsif new.handoff_method = 'delivery' then
        perform public.notify(new.seller_id, 'meetup_confirmed', 'Delivery set: ' || tm,
          'You''re delivering ' || l.title || ' to ' || buyer || '. The address shows on your order page 2 hours before.',
          link, l.id, new.id, true);
        perform public.notify(new.buyer_id, 'meetup_confirmed', 'Delivery set: ' || tm,
          seller || ' will bring ' || l.title || ' to your home. Check the item, then show them the handoff code.',
          link, l.id, new.id, true);
      else
        perform public.notify(new.seller_id, 'meetup_confirmed', 'Meetup set: ' || tm,
          buyer || ' will meet you at ' || s.name || ', ' || s.address || ' for ' || l.title || '.',
          link, l.id, new.id, true);
        perform public.notify(new.buyer_id, 'meetup_confirmed', 'Meetup set: ' || tm,
          'You''re meeting ' || seller || ' at ' || s.name || ', ' || s.address
            || '. Check the item, then show them the handoff code on your order page.',
          link, l.id, new.id, true);
      end if;

    elsif new.proposed_times is null and old.proposed_times is not null then
      proposer := coalesce(old.proposed_by, new.seller_id);
      other := case when proposer = new.buyer_id then new.seller_id else new.buyer_id end;
      perform public.notify(proposer, 'meetup_declined',
        case when other = new.buyer_id then buyer else seller end || ' needs different times for ' || l.title,
        'None of the times you suggested work. Suggest new ones on the order page.',
        link, l.id, new.id, true);
    end if;
  end if;
  return null;
end;
$$;


create or replace function public.notifications_sweep()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  tm text;
  where_text text;
begin
  for r in
    select t.*, l.title, coalesce(p.username, 'The buyer') as buyer
      from public.transactions t
      join public.listings l on l.id = t.listing_id
      left join public.profiles p on p.id = t.buyer_id
     where t.status = 'authorized' and l.listing_type = 'fixed'
       and t.authorized_at < now() - interval '330 seconds'
       and t.authorized_at > now() - interval '2 days'
       and not exists (select 1 from public.notifications n where n.user_id = t.seller_id and n.dedupe_key = 'sold:' || t.id)
  loop
    perform public.notify(r.seller_id, 'sold', r.title || ' sold for ' || public.fmt_cents(r.amount_cents),
      r.buyer || ' bought it'
        || case when r.payment_method = 'in_person' then ' and will pay you in person (cash or e-Transfer) at the handoff' else '' end
        || '. Suggest a meetup spot and a few times on the order page.',
      '/orders/' || r.id, r.listing_id, r.id, true, 'sold:' || r.id);
  end loop;

  for r in
    select t.*, l.title, s.name as spot, s.address, s.timezone
      from public.transactions t
      join public.listings l on l.id = t.listing_id
      join public.meetup_spots s on s.id = t.meetup_spot_id
     where t.status = 'authorized' and t.meetup_at between now() and now() + interval '2 hours'
  loop
    tm := public.fmt_meetup(r.meetup_at, r.timezone);
    where_text := tm || ' at ' || r.spot || ', ' || r.address || '.';
    perform public.notify(r.buyer_id, 'meetup_reminder', 'Meetup soon: ' || r.title,
      where_text || ' Check the item, then show the seller the handoff code on your order page.',
      '/orders/' || r.id, r.listing_id, r.id, true,
      'reminder:' || r.id || ':' || extract(epoch from r.meetup_at)::bigint);
    perform public.notify(r.seller_id, 'meetup_reminder', 'Meetup soon: ' || r.title,
      where_text || ' Once the buyer has checked the item, enter their handoff code to get paid.',
      '/orders/' || r.id, r.listing_id, r.id, true,
      'reminder:' || r.id || ':' || extract(epoch from r.meetup_at)::bigint);
  end loop;

  for r in
    select w.user_id, l.id, l.title, coalesce(l.current_bid_cents, l.starting_price_cents) as price, l.bid_count
      from public.watchlist w
      join public.listings l on l.id = w.listing_id
     where l.listing_type = 'auction' and l.status = 'active'
       and l.ends_at between now() and now() + interval '1 hour'
  loop
    perform public.notify(r.user_id, 'watch_ending', 'Ending soon: ' || r.title,
      case when r.bid_count = 0 then 'No bids yet; bidding starts at ' else 'The highest bid is ' end
        || public.fmt_cents(r.price) || '. The auction ends in under an hour.',
      '/listings/' || r.id, r.id, null, true, 'watch_ending:' || r.id);
  end loop;

  for r in
    select t.id, t.buyer_id, t.listing_id, t.amount_cents, t.confirm_by, l.title,
           coalesce(a.timezone, 'America/Edmonton') as tz
      from public.transactions t
      join public.listings l on l.id = t.listing_id
      left join public.areas a on a.id = l.area_id
     where t.status = 'pending' and t.confirm_by between now() and now() + interval '4 hours'
  loop
    perform public.notify(r.buyer_id, 'won_reminder', 'Confirm your win: ' || r.title,
      'You have until ' || public.fmt_meetup(r.confirm_by, r.tz) || ' to confirm and pay '
        || public.fmt_cents(r.amount_cents) || '. After that it goes to the next bidder.',
      '/orders/' || r.id, r.listing_id, r.id, true, 'won_reminder:' || r.id);
  end loop;
end;
$$;

