import { test, before, after, beforeEach } from 'node:test'; import assert from 'node:assert/strict'; import { execFileSync } from 'node:child_process';
import { rpc, pool, repool } from './server.mjs';
const reset = () => execFileSync(import.meta.dirname + '/reset.sh', { stdio: 'ignore' });
const ok = async (f, a) => { const r = await rpc(f, a); assert.equal(r.status, 200, f + ' ' + JSON.stringify(r.body)); assert.ok(!r.body?.error, f + ' ' + r.body?.error); return r.body; };
const no = async (code, f, a) => { const r = await rpc(f, a); assert.equal(r.body?.error || r.body?.message, code); };
let mom, ada, tobi, code, S; const sql = (q, a) => pool.query(q, a);
const meal = n => S.meals.find(m => m.name.startsWith(n)).id, food = n => S.foods.find(f => f.name === n).id;
const stock = async () => { S = await ok('fm_food_set', { p_token: mom, p_ids: S.foods.map(f => f.id), p_status: 'available' }); };
const decide = (kind, m, x = {}) => ({ p_token: mom, p_kind: kind, p_meal: m, p_reason: 'Because I love you', ...x });
beforeEach(async () => {
  await pool.end().catch(() => {}); reset(); await repool().catch(() => {});
  mom = (await ok('fm_setup', { p_setup: 'test-setup', p_family: 'The Bellos', p_tz: 'Africa/Lagos', p_name: 'Mama', p_avatar: 'tomato', p_pin: '2468' })).token;
  S = await ok('fm_state', { p_token: mom }); code = S.family.code;
  ada = (await ok('fm_join', { p_code: code.toLowerCase().replace('-', ' '), p_member: null, p_name: 'Ada', p_avatar: 'pepper', p_pin: null })).token;
  tobi = (await ok('fm_join', { p_code: code, p_member: null, p_name: 'Tobi', p_avatar: 'egg', p_pin: null })).token;
  S = await ok('fm_state', { p_token: mom });
});
after(() => pool.end());

