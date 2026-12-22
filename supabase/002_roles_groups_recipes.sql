-- Owner, helpers, recipes, who cooks, and two groups (Home and Ivory Coast). Keeps everything already saved.
-- Home is decided by Mom, the trip by the owner. Mom and the owner each have their own PIN.
create table family_meals.places (id int primary key, name text not null, tz text not null);
insert into family_meals.places values (1, 'Home', coalesce((select tz from family_meals.family), 'Africa/Lagos')), (2, 'Ivory Coast', 'Africa/Abidjan');

alter table family_meals.members add is_owner boolean not null default false, add is_helper boolean not null default false,
  add place_id int not null default 1 references family_meals.places, add pin_hash text;
update family_meals.members set is_owner = true, pin_hash = (select pin_hash from family_meals.family) where is_mom;
create unique index one_owner on family_meals.members (is_owner) where is_owner;
alter table family_meals.members add constraint helper_has_no_pin check (not (is_helper and (is_mom or is_owner))),
  add constraint mom_stays_home check (not is_mom or place_id = 1);
alter table family_meals.family drop column pin_hash, drop column tz;

create table family_meals.stock (
  place_id int references family_meals.places, food_id bigint references family_meals.foods on delete cascade,
  status text not null check (status in ('available','low','finished')), primary key (place_id, food_id)
);
insert into family_meals.stock select 1, id, status from family_meals.foods where status <> 'finished';
alter table family_meals.foods drop column status;

alter table family_meals.rounds add place_id int not null default 1 references family_meals.places, add cook_id uuid references family_meals.members on delete set null;
alter table family_meals.rounds alter place_id drop default, drop constraint rounds_day_key, add unique (place_id, day);
alter table family_meals.plans add place_id int not null default 1 references family_meals.places;
alter table family_meals.plans alter place_id drop default;
alter table family_meals.shopping add place_id int not null default 1 references family_meals.places;
alter table family_meals.shopping alter place_id drop default;
alter table family_meals.waiting add place_id int not null default 1 references family_meals.places;
alter table family_meals.waiting alter place_id drop default, drop constraint waiting_pkey, add primary key (place_id, meal_id);
alter table family_meals.meals add steps text not null default '', add notes text not null default '';
alter table family_meals.places enable row level security; alter table family_meals.stock enable row level security;

-- ---------- helpers ----------
drop function family_meals.today(); drop function family_meals.round(); drop function family_meals.missing(bigint); drop function family_meals.allergy_hits(bigint);
create function family_meals.today(p_place int) returns date language sql stable set search_path = '' as
$$ select (now() at time zone tz)::date from family_meals.places where id = p_place $$;

create function family_meals.boss(m family_meals.members) returns boolean language sql immutable set search_path = '' as
$$ select case when m.place_id = 1 then m.is_mom else m.is_owner end $$;

-- need_mom (unchanged) now means "Mom or the owner, with their PIN unlocked". need_boss: the one who decides for this group.
create or replace function family_meals.is_open(p_token text) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from family_meals.sessions s join family_meals.members m on m.id = s.member_id
    where s.token_hash = family_meals.hash(p_token) and (m.is_mom or m.is_owner) and s.mom_until > now()) $$;
create function family_meals.need_boss(p_token text) returns void language plpgsql stable set search_path = '' as $$
begin
  perform family_meals.need_mom(p_token);
  if not family_meals.boss(family_meals.me(p_token)) then perform family_meals.fail('MOM_ONLY'); end if;
end $$;
create function family_meals.need_owner(p_token text) returns void language plpgsql stable set search_path = '' as $$
begin
  perform family_meals.need_mom(p_token);
  if not (family_meals.me(p_token)).is_owner then perform family_meals.fail('OWNER_ONLY'); end if;
end $$;

