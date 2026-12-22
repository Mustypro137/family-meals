// Owner, Mom, helpers, recipes and the two groups. The last test updates an in-use first version. Run with its own FMDB name.
import { test, before, after } from 'node:test'; import assert from 'node:assert/strict'; import { execFileSync } from 'node:child_process';
import { rpc, pool, repool } from './server.mjs';
const reset = async (env = {}) => { await pool.end().catch(() => {}); execFileSync(import.meta.dirname + '/reset.sh', { stdio: 'ignore', env: { ...process.env, ...env } }); await repool(); };
const ok = async (f, a) => { const r = await rpc(f, a); assert.equal(r.status, 200, f + ' ' + JSON.stringify(r.body)); assert.ok(!r.body?.error, f + ' ' + r.body?.error); return r.body; };
const no = async (code, f, a) => { const r = await rpc(f, a); assert.equal(r.body?.error || r.body?.message, code, f); };
const T = {}; let code; const st = n => ok('fm_state', { p_token: T[n] }), id = (S, n) => S.members.find(m => m.name === n).id, meal = (S, n) => S.meals.find(m => m.name.startsWith(n)).id, food = (S, n) => S.foods.find(f => f.name === n).id;
const join = async n => { T[n] = (await ok('fm_join', { p_code: code, p_member: null, p_name: n, p_avatar: 'egg', p_pin: null })).token; };
const start = async () => { T.Me = (await ok('fm_setup', { p_setup: 'test-setup', p_family: 'Fam', p_tz: 'Africa/Lagos', p_name: 'Me', p_avatar: 'egg', p_pin: '2468' })).token; code = (await st('Me')).family.code; for (const n of ['Mother', 'Daddy', 'Blessing', 'Ada']) await join(n); };
const role = (by, S, n, r) => ({ p_token: T[by], p_id: id(S, n), p_role: r });
before(async () => { await reset(); await start(); }); after(() => pool.end());

