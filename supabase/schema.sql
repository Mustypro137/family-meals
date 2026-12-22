-- Family meals: everything lives in the private schema "family_meals".
-- Phones can only call the public.fm_* functions at the bottom. Each one checks
-- a secret phone token; anything reserved for Mom also needs her PIN unlocked.

create schema if not exists family_meals;
revoke all on schema family_meals from public, anon, authenticated;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------- tables ----------
create table family_meals.family (
  id int primary key default 1 check (id = 1),           -- one family only
  name text, code text, pin_hash text, tz text not null default 'Africa/Lagos',
  channel text not null default gen_random_uuid()::text,  -- unguessable "something changed" channel
  setup_hash text                                         -- cleared once the family is set up
);
create table family_meals.members (
  id uuid primary key default gen_random_uuid(),
  name text not null, avatar text not null, is_mom boolean not null default false,
  allergies text[] not null default '{}',   -- 'a:peanut' (allergen) or 'f:12' (one food)
  dislikes text[] not null default '{}',    -- 'f:12' (food) or 'm:3' (meal)
  created_at timestamptz not null default now()
);
create unique index one_mom on family_meals.members (is_mom) where is_mom;
create table family_meals.sessions (
  token_hash text primary key,
  member_id uuid not null references family_meals.members on delete cascade,
  mom_until timestamptz, created_at timestamptz not null default now()
);
create table family_meals.attempts (
  kind text not null, member_id uuid, at timestamptz not null default now()
);
create table family_meals.foods (
  id bigint generated always as identity primary key,
  name text not null, grp text not null check (grp in ('fruit','vegetable','meat_fish','grain','other')),
  status text not null default 'finished' check (status in ('available','low','finished')),
  allergens text[] not null default '{}'
);
create unique index food_name on family_meals.foods (lower(name));
create table family_meals.meals (
  id bigint generated always as identity primary key,
  name text not null, minutes int not null check (minutes between 1 and 600),
  art text not null, archived boolean not null default false
);
create table family_meals.meal_foods (
  meal_id bigint references family_meals.meals on delete cascade,
  food_id bigint references family_meals.foods, primary key (meal_id, food_id)
);
create table family_meals.rounds (
  id bigint generated always as identity primary key,
  day date not null unique,
  status text not null default 'open' check (status in ('open','cook','swap','later','missing')),
  meal_id bigint references family_meals.meals, from_meal_id bigint references family_meals.meals,
  move_to date, reason text, decided_at timestamptz
);
create table family_meals.options (
  round_id bigint references family_meals.rounds on delete cascade,
  meal_id bigint references family_meals.meals,
  source text not null default 'mom' check (source in ('mom','planned','back')),
  at timestamptz not null default clock_timestamp(), primary key (round_id, meal_id)
);
create table family_meals.votes (
  round_id bigint, member_id uuid references family_meals.members on delete cascade, meal_id bigint not null,
  primary key (round_id, member_id),                      -- one vote each
  foreign key (round_id, meal_id) references family_meals.options on delete cascade
);
create table family_meals.ideas (
  round_id bigint references family_meals.rounds on delete cascade,
  member_id uuid references family_meals.members on delete cascade,
  meal_id bigint not null references family_meals.meals, primary key (round_id, member_id)
);
create table family_meals.plans (
  id bigint generated always as identity primary key,
  meal_id bigint not null references family_meals.meals, day date not null, reason text
);
create table family_meals.waiting (
  meal_id bigint primary key references family_meals.meals, at timestamptz not null default now()
);
create table family_meals.shopping (
  id bigint generated always as identity primary key,
  food_id bigint references family_meals.foods on delete set null,
  name text not null, meal_id bigint references family_meals.meals,
  bought boolean not null default false, added_by uuid references family_meals.members on delete set null,
  at timestamptz not null default clock_timestamp()
);
-- Second lock: no policies, so even an accidental grant shows nothing.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'family_meals' loop
    execute format('alter table family_meals.%I enable row level security', t);
  end loop;