create or replace function family_meals.pin_ok(p_member uuid, p_pin text) returns text language plpgsql set search_path = '' as $$
declare h text := (select pin_hash from family_meals.members where id = p_member); begin
  if h is null then return 'CHOOSE_PIN'; end if;
  if (select count(*) filter (where member_id = p_member) >= 5 or count(*) >= 20
      from family_meals.attempts where kind = 'pin' and at > now() - interval '15 minutes') then return 'PIN_WAIT'; end if;
  if h = extensions.crypt(coalesce(p_pin, ''), h) then
    delete from family_meals.attempts where kind = 'pin' and member_id = p_member; return null; end if;
  insert into family_meals.attempts (kind, member_id) values ('pin', p_member);
  return 'BAD_PIN';
end $$;

-- Only people in the same group count.
create function family_meals.allergy_hits(p_meal bigint, p_place int) returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('member_id', id, 'foods', foods)), '[]') from (
    select m.id, jsonb_agg(distinct f.name) foods
    from family_meals.members m join family_meals.meal_foods mf on mf.meal_id = p_meal
    join family_meals.foods f on f.id = mf.food_id
    where m.place_id = p_place and (('f:' || f.id) = any (m.allergies)
       or exists (select 1 from unnest(f.allergens) a where ('a:' || a) = any (m.allergies)))
    group by m.id) x $$;

create function family_meals.stocked(p_food bigint, p_place int) returns text language sql stable set search_path = '' as
$$ select coalesce((select status from family_meals.stock where food_id = p_food and place_id = p_place), 'finished') $$;
create function family_meals.set_stock(p_foods bigint[], p_place int, p_status text) returns void language sql set search_path = '' as $$
  insert into family_meals.stock select p_place, id, p_status from family_meals.foods where id = any (p_foods)
  on conflict (place_id, food_id) do update set status = excluded.status $$;
create function family_meals.missing(p_meal bigint, p_place int) returns int language sql stable set search_path = '' as $$
  select count(*)::int from family_meals.meal_foods where meal_id = p_meal and family_meals.stocked(food_id, p_place) = 'finished' $$;

create or replace function family_meals.reopen(p_round bigint) returns void language sql set search_path = '' as $$
  update family_meals.rounds set status = 'open', meal_id = null, from_meal_id = null, move_to = null,
    reason = null, decided_at = null, cook_id = null where id = p_round $$;

-- Someone changed group or role: their vote and idea no longer count in a round that is still open.
create function family_meals.step_out(p_member uuid) returns void language sql set search_path = '' as $$
  delete from family_meals.votes v using family_meals.rounds r where r.id = v.round_id and r.status = 'open' and v.member_id = p_member;
  delete from family_meals.ideas i using family_meals.rounds r where r.id = i.round_id and r.status = 'open' and i.member_id = p_member $$;

create function family_meals.round(p_place int) returns family_meals.rounds language plpgsql set search_path = '' as $$
declare r family_meals.rounds; d date := family_meals.today(p_place); p record; begin
  insert into family_meals.rounds (place_id, day) values (p_place, d) on conflict (place_id, day) do nothing;
  select * into r from family_meals.rounds where place_id = p_place and day = d;
  if exists (select 1 from family_meals.plans where place_id = p_place and day <= d)
     or exists (select 1 from family_meals.waiting w where w.place_id = p_place and family_meals.missing(w.meal_id, p_place) = 0) then
    perform family_meals.lock();
    select * into r from family_meals.rounds where place_id = p_place and day = d;
    for p in select * from family_meals.waiting w where w.place_id = p_place and family_meals.missing(w.meal_id, p_place) = 0 order by at loop
      if r.status = 'missing' and r.meal_id = p.meal_id then
        perform family_meals.reopen(r.id); r.status := 'open';
      end if;
      if r.status = 'open' and family_meals.has_room(r.id, p.meal_id) then
        insert into family_meals.options (round_id, meal_id, source) values (r.id, p.meal_id, 'back')
          on conflict (round_id, meal_id) do update set source = 'back';
        delete from family_meals.waiting where place_id = p_place and meal_id = p.meal_id;
      end if;
    end loop;
    for p in select * from family_meals.plans where place_id = p_place and day <= d order by day, id loop
      if r.status = 'open' and family_meals.has_room(r.id, p.meal_id) then
        insert into family_meals.options (round_id, meal_id, source) values (r.id, p.meal_id, 'planned')
          on conflict (round_id, meal_id) do nothing;
        delete from family_meals.plans where id = p.id;
      end if;
    end loop;
    select * into r from family_meals.rounds where place_id = p_place and day = d;
  end if;
  return r;
