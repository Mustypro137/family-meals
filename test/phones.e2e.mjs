// Three phones, one family: join, vote, and all four of Mom's decisions, checked live on the other phones.
// Run: ./test/reset.sh && node test/phones.e2e.mjs [folder for screenshots]
import { createRequire } from 'node:module'; import assert from 'node:assert/strict';
const { chromium, devices } = createRequire('/')('playwright'); const { start, pool } = await import('./server.mjs');
const out = process.argv[2], srv = await start(), b = await chromium.launch(), errs = [];
const phone = async (dark, dev = 'iPhone 13') => { const c = await b.newContext({ ...devices[dev], colorScheme: dark ? 'dark' : 'light', timezoneId: 'Africa/Lagos' }); const p = await c.newPage(); p.setDefaultTimeout(6000);
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && !/400|fonts|INTERNET_DISCONNECTED/.test(m.text()) && errs.push(m.text())); return p; };
const shot = async (p, n) => { if (out) { await p.waitForTimeout(700); await p.screenshot({ path: `${out}/${n}.png` }); } };
const tap = (p, t, o = {}) => p.getByRole('button', { name: t, ...o }).first().click(), tab = (p, t) => p.getByRole('navigation').getByRole('button', { name: t }).click(), see = (p, t) => p.getByText(t).first().waitFor();
const pin = async (p, n) => { for (const d of n) await p.locator(`dialog [data-a=key][data-v="${d}"]`).click(); await p.locator('dialog [data-v=ok]').click(); };
const step = m => console.log('ok -', m);
const live = async (p, t) => { const s = Date.now(); await see(p, t); return Date.now() - s; };
try {
  const mom = await phone(), ada = await phone(true), tobi = await phone();
  await mom.goto(srv.url); await see(mom, 'Set up your family'); await shot(mom, '00-setup');
  await mom.fill('#su-key', 'test-setup'); await mom.fill('#su-fam', 'The Bellos'); await mom.fill('#su-name', 'Mama'); await mom.fill('#su-pin', '2468'); await tap(mom, 'Start our family');
  await see(mom, 'Invite the family'); const code = (await mom.locator('.code').textContent()).trim(); await shot(mom, '01-invite'); await tap(mom, 'Close'); await see(mom, 'What shall we eat?'); await shot(mom, '02-today-empty'); step('Mom sets up the family');
  await ada.goto(srv.url); await shot(ada, '03-join'); await ada.fill('#jn-code', 'WRONG-111111'); await tap(ada, 'Join my family'); await see(ada, 'not right'); await ada.fill('#jn-code', code.toLowerCase()); await tap(ada, 'Join my family');
  await see(ada, 'Who are you?'); await tap(ada, 'new here'); await ada.fill('#jn-name', 'Ada'); await ada.getByRole('radio', { name: 'pepper' }).click(); await shot(ada, '04-new'); await tap(ada, 'Join the family');
  await ada.locator('dialog h2', { hasText: 'Ada' }).waitFor(); await tap(ada, 'Peanuts'); await shot(ada, '05-allergies'); await tap(ada, 'Save');
  await tobi.goto(srv.url + '/#join-' + code); await tap(tobi, 'Join my family'); await tap(tobi, 'new here'); await tobi.fill('#jn-name', 'Tobi'); await tobi.getByRole('radio', { name: 'watermelon' }).click(); await tap(tobi, 'Join the family'); await tap(tobi, 'Shellfish'); await tap(tobi, 'Save'); await tobi.locator('dialog').waitFor({ state: 'hidden' }); step('two more phones join with the code');
  assert.equal(await ada.getByRole('button', { name: 'Decide' }).count(), 0); assert.equal(await ada.getByRole('button', { name: 'Post today' }).count(), 0);
  await tab(ada, 'Kitchen'); await see(ada, 'Your kitchen looks empty'); for (const g of ['fruit', 'vegetable', 'meat_fish', 'grain', 'other']) await ada.locator(`[data-a=fill][data-v=${g}]`).click();
  await tab(tobi, 'Kitchen'); await tobi.locator('.food.available').nth(50).waitFor(); await ada.locator('.food', { hasText: 'Eggs' }).click(); await ada.locator('.food', { hasText: 'Eggs' }).click(); await ada.locator('.food', { hasText: 'Tomatoes' }).click(); await ada.locator('.food', { hasText: 'Carrots' }).click(); await ada.locator('.food', { hasText: 'Carrots' }).click();
  await tobi.locator('.food.finished', { hasText: 'Eggs' }).waitFor(); await tobi.locator('.food.low', { hasText: 'Tomatoes' }).waitFor(); await tobi.evaluate(() => scrollTo(0, 420)); await shot(tobi, '06-kitchen'); step('kitchen is shared live');
  await tab(tobi, 'Choose'); await shot(tobi, '07-choose-empty'); await tap(tobi, 'Suggest a meal'); await tobi.locator('dialog .pickm', { hasText: 'Yam porridge' }).click(); await tap(tobi, 'Send my idea'); await see(tobi, 'Tobi’s idea');
  await tap(mom, 'Post today'); for (const m of ['Yam porridge', 'Noodles and fried egg', 'Jollof rice', 'Beef suya']) await mom.locator('dialog .pickm', { hasText: m }).click(); await mom.locator('dialog .pickm', { hasText: 'Akara' }).click(); await see(mom, 'Four meals at most'); await shot(mom, '08-pick'); await tap(mom, 'Post 4 meals');
  await tab(ada, 'Choose'); console.log('   posted meals reach Ada in', await live(ada, 'Vote for this'), 'ms'); assert.equal(await ada.locator('.card').count(), 4); await shot(ada, '09-choose'); step('Mom posts four meals, a fifth is refused');
  await ada.locator('.card', { hasText: 'Noodles' }).getByRole('button', { name: 'Vote' }).click(); await shot(ada, '10-vote'); await tap(ada, 'Yes, vote'); await see(ada, 'Your vote is in'); assert.equal(await ada.getByRole('button', { name: 'Vote for this' }).count(), 0);
  await tobi.locator('.card', { hasText: 'Beef suya' }).getByRole('button', { name: 'Vote' }).click(); await tap(tobi, 'Yes, vote'); await tab(tobi, 'Today'); await tab(ada, 'Today');
  await see(mom, 'It’s a tie'); await see(ada, 'Mom chooses'); await shot(ada, '11-tie'); step('one vote each, and a tie goes to Mom');
  await tap(mom, 'Decide', { exact: true }); assert.ok(await mom.locator('[data-a=kind][data-v=cook]').isDisabled()); await mom.locator('dialog .pickm', { hasText: 'Beef suya' }).click(); await see(mom, 'Allergy warning'); await shot(mom, '12-decide');
  await tap(mom, 'Cook it'); assert.ok(await mom.locator('[data-a=dyes]').isDisabled()); await shot(mom, '13-allergy'); await tap(mom, 'Back');
  // 1 missing food
  await mom.locator('dialog .pickm', { hasText: 'Noodles' }).click(); await tap(mom, 'Missing food'); await shot(mom, '14-missing'); await tap(mom, 'Add to shopping list'); console.log('   decision reaches Tobi in', await live(tobi, 'Waiting for food'), 'ms'); await shot(tobi, '15-today-missing');
  await tab(tobi, 'Shopping'); await tab(ada, 'Shopping'); await see(ada, 'Carrots'); await ada.fill('#shop-new', 'Birthday candles'); await tap(ada, 'Add', { exact: true }); await tobi.getByRole('checkbox', { name: /Birthday/ }).waitFor(); await tobi.getByRole('checkbox', { name: /Carrots/ }).click(); await ada.locator('[aria-checked=true]', { hasText: 'Carrots' }).waitFor(); await shot(ada, '16-shopping'); await ada.getByRole('checkbox', { name: /Eggs/ }).click();
  await tab(ada, 'Choose'); await see(ada, 'The food is here'); await see(mom, 'It’s a tie'); step('Missing food: list fills, and buying it brings the meal back');
  // 2 another day
  await tap(mom, 'Decide', { exact: true }); await mom.locator('dialog .pickm', { hasText: 'Beef suya' }).click(); await tap(mom, 'Another day'); await mom.locator('[data-a=ddate]').nth(2).click(); await tap(mom, 'special day'); await shot(mom, '17-later'); await tap(mom, 'Move to'); await tab(tobi, 'Today'); await see(tobi, 'Moved to'); await see(tobi, 'Let’s save it for a special day'); await see(tobi, 'Coming up'); await shot(tobi, '18-today-later'); step('Another day: moved to the date Mom picked');
  await tap(mom, 'Choose something for today'); await see(tobi, 'In the lead with 1 vote');
  // 3 swap
  await tap(mom, 'Decide', { exact: true }); await tap(mom, 'Swap'); assert.equal(await mom.locator('dialog .pickm').count(), 3); assert.equal(await mom.locator('dialog .pickm .lack', { hasText: 'Missing' }).count(), 0); await mom.locator('dialog .pickm').first().click(); await shot(mom, '19-swap'); await tap(mom, 'Swap to this'); await tab(ada, 'Today'); await see(ada, 'Mom swapped it'); await see(ada, 'Instead of Noodles'); await shot(ada, '20-today-swap'); step('Swap: three meals that match the kitchen');
  // 4 cook it, from a locked phone
  await tap(mom, 'You and your family'); await shot(mom, '21-family'); await tap(mom, 'Lock Mom'); await tap(mom, 'Change my mind'); await see(mom, 'Mom’s PIN'); await pin(mom, '1111'); await see(mom, 'not right'); await pin(mom, '2468'); await see(ada, 'In the lead');
  await tap(mom, 'Decide', { exact: true }); await tap(mom, 'Cook it'); await mom.fill('#d-why', 'Ada asked so nicely <3'); await mom.locator('[data-a=dyes]').click(); await see(ada, 'Mom said yes'); await see(ada, 'Ada asked so nicely <3'); await shot(ada, '22-today-cook-dark'); await shot(mom, '23-today-cook'); step('Cook it, after unlocking with the PIN');
  await ada.reload(); await see(ada, 'Mom said yes'); const mom2 = await phone(); await mom2.goto(srv.url + '/#join-' + code); await tap(mom2, 'Join my family'); await tap(mom2, 'Mama'); await pin(mom2, '2468'); await see(mom2, 'Mom said yes'); step('stays signed in; Mom can join from a second phone with her PIN');
  // meals are editable
  await tab(mom, 'Choose'); await tap(mom, 'See all 20'); await mom.locator('dialog .pickm', { hasText: 'Yam porridge' }).click(); await tap(mom, 'Edit this meal'); await mom.fill('#em-name', 'Auntie’s yam porridge'); await shot(mom, '24-edit-meal'); await tap(mom, 'Save meal'); await see(mom, 'Auntie’s yam porridge'); await tap(mom, 'Close'); await shot(mom, '25-choose-mom'); step('meals can be edited');
  // bad networks: offline shows a note and recovers; with live updates blocked, phones still catch up
  await ada.context().setOffline(true); await tab(ada, 'Kitchen'); await ada.locator('.food').first().click(); await see(ada, 'No connection. Showing'); await ada.context().setOffline(false); await ada.getByText('No connection. Showing').waitFor({ state: 'detached', timeout: 9000 });
  const slow = await phone(); await slow.routeWebSocket(/realtime/, w => w.close()); await slow.goto(srv.url + '/#join-' + code); await tap(slow, 'Join my family'); await tap(slow, 'Tobi'); await see(slow, 'Mom said yes'); await tap(mom, 'Change my mind'); console.log('   with live updates blocked, change arrives in', await live(slow, 'In the lead'), 'ms'); step('works through bad connections');
  // fits small and large phones
  for (const [w, t] of [[320, 'Today'], [360, 'Choose'], [320, 'Kitchen'], [320, 'Shopping'], [430, 'Kitchen']]) { await ada.setViewportSize({ width: w, height: 700 }); await tab(ada, t); assert.ok(await ada.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${t} at ${w}`); if (w === 320) await shot(ada, `26-small-${t}`); } step('no sideways scrolling from 320 to 430 px');
  assert.deepEqual(errs, []); step('no errors on any phone');
} catch (e) { console.log('FAILED', e.message.split('\n').slice(0, 6).join('\n'), errs); process.exitCode = 1; if (out) for (const [i, c] of b.contexts().entries()) await c.pages()[0]?.screenshot({ path: `${out}/fail-${i}.png` }); }
await b.close(); srv.stop();