test('the owner hands over to Mother, and she alone chooses her PIN', async () => {
  let S = await st('Me'); assert.ok(S.me.is_owner && S.me.is_mom && S.me.boss);
  await no('NEED_PIN', 'fm_role', role('Mother', S, 'Mother', 'mom')); await no('MOM_FIRST', 'fm_trip', { p_token: T.Me, p_members: [S.me.id] });
  await ok('fm_member_save', { p_token: T.Me, p_id: null, p_name: 'Baby', p_avatar: 'egg', p_allergies: [], p_dislikes: [] }); S = await st('Me'); await no('NO_PHONE', 'fm_role', role('Me', S, 'Baby', 'mom'));
  S = await ok('fm_role', role('Me', S, 'Mother', 'mom')); assert.ok(!S.me.is_mom && S.me.is_owner && !S.me.boss && S.me.open);
  assert.ok((await st('Mother')).me.new_pin); assert.equal((await st('Mother')).me.open, false);
  const j = { p_code: code, p_member: id(S, 'Mother'), p_name: null, p_avatar: null }; await no('CHOOSE_PIN', 'fm_join', { ...j, p_pin: null }); await no('CHOOSE_PIN', 'fm_join', { ...j, p_pin: '2468' });
  await no('GONE', 'fm_first_pin', { p_token: T.Ada, p_new: '1111' }); await no('GONE', 'fm_first_pin', { p_token: T.Me, p_new: '1111' });
  await no('PIN_SHAPE', 'fm_first_pin', { p_token: T.Mother, p_new: '12' }); S = await ok('fm_first_pin', { p_token: T.Mother, p_new: '1357' }); assert.ok(S.me.boss && S.me.open && !S.me.new_pin); await no('GONE', 'fm_first_pin', { p_token: T.Mother, p_new: '9999' });
  await no('BAD_PIN', 'fm_join', { ...j, p_pin: '2468' }); await ok('fm_join', { ...j, p_pin: '1357' });
  await no('BAD_PIN', 'fm_join', { ...j, p_member: id(S, 'Me'), p_pin: '1357' }); await ok('fm_join', { ...j, p_member: id(S, 'Me'), p_pin: '2468' });
});
test('at Home the owner manages people but cannot approve meals; Mother cannot change the owner', async () => {
  let S = await st('Mother'); const m = meal(S, 'Akara'); await no('MOM_ONLY', 'fm_options', { p_token: T.Me, p_meals: [m] }); await ok('fm_options', { p_token: T.Mother, p_meals: [m] });
  for (const [f, a] of [['fm_decide', { p_kind: 'cook', p_meal: m, p_reason: 'x' }], ['fm_reopen', {}], ['fm_cook', { p_member: null }], ['fm_plan_remove', { p_id: 1 }]]) await no('MOM_ONLY', f, { p_token: T.Me, ...a });
  await ok('fm_vote', { p_token: T.Me, p_meal: m }); await no('OWNER_ONLY', 'fm_role', role('Mother', S, 'Ada', 'mom')); await no('OWNER_ONLY', 'fm_trip', { p_token: T.Mother, p_members: [] }); await no('OWNER_ONLY', 'fm_pin_reset', { p_token: T.Mother });
  await no('HAS_PIN', 'fm_role', role('Mother', S, 'Me', 'helper')); await ok('fm_member_remove', { p_token: T.Mother, p_id: id(S, 'Me') }); await st('Me');
});
test('a helper cooks but does not vote, and sees the recipe', async () => {
  let S = await st('Mother'); const m = S.options[0].meal_id; await ok('fm_vote', { p_token: T.Blessing, p_meal: m });
  await no('NEED_PIN', 'fm_role', role('Ada', S, 'Blessing', 'helper')); S = await ok('fm_role', role('Mother', S, 'Blessing', 'helper')); assert.equal(S.votes.length, 1);
  await no('HELPER', 'fm_vote', { p_token: T.Blessing, p_meal: m }); await no('HELPER', 'fm_suggest', { p_token: T.Blessing, p_meal: m });
  await ok('fm_decide', { p_token: T.Mother, p_kind: 'cook', p_meal: m, p_reason: 'Yum', p_cook: id(S, 'Blessing') }); S = await st('Blessing'); assert.equal(S.round.cook_id, S.me.id); assert.equal(S.family.code, null);
  assert.ok(S.meals.every(x => x.steps.split('\n').length >= 4)); await no('NEED_PIN', 'fm_cook', { p_token: T.Blessing, p_member: null }); S = await ok('fm_cook', { p_token: T.Mother, p_member: id(S, 'Ada') }); assert.equal(S.round.cook_id, id(S, 'Ada'));
  await ok('fm_food_set', { p_token: T.Blessing, p_ids: [1], p_status: 'low' });
});
test('recipes: Mother and the owner write them, and an older app version cannot wipe them', async () => {
  let S = await st('Mother'); const x = S.meals.find(m => m.name.startsWith('Akara')), a = { p_id: x.id, p_name: x.name, p_minutes: x.minutes, p_art: x.art, p_foods: x.foods };
  await no('NEED_PIN', 'fm_meal_save', { p_token: T.Blessing, ...a, p_steps: 'x' }); await no('TOO_LONG', 'fm_meal_save', { p_token: T.Mother, ...a, p_steps: 'x'.repeat(4001) });
  await ok('fm_meal_save', { p_token: T.Mother, ...a, p_steps: 'One\nTwo', p_notes: 'Less pepper' }); S = await ok('fm_meal_save', { p_token: T.Me, ...a }); const y = S.meals.find(m => m.id === x.id); assert.equal(y.steps, 'One\nTwo'); assert.equal(y.notes, 'Less pepper');
});
test('a trip has its own meals, kitchen, shopping and decider; allergies stay with their group', async () => {
  let S = await st('Me'); const m = meal(S, 'Beef suya'), peanut = n => ({ p_token: T.Me, p_id: id(S, n), p_name: n, p_avatar: 'egg', p_allergies: ['a:peanut'], p_dislikes: [] });
  await no('MOM_HOME', 'fm_trip', { p_token: T.Me, p_members: [id(S, 'Mother')] }); await no('OWNER_ONLY', 'fm_trip', { p_token: T.Mother, p_members: [] }); await no('NEED_PIN', 'fm_trip', { p_token: T.Daddy, p_members: [] });
  await ok('fm_member_save', peanut('Ada')); S = await ok('fm_trip', { p_token: T.Me, p_members: [id(S, 'Daddy')] }); assert.ok(S.me.boss); assert.equal(S.round.status, 'open'); assert.equal(S.options.length, 0); assert.ok(S.foods.every(f => f.status === 'finished'));
  assert.equal((await st('Daddy')).me.place, 2); assert.equal((await st('Mother')).round.status, 'cook'); assert.equal((await st('Mother')).foods.find(f => f.id === 1).status, 'low');
  await no('MOM_HOME', 'fm_role', role('Me', S, 'Daddy', 'mom')); await no('MOM_HOME', 'fm_role', role('Me', S, 'Me', 'mom'));
  await ok('fm_options', { p_token: T.Me, p_meals: [m] }); await ok('fm_vote', { p_token: T.Daddy, p_meal: m }); await no('GONE', 'fm_decide', { p_token: T.Me, p_kind: 'cook', p_meal: m, p_reason: 'x', p_cook: id(S, 'Ada') });
  S = await ok('fm_decide', { p_token: T.Me, p_kind: 'missing', p_meal: m, p_reason: 'x' }); assert.ok(S.shopping.length > 3); const h = await st('Mother'); assert.equal(h.shopping.length, 0); assert.deepEqual(h.waiting, []);
  await ok('fm_shop_check', { p_token: T.Ada, p_id: S.shopping[0].id, p_bought: true }); await ok('fm_shop_remove', { p_token: T.Ada, p_id: S.shopping[1].id }); const n = await st('Me'); assert.equal(n.shopping.length, S.shopping.length); assert.ok(!n.shopping.some(s => s.bought));
  await ok('fm_food_set', { p_token: T.Daddy, p_ids: S.foods.map(f => f.id), p_status: 'available' }); S = await st('Me'); assert.equal(S.options[0].source, 'back');
  S = await ok('fm_decide', { p_token: T.Me, p_kind: 'cook', p_meal: m, p_reason: 'x', p_cook: S.me.id }); assert.equal(S.round.status, 'cook'); // Ada's peanut allergy is at Home
  await ok('fm_member_save', peanut('Daddy')); await ok('fm_reopen', { p_token: T.Me }); await no('ALLERGY', 'fm_decide', { p_token: T.Me, p_kind: 'cook', p_meal: m, p_reason: 'x' });
  await ok('fm_vote', { p_token: T.Daddy, p_meal: m }).catch(() => {}); S = await ok('fm_trip', { p_token: T.Me, p_members: [] }); assert.equal(S.me.place, 1); assert.ok(!S.me.boss); assert.equal((await st('Daddy')).me.place, 1); assert.equal(S.round.status, 'cook');
  assert.equal((await pool.query('select count(*)::int n from family_meals.votes v join family_meals.rounds r on r.id=v.round_id where r.place_id=2')).rows[0].n, 0);
});
test('a forgotten PIN and changing Mom', async () => {
  let S = await st('Me'); await ok('fm_pin_reset', { p_token: T.Me }); assert.ok((await st('Mother')).me.new_pin); await no('NEED_PIN', 'fm_options', { p_token: T.Mother, p_meals: [] }); await ok('fm_first_pin', { p_token: T.Mother, p_new: '8642' });
  await ok('fm_role', role('Me', S, 'Me', 'mom')); S = await st('Mother'); assert.ok(!S.me.is_mom && !S.me.open && !S.me.new_pin); await no('NEED_PIN', 'fm_new_code', { p_token: T.Mother });
  await ok('fm_lock', { p_token: T.Me }); await ok('fm_unlock', { p_token: T.Me, p_pin: '2468' }); await ok('fm_reopen', { p_token: T.Me });
});
test('phones still cannot reach tables or inner functions', async () => {
  const c = await pool.connect(); for (const q of ['select * from family_meals.stock', 'select * from family_meals.places', 'select family_meals.set_stock(array[1]::bigint[],1,\'low\')', 'select family_meals.step_out(null)']) { await c.query('begin'); await c.query('set local role anon'); await assert.rejects(c.query(q), /permission denied/); await c.query('rollback'); } c.release();
  assert.equal((await pool.query("select count(*)::int n from pg_tables where schemaname='family_meals' and not rowsecurity")).rows[0].n, 0);
});
test('updating the first version keeps everything in use', async () => {
  await reset({ OLD: '1' }); await start(); let S = await st('Me'); const four = S.meals.slice(0, 4).map(m => m.id), day = new Date(Date.parse(S.today) + 1728e5).toISOString().slice(0, 10);
  await ok('fm_food_set', { p_token: T.Ada, p_ids: S.foods.slice(0, 11).map(f => f.id), p_status: 'available' }); await ok('fm_food_set', { p_token: T.Ada, p_ids: [S.foods[3].id], p_status: 'low' }); await ok('fm_shop_add', { p_token: T.Ada, p_name: 'Candles' });
  await ok('fm_options', { p_token: T.Me, p_meals: four }); await ok('fm_decide', { p_token: T.Me, p_kind: 'later', p_meal: four[0], p_reason: 'x', p_date: day }); await ok('fm_reopen', { p_token: T.Me }); await ok('fm_vote', { p_token: T.Ada, p_meal: four[1] }); await ok('fm_suggest', { p_token: T.Daddy, p_meal: S.meals[6].id });
  const old = await st('Me'); await pool.end(); for (const f of ['002_roles_groups_recipes', '003_recipe_drafts']) execFileSync('psql', ['-h', '/var/tmp/fmpg', '-p', '5499', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-1', '-d', process.env.FMDB, '-f', `${import.meta.dirname}/../supabase/${f}.sql`]); await repool();
  const now = await st('Me'), pick = (a, b) => Array.isArray(a) ? b.map((x, i) => pick(a[i] ?? {}, x)) : a && typeof a === 'object' && b && typeof b === 'object' ? Object.fromEntries(Object.keys(a).map(k => [k, pick(a[k], b[k])])) : b;
  assert.deepEqual(pick(old, now), old); assert.ok(now.me.is_owner && now.me.is_mom && now.me.boss && now.me.open);
  await ok('fm_lock', { p_token: T.Me }); await no('BAD_PIN', 'fm_unlock', { p_token: T.Me, p_pin: '1111' }); await ok('fm_unlock', { p_token: T.Me, p_pin: '2468' });
});