end $$;

create or replace function family_meals.state(p_token text) returns jsonb language plpgsql set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); g int := m.place_id; r family_meals.rounds := family_meals.round(g);
  o boolean := family_meals.is_open(p_token); begin
  return jsonb_build_object(
    'family', (select jsonb_build_object('name', name, 'channel', channel, 'code', case when o then code end) from family_meals.family),
    'me', jsonb_build_object('id', m.id, 'is_mom', m.is_mom, 'is_owner', m.is_owner, 'is_helper', m.is_helper, 'place', g, 'open', o,
      'boss', family_meals.boss(m), 'new_pin', (m.is_mom or m.is_owner) and m.pin_hash is null),
    'today', family_meals.today(g),
    'places', (select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by id) from family_meals.places),
    'members', (select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'avatar', avatar, 'is_mom', is_mom, 'is_owner', is_owner, 'is_helper', is_helper,
        'place', place_id, 'allergies', allergies, 'dislikes', dislikes) order by is_mom desc, is_owner desc, is_helper, created_at) from family_meals.members),
    'foods', (select coalesce(jsonb_agg(to_jsonb(f) || jsonb_build_object('status', family_meals.stocked(f.id, g)) order by f.name), '[]') from family_meals.foods f),
    'meals', (select coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object('foods',
        (select coalesce(jsonb_agg(food_id order by food_id), '[]') from family_meals.meal_foods where meal_id = x.id)) order by x.name), '[]') from family_meals.meals x),
    'round', to_jsonb(r),
    'options', (select coalesce(jsonb_agg(jsonb_build_object('meal_id', meal_id, 'source', source) order by at), '[]') from family_meals.options where round_id = r.id),
    'votes', (select coalesce(jsonb_agg(jsonb_build_object('member_id', member_id, 'meal_id', meal_id)), '[]') from family_meals.votes where round_id = r.id),
    'ideas', (select coalesce(jsonb_agg(jsonb_build_object('member_id', member_id, 'meal_id', meal_id)), '[]') from family_meals.ideas where round_id = r.id),
    'plans', (select coalesce(jsonb_agg(to_jsonb(p) order by p.day, p.id), '[]') from family_meals.plans p where place_id = g),
    'waiting', (select coalesce(jsonb_agg(meal_id order by at), '[]') from family_meals.waiting where place_id = g),
    'shopping', (select coalesce(jsonb_agg(to_jsonb(s) order by s.at), '[]') from family_meals.shopping s where place_id = g));
end $$;

-- ---------- joining and PINs ----------
create or replace function public.fm_setup(p_setup text, p_family text, p_tz text, p_name text, p_avatar text, p_pin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare f family_meals.family; mid uuid; begin
  select * into f from family_meals.family for update;
  if f.id is null or f.code is not null then return '{"error":"ALREADY_SET_UP"}'; end if;
  if (select count(*) >= 30 from family_meals.attempts where kind = 'setup' and at > now() - interval '15 minutes') then return '{"error":"CODE_WAIT"}'; end if;
  if f.setup_hash is distinct from family_meals.hash(upper(btrim(p_setup))) then
    insert into family_meals.attempts (kind) values ('setup'); return '{"error":"BAD_SETUP"}'; end if;
  if family_meals.clean(p_family, 40) = '' or family_meals.clean(p_name, 24) = '' or p_avatar !~ '^[a-z]{2,20}$' then return '{"error":"BAD_INPUT"}'; end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4,6}$' then return '{"error":"PIN_SHAPE"}'; end if;
  if exists (select 1 from pg_catalog.pg_timezone_names where name = p_tz) then update family_meals.places set tz = p_tz where id = 1; end if;
  update family_meals.family set name = family_meals.clean(p_family, 40), code = family_meals.new_code(), setup_hash = null where id = 1;
  insert into family_meals.members (name, avatar, is_mom, is_owner, pin_hash)
    values (family_meals.clean(p_name, 24), p_avatar, true, true, extensions.crypt(p_pin, extensions.gen_salt('bf', 8))) returning id into mid;
  return jsonb_build_object('token', family_meals.new_session(mid, true));