end $$;

-- ---------- helpers (not callable from phones) ----------
create function family_meals.ping() returns void language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, 'changed', (select channel from family_meals.family), false);
exception when others then null;  -- phones also check on a timer, so a missed ping only delays them
end $$;

create function family_meals.fail(m text) returns void language plpgsql set search_path = '' as $$
begin raise exception '%', m using errcode = 'P0001'; end $$;

create function family_meals.today() returns date language sql stable set search_path = '' as
$$ select (now() at time zone tz)::date from family_meals.family $$;

create function family_meals.hash(t text) returns text language sql immutable set search_path = '' as
$$ select encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;

create function family_meals.clean(t text, n int) returns text language sql immutable set search_path = '' as
$$ select left(btrim(regexp_replace(coalesce(t, ''), '\s+', ' ', 'g')), n) $$;

create function family_meals.me(p_token text) returns family_meals.members language plpgsql stable set search_path = '' as $$
declare m family_meals.members; begin
  select x.* into m from family_meals.sessions s join family_meals.members x on x.id = s.member_id
   where s.token_hash = family_meals.hash(p_token);
  if m.id is null then perform family_meals.fail('SIGNED_OUT'); end if;
  return m;
end $$;

create function family_meals.is_open(p_token text) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from family_meals.sessions s join family_meals.members m on m.id = s.member_id
    where s.token_hash = family_meals.hash(p_token) and m.is_mom and s.mom_until > now()) $$;

create function family_meals.need_mom(p_token text) returns void language plpgsql stable set search_path = '' as $$
begin
  perform family_meals.me(p_token);
  if not family_meals.is_open(p_token) then perform family_meals.fail('NEED_PIN'); end if;
end $$;

create function family_meals.lock() returns void language sql set search_path = '' as
$$ select 1 from family_meals.family for update $$;   -- one write at a time, so limits can't be raced

create function family_meals.pin_ok(p_member uuid, p_pin text) returns text language plpgsql set search_path = '' as $$
begin
  if (select count(*) filter (where member_id = p_member) >= 5 or count(*) >= 20
      from family_meals.attempts where kind = 'pin' and at > now() - interval '15 minutes') then return 'PIN_WAIT'; end if;
  if (select pin_hash = extensions.crypt(coalesce(p_pin, ''), pin_hash) from family_meals.family) then
    delete from family_meals.attempts where kind = 'pin' and member_id = p_member; return null; end if;
  insert into family_meals.attempts (kind, member_id) values ('pin', p_member);
  return 'BAD_PIN';
end $$;

create function family_meals.code_ok(p_code text) returns text language plpgsql set search_path = '' as $$
begin
  delete from family_meals.attempts where at < now() - interval '1 day';
  if (select count(*) >= 30 from family_meals.attempts where kind = 'code' and at > now() - interval '15 minutes')
    then return 'CODE_WAIT'; end if;
  if exists (select 1 from family_meals.family where code is not null
      and regexp_replace(code, '[^A-Z0-9]', '', 'g') = regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g'))
    then return null; end if;
  insert into family_meals.attempts (kind) values ('code');
  return 'BAD_CODE';
end $$;

create function family_meals.new_code() returns text language plpgsql set search_path = '' as $$
declare w text[] := array['SUYA','JOLLOF','EGUSI','AKARA','OFADA','MOIMOI','YAM','EFO'];
  a text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; b bytea := extensions.gen_random_bytes(7); r text; i int;
begin
  r := w[1 + get_byte(b, 0) % 8] || '-';
  for i in 1..6 loop r := r || substr(a, 1 + get_byte(b, i) % 31, 1); end loop;
  return r;
end $$;

create function family_meals.new_session(p_member uuid, p_open boolean) returns text language plpgsql set search_path = '' as $$
declare t text := encode(extensions.gen_random_bytes(24), 'hex'); begin
  insert into family_meals.sessions (token_hash, member_id, mom_until)
  values (family_meals.hash(t), p_member, case when p_open then now() + interval '12 hours' end);
  return t;
end $$;

create function family_meals.allergy_hits(p_meal bigint) returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('member_id', id, 'foods', foods)), '[]') from (
    select m.id, jsonb_agg(distinct f.name) foods
    from family_meals.members m join family_meals.meal_foods mf on mf.meal_id = p_meal
    join family_meals.foods f on f.id = mf.food_id
    where ('f:' || f.id) = any (m.allergies)
       or exists (select 1 from unnest(f.allergens) a where ('a:' || a) = any (m.allergies))
    group by m.id) x $$;

