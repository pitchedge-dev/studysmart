-- Wave 83: one coin wallet + egg/pet store (Arena coins -> pet).
-- Catalog mirrors lib/petStore.ts exactly; the server decides prices.
create table if not exists public.coin_wallets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  balance int not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now()
);
create table if not exists public.pet_store_purchases (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text not null,
  equipped boolean not null default true,
  price_paid int not null check (price_paid >= 0),
  created_at timestamptz not null default now(),
  primary key (user_id, item_id)
);
create table if not exists public.coin_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('arena_bank','pet_store_buy')),
  amount int not null,
  game_key text,
  item_id text,
  created_at timestamptz not null default now()
);
create unique index if not exists coin_transactions_game_unique
  on public.coin_transactions (user_id, game_key) where game_key is not null;
alter table public.coin_wallets enable row level security;
alter table public.pet_store_purchases enable row level security;
alter table public.coin_transactions enable row level security;
drop policy if exists coin_wallets_own_read on public.coin_wallets;
create policy coin_wallets_own_read on public.coin_wallets for select using (auth.uid() = user_id);
drop policy if exists pet_store_purchases_own_read on public.pet_store_purchases;
create policy pet_store_purchases_own_read on public.pet_store_purchases for select using (auth.uid() = user_id);
drop policy if exists coin_transactions_own_read on public.coin_transactions;
create policy coin_transactions_own_read on public.coin_transactions for select using (auth.uid() = user_id);
revoke insert, update, delete on public.coin_wallets, public.pet_store_purchases, public.coin_transactions from anon, authenticated;
grant select on public.coin_wallets, public.pet_store_purchases, public.coin_transactions to authenticated;

create or replace function public.pet_store_price(p_item_id text)
returns int language sql immutable as $$
  select price from (values
    ('cap', 40),
    ('cape', 120),
    ('winter-scarf', 80),
    ('bandana-plus', 50),
    ('saddle-blanket', 90),
    ('glasses', 60),
    ('crown', 300),
    ('bell-collar', 35),
    ('bow', 35),
    ('antenna-bow', 60),
    ('shell-polish', 60),
    ('perch-toy', 55),
    ('habitat-lamp', 70),
    ('habitat-plant', 45),
    ('habitat-bookshelf', 110),
    ('habitat-rug', 65),
    ('theme-neon', 90),
    ('theme-arcade', 100),
    ('banner-arena', 85),
    ('egg-blanket', 30),
    ('egg-stickers', 25),
    ('egg-nightlight', 55),
    ('egg-nest', 95),
    ('raincoat', 95),
    ('pajamas', 110),
    ('backpack', 130),
    ('sunglasses', 85),
    ('flower-crown', 75),
    ('medal', 200),
    ('habitat-treehouse', 300),
    ('habitat-pool', 280),
    ('habitat-garden', 160),
    ('habitat-bed', 140),
    ('toy-ball', 45),
    ('toy-kite', 90),
    ('toy-blocks', 70),
    ('toy-telescope', 220),
    ('egg-mobile', 65)
  ) as c(id, price) where c.id = p_item_id;
$$;

create or replace function public.coin_wallet_json(p_user uuid)
returns jsonb language sql security definer set search_path = public stable as $$
  select jsonb_build_object(
    'balance', coalesce((select balance from public.coin_wallets where user_id = p_user), 0),
    'owned_ids', coalesce((select jsonb_agg(item_id order by created_at) from public.pet_store_purchases where user_id = p_user), '[]'::jsonb),
    'equipped_ids', coalesce((select jsonb_agg(item_id order by created_at) from public.pet_store_purchases where user_id = p_user and equipped), '[]'::jsonb)
  );
$$;

create or replace function public.get_coin_wallet()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return null; end if;
  insert into public.coin_wallets (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  return public.coin_wallet_json(auth.uid());
end;
$$;

create or replace function public.bank_arena_coins(p_coins int, p_game_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_amount int := least(600, greatest(0, coalesce(p_coins, 0)));
begin
  if auth.uid() is null or v_amount <= 0 or p_game_key is null or length(p_game_key) < 8 then
    return public.coin_wallet_json(auth.uid());
  end if;
  insert into public.coin_wallets (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  insert into public.coin_transactions (user_id, kind, amount, game_key)
  values (auth.uid(), 'arena_bank', v_amount, p_game_key)
  on conflict (user_id, game_key) where game_key is not null do nothing;
  if found then
    update public.coin_wallets set balance = balance + v_amount, updated_at = now() where user_id = auth.uid();
  end if;
  return public.coin_wallet_json(auth.uid());
end;
$$;

create or replace function public.buy_pet_store_item(p_item_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_price int := public.pet_store_price(p_item_id); v_balance int;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'reason', 'unknown-item'); end if;
  if v_price is null then return jsonb_build_object('ok', false, 'reason', 'unknown-item'); end if;
  insert into public.coin_wallets (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  select balance into v_balance from public.coin_wallets where user_id = auth.uid() for update;
  if exists (select 1 from public.pet_store_purchases where user_id = auth.uid() and item_id = p_item_id) then
    return jsonb_build_object('ok', false, 'reason', 'already-owned');
  end if;
  if v_balance < v_price then
    return jsonb_build_object('ok', false, 'reason', 'insufficient', 'short_by', v_price - v_balance);
  end if;
  update public.coin_wallets set balance = balance - v_price, updated_at = now() where user_id = auth.uid();
  insert into public.pet_store_purchases (user_id, item_id, equipped, price_paid) values (auth.uid(), p_item_id, true, v_price);
  insert into public.coin_transactions (user_id, kind, amount, item_id) values (auth.uid(), 'pet_store_buy', -v_price, p_item_id);
  return public.coin_wallet_json(auth.uid()) || jsonb_build_object('ok', true);
end;
$$;

create or replace function public.toggle_pet_store_equip(p_item_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return null; end if;
  update public.pet_store_purchases set equipped = not equipped
   where user_id = auth.uid() and item_id = p_item_id;
  return public.coin_wallet_json(auth.uid());
end;
$$;

grant execute on function public.get_coin_wallet() to authenticated;
grant execute on function public.bank_arena_coins(int, text) to authenticated;
grant execute on function public.buy_pet_store_item(text) to authenticated;
grant execute on function public.toggle_pet_store_equip(text) to authenticated;
revoke execute on function public.pet_store_price(text), public.coin_wallet_json(uuid) from anon, authenticated;
notify pgrst, 'reload schema';