end $$;

create or replace function public.fm_look(p_code text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e text := family_meals.code_ok(p_code); begin
  if e is not null then return jsonb_build_object('error', e); end if;
  return jsonb_build_object('family', (select name from family_meals.family), 'members',
    (select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'avatar', avatar, 'is_mom', is_mom, 'pin', is_mom or is_owner) order by is_mom desc, is_owner desc, created_at) from family_meals.members));
end $$;

create or replace function public.fm_join(p_code text, p_member uuid, p_name text, p_avatar text, p_pin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare e text := family_meals.code_ok(p_code); m family_meals.members; begin
  if e is not null then return jsonb_build_object('error', e); end if;
  perform family_meals.lock();
  if p_member is not null then
    select * into m from family_meals.members where id = p_member;
    if m.id is null then return '{"error":"GONE"}'; end if;
    if m.is_mom or m.is_owner then e := family_meals.pin_ok(m.id, p_pin);
      if e is not null then return jsonb_build_object('error', e); end if; end if;
  else
    if family_meals.clean(p_name, 24) = '' or p_avatar is null or p_avatar !~ '^[a-z]{2,20}$' then return '{"error":"BAD_INPUT"}'; end if;
    if exists (select 1 from family_meals.members where lower(name) = lower(family_meals.clean(p_name, 24))) then return '{"error":"NAME_TAKEN"}'; end if;
    if (select count(*) from family_meals.members) >= 20 then return '{"error":"FULL_HOUSE"}'; end if;
    insert into family_meals.members (name, avatar) values (family_meals.clean(p_name, 24), p_avatar) returning * into m;
  end if;
  perform family_meals.ping();
  return jsonb_build_object('token', family_meals.new_session(m.id, m.is_mom or m.is_owner));
end $$;

create or replace function public.fm_unlock(p_token text, p_pin text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); e text; begin
  if not (m.is_mom or m.is_owner) then perform family_meals.fail('MOM_ONLY'); end if;
  perform family_meals.lock();
  e := family_meals.pin_ok(m.id, p_pin);
  if e is not null then return jsonb_build_object('error', e); end if;
  update family_meals.sessions set mom_until = now() + interval '12 hours' where token_hash = family_meals.hash(p_token);
  return family_meals.state(p_token);
end $$;

-- A new Mom chooses her own PIN, on a phone she is already signed in on.
create function public.fm_first_pin(p_token text, p_new text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members; begin
  perform family_meals.lock(); m := family_meals.me(p_token);
  if not (m.is_mom or m.is_owner) or m.pin_hash is not null then perform family_meals.fail('GONE'); end if;
  if coalesce(p_new, '') !~ '^[0-9]{4,6}$' then return '{"error":"PIN_SHAPE"}'; end if;
  update family_meals.members set pin_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 8)) where id = m.id;
  update family_meals.sessions set mom_until = now() + interval '12 hours' where token_hash = family_meals.hash(p_token);
  return family_meals.state(p_token);
end $$;

create or replace function public.fm_new_pin(p_token text, p_old text, p_new text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); e text; begin
  perform family_meals.need_mom(p_token); perform family_meals.lock();
  if coalesce(p_new, '') !~ '^[0-9]{4,6}$' then return '{"error":"PIN_SHAPE"}'; end if;
  e := family_meals.pin_ok(m.id, p_old);
  if e is not null then return jsonb_build_object('error', e); end if;
  update family_meals.members set pin_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 8)) where id = m.id;
  update family_meals.sessions set mom_until = null where member_id = m.id and token_hash <> family_meals.hash(p_token);
  return family_meals.state(p_token);
end $$;