create function family_meals.missing(p_meal bigint) returns int language sql stable set search_path = '' as $$
  select count(*)::int from family_meals.meal_foods mf join family_meals.foods f on f.id = mf.food_id
  where mf.meal_id = p_meal and f.status = 'finished' $$;

create function family_meals.reopen(p_round bigint) returns void language sql set search_path = '' as $$
  update family_meals.rounds set status = 'open', meal_id = null, from_meal_id = null, move_to = null,
    reason = null, decided_at = null where id = p_round $$;

create function family_meals.has_room(p_round bigint, p_meal bigint) returns boolean language sql stable set search_path = '' as $$
  select count(*) < 4 or bool_or(meal_id = p_meal) from family_meals.options where round_id = p_round $$;

-- Today's round. Also brings back meals planned for today and meals whose food has been bought.
create function family_meals.round() returns family_meals.rounds language plpgsql set search_path = '' as $$
declare r family_meals.rounds; d date := family_meals.today(); p record; begin
  insert into family_meals.rounds (day) values (d) on conflict (day) do nothing;
  select * into r from family_meals.rounds where day = d;
  if exists (select 1 from family_meals.plans where day <= d)
     or exists (select 1 from family_meals.waiting w where family_meals.missing(w.meal_id) = 0) then
    perform family_meals.lock();
    select * into r from family_meals.rounds where day = d;
    for p in select * from family_meals.waiting w where family_meals.missing(w.meal_id) = 0 order by at loop
      if r.status = 'missing' and r.meal_id = p.meal_id then
        perform family_meals.reopen(r.id); r.status := 'open';
      end if;
      if r.status = 'open' and family_meals.has_room(r.id, p.meal_id) then
        insert into family_meals.options (round_id, meal_id, source) values (r.id, p.meal_id, 'back')
          on conflict (round_id, meal_id) do update set source = 'back';
        delete from family_meals.waiting where meal_id = p.meal_id;
      end if;
    end loop;
    for p in select * from family_meals.plans where day <= d order by day, id loop
      if r.status = 'open' and family_meals.has_room(r.id, p.meal_id) then
        insert into family_meals.options (round_id, meal_id, source) values (r.id, p.meal_id, 'planned')
          on conflict (round_id, meal_id) do nothing;
        delete from family_meals.plans where id = p.id;
      end if;
    end loop;
    select * into r from family_meals.rounds where day = d;
  end if;
  return r;
end $$;

create function family_meals.state(p_token text) returns jsonb language plpgsql set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); r family_meals.rounds := family_meals.round();
  o boolean := family_meals.is_open(p_token); begin
  return jsonb_build_object(
    'family', (select jsonb_build_object('name', name, 'channel', channel, 'code', case when o then code end) from family_meals.family),
    'me', jsonb_build_object('id', m.id, 'is_mom', m.is_mom, 'open', o),
    'today', family_meals.today(),
    'members', (select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'avatar', avatar, 'is_mom', is_mom,
        'allergies', allergies, 'dislikes', dislikes) order by is_mom desc, created_at) from family_meals.members),
    'foods', (select coalesce(jsonb_agg(to_jsonb(f) order by f.name), '[]') from family_meals.foods f),
    'meals', (select coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object('foods',
        (select coalesce(jsonb_agg(food_id order by food_id), '[]') from family_meals.meal_foods where meal_id = x.id)) order by x.name), '[]') from family_meals.meals x),
    'round', to_jsonb(r),
    'options', (select coalesce(jsonb_agg(jsonb_build_object('meal_id', meal_id, 'source', source) order by at), '[]') from family_meals.options where round_id = r.id),
    'votes', (select coalesce(jsonb_agg(jsonb_build_object('member_id', member_id, 'meal_id', meal_id)), '[]') from family_meals.votes where round_id = r.id),
    'ideas', (select coalesce(jsonb_agg(jsonb_build_object('member_id', member_id, 'meal_id', meal_id)), '[]') from family_meals.ideas where round_id = r.id),
    'plans', (select coalesce(jsonb_agg(to_jsonb(p) order by p.day, p.id), '[]') from family_meals.plans p),
    'waiting', (select coalesce(jsonb_agg(meal_id order by at), '[]') from family_meals.waiting),
    'shopping', (select coalesce(jsonb_agg(to_jsonb(s) order by s.at), '[]') from family_meals.shopping s));