test('starts with 20 meals and nobody can read tables directly', async () => {
  assert.equal(S.meals.length, 20); assert.equal(S.members.length, 3);
  const c = await pool.connect();
  for (const q of ['select * from family_meals.members', 'select family_meals.new_session(null,true)', "select family_meals.reopen(1)"]) {
    await c.query('begin'); await c.query('set local role anon'); await assert.rejects(c.query(q), /permission denied/); await c.query('rollback'); }
  c.release();
});
test('setup works once, wrong code and tokens are refused, guesses are limited', async () => {
  await no('ALREADY_SET_UP', 'fm_setup', { p_setup: 'test-setup', p_family: 'X', p_tz: 'UTC', p_name: 'X', p_avatar: 'egg', p_pin: '1111' });
  await no('SIGNED_OUT', 'fm_state', { p_token: 'nope' }); await no('SIGNED_OUT', 'fm_state', { p_token: null });
  for (let i = 0; i < 30; i++) await no('BAD_CODE', 'fm_look', { p_code: 'SUYA-' + i });
  await no('CODE_WAIT', 'fm_look', { p_code: code });
});
test('only Mom with her PIN can do Mom things', async () => {
  const m = meal('Jollof rice'); await ok('fm_options', { p_token: mom, p_meals: [m] });
  for (const [f, a] of [['fm_options', { p_meals: [m] }], ['fm_decide', { p_kind: 'cook', p_meal: m, p_reason: 'x' }], ['fm_reopen', {}], ['fm_new_code', {}],
    ['fm_meal_save', { p_id: null, p_name: 'x', p_minutes: 5, p_art: 'egusi', p_foods: [1] }], ['fm_meal_remove', { p_id: m }], ['fm_member_remove', { p_id: S.me.id }], ['fm_plan_remove', { p_id: 1 }], ['fm_food_remove', { p_id: 1 }], ['fm_new_pin', { p_old: '2468', p_new: '1111' }]])
    await no('NEED_PIN', f, { p_token: ada, ...a });
  await no('MOM_ONLY', 'fm_unlock', { p_token: ada, p_pin: '2468' });
  assert.equal((await ok('fm_state', { p_token: ada })).family.code, null);
  await ok('fm_lock', { p_token: mom }); await no('NEED_PIN', 'fm_decide', decide('cook', m));
  await ok('fm_unlock', { p_token: mom, p_pin: '2468' }); await ok('fm_decide', decide('cook', m));
});
test('Mom on a new phone needs the PIN, and wrong PINs lock out', async () => {
  const j = { p_code: code, p_member: S.me.id, p_name: null, p_avatar: null };
  for (let i = 0; i < 5; i++) await no('BAD_PIN', 'fm_join', { ...j, p_pin: '000' + i });
  await no('PIN_WAIT', 'fm_join', { ...j, p_pin: '2468' });
  await sql("update family_meals.attempts set at = now() - interval '20 minutes'"); await ok('fm_join', { ...j, p_pin: '2468' });
});
test('four options at most, one vote each, removing a meal frees its votes', async () => {
  const ids = S.meals.slice(0, 5).map(m => m.id);
  await no('MAX_FOUR', 'fm_options', { p_token: mom, p_meals: ids });
  await ok('fm_options', { p_token: mom, p_meals: ids.slice(0, 4) });
  await no('GONE', 'fm_vote', { p_token: ada, p_meal: ids[4] }); await ok('fm_vote', { p_token: ada, p_meal: ids[0] });
  await no('ALREADY_VOTED', 'fm_vote', { p_token: ada, p_meal: ids[1] }); await no('MOM_DECIDES', 'fm_vote', { p_token: mom, p_meal: ids[1] });
  const both = await Promise.all([1, 2].map(i => rpc('fm_vote', { p_token: tobi, p_meal: ids[i] }))); assert.deepEqual(both.map(r => r.status).sort(), [200, 400]);
  S = await ok('fm_options', { p_token: mom, p_meals: ids.slice(1, 3) }); assert.equal(S.votes.length, 1);
  await ok('fm_vote', { p_token: ada, p_meal: ids[1] });
});
test('each member has one idea at a time, and it leaves the list when posted', async () => {
  const [a, b] = S.meals.map(m => m.id);
  await ok('fm_suggest', { p_token: ada, p_meal: a }); S = await ok('fm_suggest', { p_token: ada, p_meal: b });
  assert.deepEqual(S.ideas.map(i => i.meal_id), [b]);
  S = await ok('fm_options', { p_token: mom, p_meals: [b] }); assert.equal(S.ideas.length, 0);
  await no('ALREADY_OPTION', 'fm_suggest', { p_token: ada, p_meal: b });
});
test('cook it: needs a reason, warns about allergies first, then everyone sees it', async () => {
  const m = meal('Egusi'), t = (await ok('fm_state', { p_token: tobi })).me.id;
  await ok('fm_member_save', { p_token: tobi, p_id: t, p_name: 'Tobi', p_avatar: 'egg', p_allergies: ['a:shellfish', 'f:' + food('Stockfish')], p_dislikes: [] });
  await no('NEED_PIN', 'fm_member_save', { p_token: ada, p_id: t, p_name: 'Tobi', p_avatar: 'egg', p_allergies: [], p_dislikes: [] });
  await ok('fm_options', { p_token: mom, p_meals: [m] });
  await no('NEED_REASON', 'fm_decide', decide('cook', m, { p_reason: '  ' }));
  const r = await rpc('fm_decide', decide('cook', m)); assert.equal(r.body.error, 'ALLERGY'); assert.deepEqual(r.body.hits, [{ member_id: t, foods: ['Crayfish', 'Stockfish'] }]);
  assert.equal((await ok('fm_state', { p_token: ada })).round.status, 'open');
  await ok('fm_decide', decide('cook', m, { p_ack: true }));
  S = await ok('fm_state', { p_token: ada }); assert.equal(S.round.status, 'cook'); assert.equal(S.round.reason, 'Because I love you');
  await no('ALREADY_DECIDED', 'fm_vote', { p_token: ada, p_meal: m });
});
test('swap checks allergies on the new meal', async () => {
  const a = meal('Jollof rice'), b = meal('Beef suya'), me = S.members.find(m => m.name === 'Ada').id;
  await ok('fm_member_save', { p_token: mom, p_id: me, p_name: 'Ada', p_avatar: 'pepper', p_allergies: ['a:peanut'], p_dislikes: [] });
  await ok('fm_options', { p_token: mom, p_meals: [a] });
  await no('BAD_INPUT', 'fm_decide', decide('swap', a, { p_to: a })); await no('ALLERGY', 'fm_decide', decide('swap', a, { p_to: b }));
  S = await ok('fm_decide', decide('swap', a, { p_to: meal('Akara') })); assert.equal(S.round.from_meal_id, a); assert.equal(S.round.meal_id, meal('Akara'));
});
test('another day: needs a future date, comes back as a choice on that date', async () => {
  const m = meal('Moi moi'), other = meal('Yam porridge'); await ok('fm_options', { p_token: mom, p_meals: [m, other] }); await ok('fm_vote', { p_token: ada, p_meal: m });
  await no('BAD_DATE', 'fm_decide', decide('later', m, { p_date: S.today })); await no('BAD_DATE', 'fm_decide', decide('later', m));
  const d = new Date(Date.parse(S.today) + 864e5).toISOString().slice(0, 10);
  S = await ok('fm_decide', decide('later', m, { p_date: d })); assert.equal(S.round.move_to, d); assert.equal(S.plans[0].day, d);
  S = await ok('fm_reopen', { p_token: mom }); assert.equal(S.round.status, 'open'); assert.deepEqual(S.options.map(o => o.meal_id), [other]); assert.equal(S.votes.length, 0); assert.equal(S.plans.length, 1);
  await sql('update family_meals.rounds set day = day - 1'); await sql('update family_meals.plans set day = day - 1');
  S = await ok('fm_state', { p_token: ada }); assert.deepEqual(S.options, [{ meal_id: m, source: 'planned' }]); assert.equal(S.plans.length, 0);
});
test('missing food: fills the list, and buying it all brings the meal back', async () => {
  await stock(); const m = meal('Noodles'); await ok('fm_options', { p_token: mom, p_meals: [m] }); await ok('fm_vote', { p_token: ada, p_meal: m });
  await no('NOTHING_MISSING', 'fm_decide', decide('missing', m));
  await ok('fm_food_set', { p_token: ada, p_ids: [food('Eggs')], p_status: 'finished' });
  S = await ok('fm_decide', decide('missing', m, { p_foods: [food('Carrots'), food('Beef')] }));
  assert.deepEqual(S.shopping.map(s => s.name), ['Carrots', 'Eggs']); assert.equal(S.round.status, 'missing'); assert.deepEqual(S.waiting, [m]);
  assert.equal(S.foods.find(f => f.name === 'Beef').status, 'available');
  S = await ok('fm_shop_check', { p_token: tobi, p_id: S.shopping[0].id, p_bought: true }); assert.equal(S.round.status, 'missing');
  S = await ok('fm_shop_check', { p_token: ada, p_id: S.shopping[1].id, p_bought: true });
  assert.equal(S.round.status, 'open'); assert.deepEqual(S.options, [{ meal_id: m, source: 'back' }]); assert.equal(S.votes.length, 1); assert.equal(S.waiting.length, 0);
  S = await ok('fm_decide', decide('cook', m)); assert.equal(S.round.status, 'cook');
});
test('bought food waits for room when four meals are already posted', async () => {
  await stock(); const m = meal('Noodles'), four = S.meals.filter(x => x.id !== m).slice(0, 4).map(x => x.id);
  await ok('fm_options', { p_token: mom, p_meals: [m] }); S = await ok('fm_decide', decide('missing', m, { p_foods: [food('Eggs')] }));
  await ok('fm_reopen', { p_token: mom }); await ok('fm_options', { p_token: mom, p_meals: four });
  S = await ok('fm_food_set', { p_token: ada, p_ids: [food('Eggs')], p_status: 'available' });
  assert.equal(S.options.length, 4); assert.deepEqual(S.waiting, [m]); assert.ok(S.shopping[0].bought);
  S = await ok('fm_options', { p_token: mom, p_meals: four.slice(0, 3) }); assert.ok(S.options.some(o => o.meal_id === m && o.source === 'back'));
});
test('meals and foods are editable, foods in use are protected', async () => {
  S = await ok('fm_meal_save', { p_token: mom, p_id: null, p_name: 'Dodo pizza', p_minutes: 40, p_art: 'beans', p_foods: [food('Plantain'), food('Tomatoes')] }); assert.equal(S.meals.length, 21);
  await no('NAME_TAKEN', 'fm_meal_save', { p_token: mom, p_id: null, p_name: 'dodo PIZZA', p_minutes: 40, p_art: 'beans', p_foods: [1] });
  await no('NEED_FOODS', 'fm_meal_save', { p_token: mom, p_id: null, p_name: 'Air', p_minutes: 4, p_art: 'beans', p_foods: [] });
  await no('IN_USE', 'fm_food_remove', { p_token: mom, p_id: food('Rice') });
  S = await ok('fm_food_save', { p_token: ada, p_id: null, p_name: 'Mango', p_grp: 'fruit', p_allergens: [] }); S = await ok('fm_food_remove', { p_token: mom, p_id: food('Mango') });
  S = await ok('fm_meal_remove', { p_token: mom, p_id: meal('Dodo') }); assert.ok(S.meals.find(m => m.name === 'Dodo pizza').archived);
});
test('removing a member signs their phone out; Mom cannot be removed', async () => {
  await ok('fm_member_remove', { p_token: mom, p_id: S.members.find(m => m.name === 'Tobi').id }); await no('SIGNED_OUT', 'fm_state', { p_token: tobi });
  S = await ok('fm_member_remove', { p_token: mom, p_id: S.me.id }); assert.equal(S.members.length, 2);
});