-- ---------- people ----------
-- 'helper' and 'family': Mom or the owner. 'mom': only the owner. The new Mom must already have the app on her phone.
create function public.fm_role(p_token text, p_id uuid, p_role text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare x family_meals.members; begin
  perform family_meals.need_mom(p_token); perform family_meals.lock();
  select * into x from family_meals.members where id = p_id;
  if x.id is null then perform family_meals.fail('GONE'); end if;
  if p_role in ('helper','family') then
    if x.is_mom or x.is_owner then perform family_meals.fail('HAS_PIN'); end if;
    update family_meals.members set is_helper = p_role = 'helper' where id = x.id;
    if p_role = 'helper' then perform family_meals.step_out(x.id); end if;
  elsif p_role = 'mom' then
    perform family_meals.need_owner(p_token);
    if not x.is_mom then
      if x.place_id <> 1 then perform family_meals.fail('MOM_HOME'); end if;
      if not x.is_owner and not exists (select 1 from family_meals.sessions where member_id = x.id) then perform family_meals.fail('NO_PHONE'); end if;
      update family_meals.sessions set mom_until = null where member_id in (select id from family_meals.members where is_mom and not is_owner);
      update family_meals.members set is_mom = false, pin_hash = case when is_owner then pin_hash end where is_mom;
      update family_meals.members set is_mom = true, is_helper = false, pin_hash = case when is_owner then pin_hash end where id = x.id;
      perform family_meals.step_out(x.id);
    end if;
  else perform family_meals.fail('BAD_INPUT'); end if;
  return family_meals.done(p_token);
end $$;

-- Mom forgot her PIN: the owner clears it and she chooses a new one on her phone.
create function public.fm_pin_reset(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare x family_meals.members; begin
  perform family_meals.need_owner(p_token); perform family_meals.lock();
  select * into x from family_meals.members where is_mom and not is_owner;
  if x.id is null then perform family_meals.fail('GONE'); end if;
  if not exists (select 1 from family_meals.sessions where member_id = x.id) then perform family_meals.fail('NO_PHONE'); end if;
  update family_meals.members set pin_hash = null where id = x.id;
  update family_meals.sessions set mom_until = null where member_id = x.id;
  return family_meals.done(p_token);
end $$;

-- Who is on the trip. The owner always goes, because the owner decides there. An empty list brings everyone home.
create function public.fm_trip(p_token text, p_members uuid[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); go uuid[] := coalesce(p_members, '{}'); x record; begin
  perform family_meals.need_owner(p_token); perform family_meals.lock();
  if cardinality(go) > 0 then
    if m.is_mom then perform family_meals.fail('MOM_FIRST'); end if;
    go := go || m.id;
    if exists (select 1 from family_meals.members where is_mom and id = any (go)) then perform family_meals.fail('MOM_HOME'); end if;
  end if;
  for x in select id from family_meals.members where place_id <> case when id = any (go) then 2 else 1 end loop
    perform family_meals.step_out(x.id);
    update family_meals.rounds set cook_id = null where cook_id = x.id and day >= current_date - 1;
    update family_meals.members set place_id = 3 - place_id where id = x.id;
  end loop;
  return family_meals.done(p_token);
end $$;

create or replace function public.fm_member_remove(p_token text, p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform family_meals.need_mom(p_token);
  delete from family_meals.members where id = p_id and not is_mom and not is_owner;   -- their phones are signed out too
  return family_meals.done(p_token);
end $$;

-- ---------- choosing and deciding ----------
create or replace function public.fm_options(p_token text, p_meals bigint[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare g int := (family_meals.me(p_token)).place_id; r family_meals.rounds; begin
  perform family_meals.need_boss(p_token); perform family_meals.lock(); r := family_meals.round(g);
  if r.status <> 'open' then perform family_meals.fail('ALREADY_DECIDED'); end if;
  if (select count(distinct x) from unnest(p_meals) x) > 4 then perform family_meals.fail('MAX_FOUR'); end if;
  if exists (select 1 from unnest(p_meals) x left join family_meals.meals m on m.id = x and not m.archived where m.id is null) then perform family_meals.fail('GONE'); end if;
  delete from family_meals.options where round_id = r.id and not meal_id = any (coalesce(p_meals, '{}'));
  insert into family_meals.options (round_id, meal_id) select r.id, x from unnest(p_meals) with ordinality t(x, n) order by n on conflict do nothing;
  delete from family_meals.ideas where round_id = r.id and meal_id = any (p_meals);
  delete from family_meals.waiting where place_id = g and meal_id = any (p_meals) and family_meals.missing(meal_id, g) = 0;
  return family_meals.done(p_token);
end $$;

create or replace function public.fm_vote(p_token text, p_meal bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members; r family_meals.rounds; begin
  perform family_meals.lock(); m := family_meals.me(p_token); r := family_meals.round(m.place_id);
  if family_meals.boss(m) then perform family_meals.fail('MOM_DECIDES'); end if;
  if m.is_helper then perform family_meals.fail('HELPER'); end if;
  if r.status <> 'open' then perform family_meals.fail('ALREADY_DECIDED'); end if;
  if not exists (select 1 from family_meals.options where round_id = r.id and meal_id = p_meal) then perform family_meals.fail('GONE'); end if;
  insert into family_meals.votes values (r.id, m.id, p_meal) on conflict do nothing;
  if not found then perform family_meals.fail('ALREADY_VOTED'); end if;
  return family_meals.done(p_token);
end $$;

create or replace function public.fm_suggest(p_token text, p_meal bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members; r family_meals.rounds; begin
  perform family_meals.lock(); m := family_meals.me(p_token); r := family_meals.round(m.place_id);
  if m.is_helper then perform family_meals.fail('HELPER'); end if;
  if r.status <> 'open' then perform family_meals.fail('ALREADY_DECIDED'); end if;
  if not exists (select 1 from family_meals.meals where id = p_meal and not archived) then perform family_meals.fail('GONE'); end if;
  if exists (select 1 from family_meals.options where round_id = r.id and meal_id = p_meal) then perform family_meals.fail('ALREADY_OPTION'); end if;
  insert into family_meals.ideas values (r.id, m.id, p_meal) on conflict (round_id, member_id) do update set meal_id = excluded.meal_id;
  return family_meals.done(p_token);
end $$;

drop function public.fm_decide(text, text, bigint, text, bigint, date, bigint[], boolean);
create function public.fm_decide(p_token text, p_kind text, p_meal bigint, p_reason text,
  p_to bigint default null, p_date date default null, p_foods bigint[] default '{}', p_ack boolean default false, p_cook uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); g int := m.place_id; r family_meals.rounds; why text := family_meals.clean(p_reason, 160);
  eat bigint; hits jsonb; begin
  perform family_meals.need_boss(p_token); perform family_meals.lock(); r := family_meals.round(g);
  if r.status <> 'open' then perform family_meals.fail('ALREADY_DECIDED'); end if;
  if p_kind is null or p_kind not in ('cook','swap','later','missing') then perform family_meals.fail('BAD_INPUT'); end if;
  if why = '' then perform family_meals.fail('NEED_REASON'); end if;
  if not exists (select 1 from family_meals.options where round_id = r.id and meal_id = p_meal) then perform family_meals.fail('GONE'); end if;
  if p_cook is not null and not exists (select 1 from family_meals.members where id = p_cook and place_id = g) then perform family_meals.fail('GONE'); end if;
  eat := case p_kind when 'cook' then p_meal when 'swap' then p_to end;
  if p_kind = 'swap' and (p_to is null or p_to = p_meal or not exists (select 1 from family_meals.meals where id = p_to and not archived))
    then perform family_meals.fail('BAD_INPUT'); end if;
  if eat is not null and not coalesce(p_ack, false) then
    hits := family_meals.allergy_hits(eat, g);
    if hits <> '[]' then return jsonb_build_object('error', 'ALLERGY', 'hits', hits); end if;
  end if;
  if p_kind = 'later' then
    if p_date is null or p_date <= family_meals.today(g) or p_date > family_meals.today(g) + 365 then perform family_meals.fail('BAD_DATE'); end if;
    insert into family_meals.plans (place_id, meal_id, day, reason) values (g, p_meal, p_date, why);
  elsif p_kind = 'missing' then
    perform family_meals.set_stock(array(select food_id from family_meals.meal_foods where meal_id = p_meal and food_id = any (p_foods)), g, 'finished');
    if family_meals.missing(p_meal, g) = 0 then perform family_meals.fail('NOTHING_MISSING'); end if;
    insert into family_meals.shopping (place_id, food_id, name, meal_id, added_by)
      select g, f.id, f.name, p_meal, m.id from family_meals.meal_foods mf join family_meals.foods f on f.id = mf.food_id
      where mf.meal_id = p_meal and family_meals.stocked(f.id, g) = 'finished'
        and not exists (select 1 from family_meals.shopping s where s.place_id = g and s.food_id = f.id and not s.bought) order by f.name;
    insert into family_meals.waiting (place_id, meal_id) values (g, p_meal) on conflict do nothing;
  end if;
  update family_meals.rounds set status = p_kind, meal_id = coalesce(eat, p_meal), from_meal_id = case when p_kind = 'swap' then p_meal end,
    move_to = case when p_kind = 'later' then p_date end, reason = why, decided_at = now(), cook_id = case when eat is not null then p_cook end where id = r.id;
  return family_meals.done(p_token);
end $$;

create function public.fm_cook(p_token text, p_member uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare g int := (family_meals.me(p_token)).place_id; r family_meals.rounds; begin
  perform family_meals.need_boss(p_token); perform family_meals.lock(); r := family_meals.round(g);
  if r.status not in ('cook','swap') or (p_member is not null and not exists (select 1 from family_meals.members where id = p_member and place_id = g))
    then perform family_meals.fail('GONE'); end if;
  update family_meals.rounds set cook_id = p_member where id = r.id;
  return family_meals.done(p_token);
end $$;

create or replace function public.fm_reopen(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r family_meals.rounds; begin
  perform family_meals.need_boss(p_token); perform family_meals.lock(); r := family_meals.round((family_meals.me(p_token)).place_id);
  if r.status in ('later','missing') then delete from family_meals.options where round_id = r.id and meal_id = r.meal_id; end if;
  perform family_meals.reopen(r.id);
  return family_meals.done(p_token);
end $$;

create or replace function public.fm_plan_remove(p_token text, p_id bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform family_meals.need_boss(p_token);
  delete from family_meals.plans where id = p_id and place_id = (family_meals.me(p_token)).place_id;
  return family_meals.done(p_token);
end $$;

-- ---------- kitchen and shopping, one per group ----------
create or replace function public.fm_food_set(p_token text, p_ids bigint[], p_status text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare g int := (family_meals.me(p_token)).place_id; begin
  perform family_meals.lock();
  if p_status is null or p_status not in ('available','low','finished') then perform family_meals.fail('BAD_INPUT'); end if;
  perform family_meals.set_stock(p_ids, g, p_status);
  if p_status = 'available' then update family_meals.shopping set bought = true where place_id = g and food_id = any (p_ids) and not bought; end if;
  return family_meals.done(p_token);
end $$;

create or replace function public.fm_food_save(p_token text, p_id bigint, p_name text, p_grp text, p_allergens text[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare n text := family_meals.clean(p_name, 40); g int := (family_meals.me(p_token)).place_id; i bigint; begin
  perform family_meals.lock();
  if p_id is not null then perform family_meals.need_mom(p_token); end if;   -- allergy tags matter
  if n = '' or p_grp is null or p_grp not in ('fruit','vegetable','meat_fish','grain','other') or coalesce(array_length(p_allergens, 1), 0) > 12
     or exists (select 1 from unnest(p_allergens) a where a !~ '^[a-z]{2,20}$') then perform family_meals.fail('BAD_INPUT'); end if;
  if exists (select 1 from family_meals.foods where lower(name) = lower(n) and id is distinct from p_id) then perform family_meals.fail('NAME_TAKEN'); end if;
  if p_id is null then
    if (select count(*) from family_meals.foods) >= 300 then perform family_meals.fail('TOO_MANY'); end if;
    insert into family_meals.foods (name, grp, allergens) values (n, p_grp, coalesce(p_allergens, '{}')) returning id into i;
    perform family_meals.set_stock(array[i], g, 'available');
  else update family_meals.foods set name = n, grp = p_grp, allergens = coalesce(p_allergens, '{}') where id = p_id; end if;
  return family_meals.done(p_token);
end $$;

create or replace function public.fm_shop_add(p_token text, p_name text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m family_meals.members := family_meals.me(p_token); n text := family_meals.clean(p_name, 60); f family_meals.foods; begin
  perform family_meals.lock();
  if n = '' then perform family_meals.fail('BAD_INPUT'); end if;
  if (select count(*) from family_meals.shopping where place_id = m.place_id) >= 200 then perform family_meals.fail('TOO_MANY'); end if;
  select * into f from family_meals.foods where lower(name) = lower(n);
  if not exists (select 1 from family_meals.shopping where place_id = m.place_id and not bought and (lower(name) = lower(n) or food_id = f.id)) then
    insert into family_meals.shopping (place_id, food_id, name, added_by) values (m.place_id, f.id, coalesce(f.name, n), m.id);
  end if;
  return family_meals.done(p_token);
end $$;

create or replace function public.fm_shop_check(p_token text, p_id bigint, p_bought boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s family_meals.shopping; g int := (family_meals.me(p_token)).place_id; begin
  perform family_meals.lock();
  update family_meals.shopping set bought = coalesce(p_bought, false) where id = p_id and place_id = g and bought is distinct from p_bought returning * into s;
  if s.food_id is not null then perform family_meals.set_stock(array[s.food_id], g, case when s.bought then 'available' else 'finished' end); end if;
  return family_meals.done(p_token);
end $$;

create or replace function public.fm_shop_remove(p_token text, p_id bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
declare g int := (family_meals.me(p_token)).place_id; begin   -- no id = clear everything already bought
  delete from family_meals.shopping where place_id = g and case when p_id is null then bought else id = p_id end;
  return family_meals.done(p_token);
end $$;

-- ---------- recipes ----------
drop function public.fm_meal_save(text, bigint, text, int, text, bigint[]);
create function public.fm_meal_save(p_token text, p_id bigint, p_name text, p_minutes int, p_art text, p_foods bigint[],
  p_steps text default null, p_notes text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare n text := family_meals.clean(p_name, 60); i bigint := p_id; begin   -- no steps or notes sent = keep what is there
  perform family_meals.need_mom(p_token); perform family_meals.lock();
  if n = '' or p_minutes is null or p_minutes not between 1 and 600 or p_art is null or p_art !~ '^[a-z]{2,20}$' then perform family_meals.fail('BAD_INPUT'); end if;
  if length(p_steps) > 4000 or length(p_notes) > 1000 then perform family_meals.fail('TOO_LONG'); end if;
  if coalesce(array_length(p_foods, 1), 0) not between 1 and 40 then perform family_meals.fail('NEED_FOODS'); end if;
  if exists (select 1 from family_meals.meals where lower(name) = lower(n) and not archived and id is distinct from p_id) then perform family_meals.fail('NAME_TAKEN'); end if;
  if i is null then
    if (select count(*) from family_meals.meals) >= 300 then perform family_meals.fail('TOO_MANY'); end if;
    insert into family_meals.meals (name, minutes, art, steps, notes) values (n, p_minutes, p_art, btrim(coalesce(p_steps, '')), btrim(coalesce(p_notes, ''))) returning id into i;
  else update family_meals.meals set name = n, minutes = p_minutes, art = p_art, steps = btrim(coalesce(p_steps, steps)), notes = btrim(coalesce(p_notes, notes)) where id = i;
    if not found then perform family_meals.fail('GONE'); end if; end if;
  delete from family_meals.meal_foods where meal_id = i;
  insert into family_meals.meal_foods select distinct i, x from unnest(p_foods) x join family_meals.foods f on f.id = x;
  return family_meals.done(p_token);
end $$;

-- ---------- permissions ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, n.nspname = 'public' phone from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'family_meals' or (n.nspname = 'public' and p.proname like 'fm\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.phone then execute format('grant execute on function %s to anon', f.sig); end if;
  end loop;
end $$;