end $$;

create function family_meals.done(p_token text) returns jsonb language plpgsql set search_path = '' as $$
declare s jsonb := family_meals.state(p_token); begin perform family_meals.ping(); return s; end $$;

create function family_meals.check_tags(t text[], n int) returns text[] language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(array_length(t, 1), 0) > n or exists (select 1 from unnest(t) x where x !~ '^(a:[a-z]{2,20}|[fm]:[0-9]{1,12})$')
    then perform family_meals.fail('BAD_INPUT'); end if;
  return coalesce(t, '{}');
end $$;

-- ---------- what phones may call ----------
create function public.fm_hello() returns jsonb language sql stable security definer set search_path = '' as
$$ select jsonb_build_object('ready', coalesce((select code is not null from family_meals.family), false)) $$;

create function public.fm_setup(p_setup text, p_family text, p_tz text, p_name text, p_avatar text, p_pin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare f family_meals.family; mid uuid; e text; begin
  select * into f from family_meals.family for update;
  if f.id is null or f.code is not null then return '{"error":"ALREADY_SET_UP"}'; end if;
  if (select count(*) >= 30 from family_meals.attempts where kind = 'setup' and at > now() - interval '15 minutes') then return '{"error":"CODE_WAIT"}'; end if;
  if f.setup_hash is distinct from family_meals.hash(upper(btrim(p_setup))) then
    insert into family_meals.attempts (kind) values ('setup'); return '{"error":"BAD_SETUP"}'; end if;
  if family_meals.clean(p_family, 40) = '' or family_meals.clean(p_name, 24) = '' or p_avatar !~ '^[a-z]{2,20}$' then return '{"error":"BAD_INPUT"}'; end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4,6}$' then return '{"error":"PIN_SHAPE"}'; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_tz) then p_tz := 'Africa/Lagos'; end if;
  update family_meals.family set name = family_meals.clean(p_family, 40), tz = p_tz, code = family_meals.new_code(),
    pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), setup_hash = null where id = 1;
  insert into family_meals.members (name, avatar, is_mom) values (family_meals.clean(p_name, 24), p_avatar, true) returning id into mid;
  return jsonb_build_object('token', family_meals.new_session(mid, true));
end $$;

create function public.fm_look(p_code text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e text := family_meals.code_ok(p_code); begin
  if e is not null then return jsonb_build_object('error', e); end if;
  return jsonb_build_object('family', (select name from family_meals.family), 'members',
    (select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'avatar', avatar, 'is_mom', is_mom) order by is_mom desc, created_at) from family_meals.members));
end $$;

create function public.fm_join(p_code text, p_member uuid, p_name text, p_avatar text, p_pin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare e text := family_meals.code_ok(p_code); m family_meals.members; begin
  if e is not null then return jsonb_build_object('error', e); end if;
  perform family_meals.lock();
  if p_member is not null then
    select * into m from family_meals.members where id = p_member;
    if m.id is null then return '{"error":"GONE"}'; end if;
    if m.is_mom then e := family_meals.pin_ok(m.id, p_pin);
      if e is not null then return jsonb_build_object('error', e); end if; end if;
  else
    if family_meals.clean(p_name, 24) = '' or p_avatar is null or p_avatar !~ '^[a-z]{2,20}$' then return '{"error":"BAD_INPUT"}'; end if;
    if exists (select 1 from family_meals.members where lower(name) = lower(family_meals.clean(p_name, 24))) then return '{"error":"NAME_TAKEN"}'; end if;
    if (select count(*) from family_meals.members) >= 20 then return '{"error":"FULL_HOUSE"}'; end if;
    insert into family_meals.members (name, avatar) values (family_meals.clean(p_name, 24), p_avatar) returning * into m;
  end if;
  perform family_meals.ping();
  return jsonb_build_object('token', family_meals.new_session(m.id, m.is_mom));
end $$;

create function public.fm_state(p_token text) returns jsonb language sql security definer set search_path = '' as
$$ select family_meals.state(p_token) $$;

create function public.fm_leave(p_token text) returns void language sql security definer set search_path = '' as
$$ delete from family_meals.sessions where token_hash = family_meals.hash(p_token) $$;

create function public.fm_unlock(p_token text, p_pin text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); e text; begin
  if not m.is_mom then perform family_meals.fail('MOM_ONLY'); end if;
  perform family_meals.lock();
  e := family_meals.pin_ok(m.id, p_pin);
  if e is not null then return jsonb_build_object('error', e); end if;
  update family_meals.sessions set mom_until = now() + interval '12 hours' where token_hash = family_meals.hash(p_token);
  return family_meals.state(p_token);
end $$;

create function public.fm_lock(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  update family_meals.sessions set mom_until = null where token_hash = family_meals.hash(p_token);
  return family_meals.state(p_token);
end $$;

create function public.fm_new_pin(p_token text, p_old text, p_new text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); e text; begin
  perform family_meals.need_mom(p_token); perform family_meals.lock();
  if coalesce(p_new, '') !~ '^[0-9]{4,6}$' then return '{"error":"PIN_SHAPE"}'; end if;
  e := family_meals.pin_ok(m.id, p_old);
  if e is not null then return jsonb_build_object('error', e); end if;
  update family_meals.family set pin_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 8)) where id = 1;
  update family_meals.sessions set mom_until = null where token_hash <> family_meals.hash(p_token);
  return family_meals.state(p_token);
end $$;

create function public.fm_new_code(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform family_meals.need_mom(p_token);
  update family_meals.family set code = family_meals.new_code() where id = 1;
  return family_meals.state(p_token);
end $$;

create function public.fm_options(p_token text, p_meals bigint[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r family_meals.rounds; begin
  perform family_meals.need_mom(p_token); perform family_meals.lock(); r := family_meals.round();
  if r.status <> 'open' then perform family_meals.fail('ALREADY_DECIDED'); end if;
  if (select count(distinct x) from unnest(p_meals) x) > 4 then perform family_meals.fail('MAX_FOUR'); end if;
  if exists (select 1 from unnest(p_meals) x left join family_meals.meals m on m.id = x and not m.archived where m.id is null) then perform family_meals.fail('GONE'); end if;
  delete from family_meals.options where round_id = r.id and not meal_id = any (coalesce(p_meals, '{}'));
  insert into family_meals.options (round_id, meal_id) select r.id, x from unnest(p_meals) with ordinality t(x, n) order by n on conflict do nothing;
  delete from family_meals.ideas where round_id = r.id and meal_id = any (p_meals);
  delete from family_meals.waiting where meal_id = any (p_meals) and family_meals.missing(meal_id) = 0;
  return family_meals.done(p_token);
end $$;

create function public.fm_vote(p_token text, p_meal bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); r family_meals.rounds; begin
  perform family_meals.lock(); r := family_meals.round();
  if m.is_mom then perform family_meals.fail('MOM_DECIDES'); end if;
  if r.status <> 'open' then perform family_meals.fail('ALREADY_DECIDED'); end if;
  if not exists (select 1 from family_meals.options where round_id = r.id and meal_id = p_meal) then perform family_meals.fail('GONE'); end if;
  insert into family_meals.votes values (r.id, m.id, p_meal) on conflict do nothing;
  if not found then perform family_meals.fail('ALREADY_VOTED'); end if;
  return family_meals.done(p_token);
end $$;

create function public.fm_suggest(p_token text, p_meal bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); r family_meals.rounds; begin
  perform family_meals.lock(); r := family_meals.round();
  if r.status <> 'open' then perform family_meals.fail('ALREADY_DECIDED'); end if;
  if not exists (select 1 from family_meals.meals where id = p_meal and not archived) then perform family_meals.fail('GONE'); end if;
  if exists (select 1 from family_meals.options where round_id = r.id and meal_id = p_meal) then perform family_meals.fail('ALREADY_OPTION'); end if;
  insert into family_meals.ideas values (r.id, m.id, p_meal) on conflict (round_id, member_id) do update set meal_id = excluded.meal_id;
  return family_meals.done(p_token);
end $$;

create function public.fm_decide(p_token text, p_kind text, p_meal bigint, p_reason text,
  p_to bigint default null, p_date date default null, p_foods bigint[] default '{}', p_ack boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); r family_meals.rounds; why text := family_meals.clean(p_reason, 160);
  eat bigint; hits jsonb; begin
  perform family_meals.need_mom(p_token); perform family_meals.lock(); r := family_meals.round();
  if r.status <> 'open' then perform family_meals.fail('ALREADY_DECIDED'); end if;
  if p_kind is null or p_kind not in ('cook','swap','later','missing') then perform family_meals.fail('BAD_INPUT'); end if;
  if why = '' then perform family_meals.fail('NEED_REASON'); end if;
  if not exists (select 1 from family_meals.options where round_id = r.id and meal_id = p_meal) then perform family_meals.fail('GONE'); end if;
  eat := case p_kind when 'cook' then p_meal when 'swap' then p_to end;
  if p_kind = 'swap' and (p_to is null or p_to = p_meal or not exists (select 1 from family_meals.meals where id = p_to and not archived))
    then perform family_meals.fail('BAD_INPUT'); end if;
  if eat is not null and not coalesce(p_ack, false) then
    hits := family_meals.allergy_hits(eat);
    if hits <> '[]' then return jsonb_build_object('error', 'ALLERGY', 'hits', hits); end if;
  end if;
  if p_kind = 'later' then
    if p_date is null or p_date <= family_meals.today() or p_date > family_meals.today() + 365 then perform family_meals.fail('BAD_DATE'); end if;
    insert into family_meals.plans (meal_id, day, reason) values (p_meal, p_date, why);
  elsif p_kind = 'missing' then
    update family_meals.foods f set status = 'finished' from family_meals.meal_foods mf
      where mf.meal_id = p_meal and mf.food_id = f.id and f.id = any (p_foods);
    if family_meals.missing(p_meal) = 0 then perform family_meals.fail('NOTHING_MISSING'); end if;
    insert into family_meals.shopping (food_id, name, meal_id, added_by)
      select f.id, f.name, p_meal, m.id from family_meals.meal_foods mf join family_meals.foods f on f.id = mf.food_id
      where mf.meal_id = p_meal and f.status = 'finished'
        and not exists (select 1 from family_meals.shopping s where s.food_id = f.id and not s.bought) order by f.name;
    insert into family_meals.waiting (meal_id) values (p_meal) on conflict do nothing;
  end if;
  update family_meals.rounds set status = p_kind, meal_id = coalesce(eat, p_meal), from_meal_id = case when p_kind = 'swap' then p_meal end,
    move_to = case when p_kind = 'later' then p_date end, reason = why, decided_at = now() where id = r.id;
  return family_meals.done(p_token);
end $$;

-- Mom changes her mind, or picks something else for today after "Another day" / "Missing food".
create function public.fm_reopen(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r family_meals.rounds; begin
  perform family_meals.need_mom(p_token); perform family_meals.lock(); r := family_meals.round();
  if r.status in ('later','missing') then delete from family_meals.options where round_id = r.id and meal_id = r.meal_id; end if;
  perform family_meals.reopen(r.id);
  return family_meals.done(p_token);
end $$;

create function public.fm_plan_remove(p_token text, p_id bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform family_meals.need_mom(p_token);
  delete from family_meals.plans where id = p_id;
  return family_meals.done(p_token);
end $$;

create function public.fm_food_set(p_token text, p_ids bigint[], p_status text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform family_meals.me(p_token); perform family_meals.lock();
  if p_status is null or p_status not in ('available','low','finished') then perform family_meals.fail('BAD_INPUT'); end if;
  update family_meals.foods set status = p_status where id = any (p_ids);
  if p_status = 'available' then update family_meals.shopping set bought = true where food_id = any (p_ids) and not bought; end if;
  return family_meals.done(p_token);
end $$;

create function public.fm_food_save(p_token text, p_id bigint, p_name text, p_grp text, p_allergens text[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare n text := family_meals.clean(p_name, 40); begin
  perform family_meals.me(p_token); perform family_meals.lock();
  if p_id is not null then perform family_meals.need_mom(p_token); end if;   -- allergy tags matter, so only Mom edits
  if n = '' or p_grp is null or p_grp not in ('fruit','vegetable','meat_fish','grain','other') or coalesce(array_length(p_allergens, 1), 0) > 12
     or exists (select 1 from unnest(p_allergens) a where a !~ '^[a-z]{2,20}$') then perform family_meals.fail('BAD_INPUT'); end if;
  if exists (select 1 from family_meals.foods where lower(name) = lower(n) and id is distinct from p_id) then perform family_meals.fail('NAME_TAKEN'); end if;
  if p_id is null then
    if (select count(*) from family_meals.foods) >= 300 then perform family_meals.fail('TOO_MANY'); end if;
    insert into family_meals.foods (name, grp, status, allergens) values (n, p_grp, 'available', coalesce(p_allergens, '{}'));
  else update family_meals.foods set name = n, grp = p_grp, allergens = coalesce(p_allergens, '{}') where id = p_id; end if;
  return family_meals.done(p_token);
end $$;

create function public.fm_food_remove(p_token text, p_id bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform family_meals.need_mom(p_token); perform family_meals.lock();
  if exists (select 1 from family_meals.meal_foods where food_id = p_id)
     or exists (select 1 from family_meals.members where ('f:' || p_id) = any (allergies)) then perform family_meals.fail('IN_USE'); end if;
  delete from family_meals.foods where id = p_id;
  return family_meals.done(p_token);
end $$;

create function public.fm_shop_add(p_token text, p_name text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); n text := family_meals.clean(p_name, 60); f family_meals.foods; begin
  perform family_meals.lock();
  if n = '' then perform family_meals.fail('BAD_INPUT'); end if;
  if (select count(*) from family_meals.shopping) >= 200 then perform family_meals.fail('TOO_MANY'); end if;
  select * into f from family_meals.foods where lower(name) = lower(n);
  if not exists (select 1 from family_meals.shopping where not bought and (lower(name) = lower(n) or food_id = f.id)) then
    insert into family_meals.shopping (food_id, name, added_by) values (f.id, coalesce(f.name, n), m.id);
  end if;
  return family_meals.done(p_token);
end $$;

create function public.fm_shop_check(p_token text, p_id bigint, p_bought boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s family_meals.shopping; begin
  perform family_meals.me(p_token); perform family_meals.lock();
  update family_meals.shopping set bought = coalesce(p_bought, false) where id = p_id and bought is distinct from p_bought returning * into s;
  if s.food_id is not null then
    update family_meals.foods set status = case when s.bought then 'available' else 'finished' end where id = s.food_id; end if;
  return family_meals.done(p_token);
end $$;

create function public.fm_shop_remove(p_token text, p_id bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
begin   -- no id = clear everything already bought
  perform family_meals.me(p_token);
  delete from family_meals.shopping where case when p_id is null then bought else id = p_id end;
  return family_meals.done(p_token);
end $$;

create function public.fm_meal_save(p_token text, p_id bigint, p_name text, p_minutes int, p_art text, p_foods bigint[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare n text := family_meals.clean(p_name, 60); i bigint := p_id; begin
  perform family_meals.need_mom(p_token); perform family_meals.lock();
  if n = '' or p_minutes is null or p_minutes not between 1 and 600 or p_art is null or p_art !~ '^[a-z]{2,20}$' then perform family_meals.fail('BAD_INPUT'); end if;
  if coalesce(array_length(p_foods, 1), 0) not between 1 and 40 then perform family_meals.fail('NEED_FOODS'); end if;
  if exists (select 1 from family_meals.meals where lower(name) = lower(n) and not archived and id is distinct from p_id) then perform family_meals.fail('NAME_TAKEN'); end if;
  if i is null then
    if (select count(*) from family_meals.meals) >= 300 then perform family_meals.fail('TOO_MANY'); end if;
    insert into family_meals.meals (name, minutes, art) values (n, p_minutes, p_art) returning id into i;
  else update family_meals.meals set name = n, minutes = p_minutes, art = p_art where id = i;
    if not found then perform family_meals.fail('GONE'); end if; end if;
  delete from family_meals.meal_foods where meal_id = i;
  insert into family_meals.meal_foods select distinct i, x from unnest(p_foods) x join family_meals.foods f on f.id = x;
  return family_meals.done(p_token);
end $$;

create function public.fm_meal_remove(p_token text, p_id bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform family_meals.need_mom(p_token); perform family_meals.lock();
  update family_meals.meals set archived = true where id = p_id;
  delete from family_meals.options o using family_meals.rounds r where r.id = o.round_id and r.status = 'open' and o.meal_id = p_id;
  delete from family_meals.ideas where meal_id = p_id;
  delete from family_meals.plans where meal_id = p_id;
  delete from family_meals.waiting where meal_id = p_id;
  return family_meals.done(p_token);
end $$;

-- p_id null = Mom adds someone without a phone. Otherwise yourself, or anyone if you are Mom.
create function public.fm_member_save(p_token text, p_id uuid, p_name text, p_avatar text, p_allergies text[], p_dislikes text[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); n text := family_meals.clean(p_name, 24); begin
  if p_id is distinct from m.id then perform family_meals.need_mom(p_token); end if;
  perform family_meals.lock();
  if n = '' or p_avatar is null or p_avatar !~ '^[a-z]{2,20}$' then perform family_meals.fail('BAD_INPUT'); end if;
  if exists (select 1 from family_meals.members where lower(name) = lower(n) and id is distinct from p_id) then perform family_meals.fail('NAME_TAKEN'); end if;
  if p_id is null then
    if (select count(*) from family_meals.members) >= 20 then perform family_meals.fail('FULL_HOUSE'); end if;
    insert into family_meals.members (name, avatar, allergies, dislikes) values (n, p_avatar, family_meals.check_tags(p_allergies, 60), family_meals.check_tags(p_dislikes, 60));
  else update family_meals.members set name = n, avatar = p_avatar, allergies = family_meals.check_tags(p_allergies, 60),
    dislikes = family_meals.check_tags(p_dislikes, 60) where id = p_id; end if;
  return family_meals.done(p_token);
end $$;

create function public.fm_member_remove(p_token text, p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform family_meals.need_mom(p_token);
  delete from family_meals.members where id = p_id and not is_mom;   -- their phones are signed out too
  return family_meals.done(p_token);
end $$;

-- ---------- permissions ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'family_meals' or (n.nspname = 'public' and p.proname like 'fm\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then execute format('grant execute on function %s to anon', f.sig); end if;
  end loop;
end $$;
