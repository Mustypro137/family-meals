import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { dish, avatar, DISHES, AVATARS } from './art.js';

// ---------- small tools ----------
const $ = s => document.querySelector(s), app = $('#app'), sheetEl = $('#sheet'), toastEl = $('#toast');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const store = { get token() { try { return localStorage.fmToken || mem; } catch { return mem; } }, set token(v) { mem = v; try { v ? localStorage.fmToken = v : delete localStorage.fmToken; } catch { } } }; let mem = null;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, and = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
const day = (d, o = { weekday: 'long', day: 'numeric', month: 'long' }) => new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'UTC' }).format(new Date(d + 'T12:00:00Z'));
const plus = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const TICK = '<span class="box"><svg viewBox="0 0 24 24"><path d="M5 12.5l5 5L19 7"/></svg></span>', X = '<svg viewBox="0 0 20 20"><path d="M3 3l14 14M17 3L3 17"/></svg>';

const ERR = {
  BAD_CODE: 'That family code is not right. Check it and try again.', CODE_WAIT: 'Too many tries. Please wait 15 minutes.', BAD_PIN: 'That PIN is not right.', PIN_DIFF: 'Those two PINs are different. Try again.', CHOOSE_PIN: 'Choose the PIN first, on the phone that is already signed in.', PIN_WAIT: 'Too many wrong PINs. Please wait 15 minutes.',
  PIN_SHAPE: 'Use 4 to 6 numbers for the PIN.', BAD_SETUP: 'That setup key is not right.', ALREADY_SET_UP: 'This family is already set up. Join with the family code.', NAME_TAKEN: 'That name is already used.', FULL_HOUSE: 'The family is full (20 people).',
  NEED_PIN: 'Unlock with your PIN first.', MOM_ONLY: 'Only % can do that.', OWNER_ONLY: 'Only the owner can do that.', HELPER: 'Helpers don’t vote or suggest meals.', ALREADY_DECIDED: '% has already decided for today.', ALREADY_VOTED: 'You have already voted today.', ALREADY_OPTION: 'That meal is already a choice. Vote for it!',
  GONE: 'That is no longer there.', MAX_FOUR: 'Four meals at most.', NEED_REASON: 'Add a short, kind reason.', BAD_DATE: 'Pick a day after today.', NOTHING_MISSING: 'Tick at least one food that is missing.', NEED_FOODS: 'Pick at least one ingredient.',
  IN_USE: 'A meal or someone’s allergy uses this food, so it stays.', TOO_MANY: 'The list is full.', BAD_INPUT: 'Please fill in everything.', MOM_DECIDES: 'You decide, so you don’t vote.', HAS_PIN: 'Mom and the owner can’t be helpers.', NO_PHONE: 'They need to open the app on their own phone first.', MOM_HOME: 'Mom stays at Home. Bring them home first, or choose another Mom.', MOM_FIRST: 'First choose who is Mom at Home.', TOO_LONG: 'That recipe is too long. Make it a little shorter.', OFFLINE: 'No connection. Please try again.', SIGNED_OUT: 'This phone was signed out. Join again with the family code.',
};
const ALLERGENS = { peanut: 'Peanuts', nuts: 'Tree nuts', fish: 'Fish', shellfish: 'Shellfish and crayfish', egg: 'Eggs', milk: 'Milk', wheat: 'Wheat', soy: 'Soy', sesame: 'Sesame' };
const GROUPS = { fruit: 'Fruits', vegetable: 'Vegetables', meat_fish: 'Meat and fish', grain: 'Grains', other: 'Other' };
const NEXT = { finished: 'available', available: 'low', low: 'finished' }, SAY = { available: 'Available', low: 'Running low', finished: 'Finished' };
const WHY = {
  cook: ['Everything is fresh and ready.', 'You all chose so well.', 'I feel like cooking this one for you.'],
  swap: ['We already have what we need for this one.', 'The other one takes too long today.', 'We had that not long ago, so let’s change it up.'],
  later: ['I want to cook it properly, with enough time.', 'Let’s save it for a special day.', 'I am a little tired today, my loves.'],
  missing: ['We need a few things first, then I will make it.', 'It will taste better with everything in it.', 'Help me shop and we will have it soon.'],
};
const say = c => ERR[c]?.replace('%', S ? N() : 'Mom');
const KIND = { cook: 'Cook it', swap: 'Swap', later: 'Another day', missing: 'Missing food' };

// ---------- talking to the server ----------
async function call(fn, args = {}) {
  let r, b;
  try { r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: SUPABASE_KEY, 'content-type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(15000) }); b = await r.text(); b = b ? JSON.parse(b) : null; }
  catch { throw { code: 'OFFLINE' }; }
  if (!r.ok) throw { code: ERR[b?.message] ? b.message : 'OFFLINE' };
  if (b?.error) throw { code: b.error, hits: b.hits };
  return b;
}
let S = null, ui = { tab: 'today', join: null, sheet: null, edit: false }, busy = 0, online = true, queue = Promise.resolve();
function take(s) { // new shared state has arrived
  const old = S; S = s; online = true;
  const same = old && old.me.place === s.me.place;
  if (old && !same) toast(s.me.place === 1 ? 'Welcome back home!' : `You are in the ${place()} group now.`);
  if (same && old.round.decided_at !== s.round.decided_at && s.round.status !== 'open' && !s.me.boss) toast(`${N()} decided: ${KIND[s.round.status]}`);
  if (same && s.round.cook_id === s.me.id && old.round.cook_id !== s.me.id && !s.me.boss) toast(`You are cooking today: ${meal(s.round.meal_id).name}`);
  if (same && old.round.status === 'open' && s.round.status === 'open' && s.options.some(o => o.source === 'back' && !old.options.some(x => x.meal_id === o.meal_id && x.source === 'back'))) toast(`The food for ${meal(s.options.find(o => o.source === 'back').meal_id).name} is here!`);
  live(); render(); if (s.me.new_pin && !old?.me.new_pin) firstPin();
}
async function refresh() {
  if (!store.token || busy) return;
  let s; try { s = await call('fm_state', { p_token: store.token }); } catch (e) { return failed(e); }
  if (!busy) take(s);
}
function failed(e) {
  if (e.code === 'SIGNED_OUT') { signOut(); ui.join.err = ERR.SIGNED_OUT; render(); }
  else if (e.code === 'OFFLINE') { online = false; if (S) render(); }
}
// One write at a time, in the order they were tapped. `now` shows the change straight away.
function send(fn, args = {}, now) {
  busy++; if (now) { S = structuredClone(S); now(S); render(); }
  const job = queue.then(() => call(fn, { p_token: store.token, ...args }));
  queue = job.catch(() => { });
  return job.then(s => { busy--; if (!busy) take(s); return s; }, e => { busy--; if (e.code === 'SIGNED_OUT') failed(e); else if (!busy) refresh(); throw e; });
}
const tell = e => { if (!e.code) console.error(e); toast(say(e.code) || 'Something went wrong. Please try again.'); };
const quick = (...a) => send(...a).catch(tell);

// Live updates: the server sends an empty "changed" message and each phone fetches what it may see.
let ws, wsUp = false, tries = 0, soon;
function live() {
  if (ws || !S) return; const topic = 'realtime:' + S.family.channel; let beat, ref = 1;
  try { ws = new WebSocket(`${SUPABASE_URL.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(SUPABASE_KEY)}&vsn=1.0.0`); } catch { return; }
  const me = ws, put = (t, event, payload) => me.readyState === 1 && me.send(JSON.stringify({ topic: t, event, payload, ref: String(ref++) }));
  me.onopen = () => { put(topic, 'phx_join', { config: { broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [], private: false } }); beat = setInterval(() => put('phoenix', 'heartbeat', {}), 25000); };
  me.onmessage = m => { const d = JSON.parse(m.data); if (d.topic !== topic) return;
    if (d.event === 'phx_reply' && d.payload?.status === 'ok') { if (!wsUp) { wsUp = true; tries = 0; refresh(); } }
    else if (d.event === 'broadcast') { clearTimeout(soon); soon = setTimeout(refresh, 120); } else if (d.event === 'phx_error' || d.event === 'phx_close') me.close(); };
  me.onclose = () => { clearInterval(beat); wsUp = false; ws = null; if (S) setTimeout(live, Math.min(30000, 1000 * 2 ** tries++)); };
}
let last = 0; setInterval(() => { if (document.visibilityState === 'visible' && S && Date.now() - last > (wsUp ? 30000 : 4000)) { last = Date.now(); refresh(); } }, 1000);
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && refresh()); addEventListener('online', refresh);

// ---------- facts about meals ----------
const meal = id => S.meals.find(m => m.id === id), food = id => S.foods.find(f => f.id === id), member = id => S.members.find(m => m.id === id), me = () => member(S.me.id);
// Only people in my group count: Home is decided by Mom, a trip by the owner.
const here = () => S.members.filter(m => m.place === S.me.place), boss = () => S.members.find(m => S.me.place === 1 ? m.is_mom : m.is_owner), N = () => S.me.place === 1 ? 'Mom' : boss().name, place = (id = S.me.place) => S.places.find(p => p.id === id).name, runs = () => S.me.is_mom || S.me.is_owner;
const menu = () => S.meals.filter(m => !m.archived), foodsOf = m => m.foods.map(food).filter(Boolean), missing = m => foodsOf(m).filter(f => f.status === 'finished');
const hits = m => here().map(p => ({ p, foods: foodsOf(m).filter(f => p.allergies.includes('f:' + f.id) || f.allergens.some(a => p.allergies.includes('a:' + a))) })).filter(h => h.foods.length);
const hates = m => here().filter(p => p.dislikes.includes('m:' + m.id) || foodsOf(m).some(f => p.dislikes.includes('f:' + f.id)));
const votesFor = id => S.votes.filter(v => v.meal_id === id).map(v => member(v.member_id)).filter(Boolean);
const leaders = () => { const top = Math.max(0, ...S.options.map(o => votesFor(o.meal_id).length)); return top ? S.options.filter(o => votesFor(o.meal_id).length === top).map(o => o.meal_id) : []; };
const swaps = id => menu().filter(m => m.id !== id).map(m => ({ m, k: [missing(m).length, hits(m).length, hates(m).length, m.minutes] })).sort((a, b) => { const i = a.k.findIndex((x, j) => x !== b.k[j]); return i < 0 ? 0 : a.k[i] - b.k[i]; }).slice(0, 3).map(x => x.m);
const time = n => n < 60 ? `${n} min` : `${Math.floor(n / 60)} hr${n % 60 ? ` ${n % 60} min` : ''}`;
const state = m => { const k = missing(m).length; return k ? `<span class="lack nw">Missing ${plural(k, 'item')}</span>` : '<span class="ready nw">Ready to cook</span>'; };
const meta = m => `<p class="meta"><span>${time(m.minutes)}</span>${state(m)}</p>`;
const av = (p, c = '') => `<img class="av ${c}" src="${avatar(p.avatar)}" alt="">`;
const allergyBox = m => { const h = hits(m); return h.length ? `<div class="alert" role="alert"><b>Allergy warning</b>${h.map(x => `<p>${esc(x.p.name)} is allergic to something in ${esc(m.name)}: ${esc(and(x.foods.map(f => f.name)))}.</p>`).join('')}</div>` : ''; };

// ---------- screens ----------
const ICON = {
  today: '<path d="M4 17h24M6 17a10 10 0 0 1 20 0M16 7V4M3 23h26"/>', choose: '<path d="M16 27S4 20 4 12a6 6 0 0 1 12-2 6 6 0 0 1 12 2c0 8-12 15-12 15Z"/>',
  kitchen: '<path d="M7 4h18v24H7zM7 13h18M11 8v2M11 17v4"/>', shopping: '<path d="M4 9h24l-3 17H7zM11 13V8a5 5 0 0 1 10 0v5"/>',
};
const icon = k => `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
const TABS = { today: 'Today', choose: 'Choose', kitchen: 'Kitchen', shopping: 'Shopping' }, tabs = () => Object.entries(TABS).filter(([k]) => k !== 'choose' || !S.me.is_helper);

function top(sub, field) {
  return `<header class="${field ? 'on-field' : ''}"><div><b>${field ? esc(S.family.name) : sub}</b><small>${S.me.place === 1 ? '' : `${esc(place())}, `}${field ? sub : esc(S.family.name)}</small></div><button data-a="profile" aria-label="You and your family">${av(me())}</button></header>`;
}
const HERO = {
  plates: (...ks) => `<div class="plates ${ks.length > 1 ? 'two' : ''}" data-k="p-${ks.join()}">${ks.map(k => `<img src="${dish(k)}" alt="">`).join('')}</div>`,
  steam: k => `<div class="plates" data-k="s-${k}"><img src="${dish(k)}" alt=""><svg class="steam" viewBox="0 0 120 150"><path d="M24 130q-18-28 0-56t0-56"/><path d="M60 130q-18-28 0-56t0-56"/><path d="M96 130q-18-28 0-56t0-56"/></svg></div>`,
};
function today() {
  const r = S.round, m = r.meal_id && meal(r.meal_id), L = leaders(), isMom = S.me.boss, helps = S.me.is_helper, W = esc(N()), voters = here().filter(p => p !== boss() && !p.is_helper), mine = S.votes.find(v => v.member_id === S.me.id);
  let pill, art, h, p = '';
  if (r.status === 'open') {
    if (!S.options.length) { pill = 'Nothing chosen yet'; art = HERO.plates('empty'); h = 'What shall we eat?'; p = isMom ? 'Post up to 4 meals and let the family vote.' : `${W} has not posted meals yet.${helps ? '' : ' You can suggest one while you wait.'}`; }
    else if (!L.length) { pill = 'Voting is open'; art = HERO.plates(...S.options.slice(0, 2).map(o => meal(o.meal_id).art)); h = `${plural(S.options.length, 'meal')} to choose from`; p = 'No votes yet. Who goes first?'; }
    else if (L.length > 1) { pill = 'It’s a tie'; art = HERO.plates(...L.slice(0, 2).map(id => meal(id).art)); h = `${W} chooses`; p = `${and(L.map(id => esc(meal(id).name)))} have the same votes.`; }
    else { pill = S.votes.length < voters.length ? 'Voting is open' : `Waiting for ${W}`; art = HERO.plates(meal(L[0]).art); h = esc(meal(L[0]).name); p = `In the lead with ${plural(votesFor(L[0]).length, 'vote')}. ${W} has the final say.`; }
  } else {
    pill = { cook: `${W} said yes`, swap: `${W} swapped it`, later: r.move_to && `Moved to ${day(r.move_to, { weekday: 'long', day: 'numeric', month: 'short' })}`, missing: 'Waiting for food' }[r.status];
    art = r.status === 'cook' || r.status === 'swap' ? HERO.steam(m.art) : HERO.plates(m.art); h = esc(m.name);
    if (r.status === 'swap') p = `Instead of ${esc(meal(r.from_meal_id).name)}. ${time(m.minutes)} to cook.`;
    if (r.status === 'cook') p = `We are having this today. ${time(m.minutes)} to cook.`;
    if (r.status === 'later') p = 'Not today, but it is on the calendar.';
    if (r.status === 'missing') { const k = missing(m); p = `Still to buy: ${esc(and(k.map(f => f.name)))}.`; }
  }
  const quote = r.status === 'open' ? '' : `<div class="say">${av(boss())}<div><p>“${esc(r.reason)}”</p><small>${esc(boss().name)}</small></div></div>`;
  const eat = r.status === 'cook' || r.status === 'swap', cook = eat && r.cook_id && member(r.cook_id);
  const chef = cook ? `<p class="chef">${av(cook, 's')}<b>${cook.id === S.me.id ? 'You are cooking today' : `${esc(cook.name)} is cooking`}</b></p>` : '';
  const go = eat ? `<button class="btn white" data-a="meal" data-v="${m.id}">See the recipe</button>` : r.status === 'missing' ? '<button class="btn white" data-a="tab" data-v="shopping">Open shopping list</button>' : r.status === 'open' && !isMom && !helps && !mine ? `<button class="btn white" data-a="tab" data-v="choose">${S.options.length ? 'Vote now' : 'Suggest a meal'}</button>` : '';
  const soon = [...S.plans.map(x => `<div class="soon" data-k="pl${x.id}"><img src="${dish(meal(x.meal_id).art)}" alt=""><div class="grow"><b>${esc(meal(x.meal_id).name)}</b><small>${day(x.day)}</small></div>${isMom ? `<button class="x" data-a="unplan" data-v="${x.id}" aria-label="Take ${esc(meal(x.meal_id).name)} off the calendar">${X}</button>` : ''}</div>`),
    ...S.waiting.filter(id => id !== r.meal_id || r.status === 'open').map(id => `<div class="soon" data-k="w${id}"><img src="${dish(meal(id).art)}" alt=""><div class="grow"><b>${esc(meal(id).name)}</b><small>${missing(meal(id)).length ? `Waiting for ${esc(and(missing(meal(id)).map(f => f.name)))}` : 'All the food is here'}</small></div></div>`)];
  return `<section class="hero on-field">${art}<span class="pill">${pill}</span><h1>${h}</h1><p>${p}</p>${chef}${quote}${go}</section>
  ${S.options.length || S.votes.length ? `<section class="pad"><div class="head"><h2>Who voted</h2><small>${S.votes.length} of ${voters.length}</small></div>${voters.length ? `<ul class="who">${voters.map(v => { const x = S.votes.find(y => y.member_id === v.id); return `<li class="${x ? '' : 'no'}" data-k="${v.id}">${av(v)}<div><b>${esc(v.name)}</b><small>${x ? esc(meal(x.meal_id).name) : 'Not yet'}</small></div></li>`; }).join('')}</ul>` : `<p>Nobody else can vote yet. ${isMom ? 'Tap your picture to invite them.' : ''}</p>`}</section>` : ''}
  ${soon.length ? `<section class="pad"><div class="head"><h2>Coming up</h2></div><div class="stack">${soon.join('')}</div></section>` : ''}${dock()}`;
}
function dock() {
  if (!S.me.boss) return '';
  const r = S.round, b = (a, t, c = '') => `<button class="btn ${c}" data-a="${a}">${t}</button>`;
  return `<div class="dock">${r.status === 'open' ? (S.options.length ? b('pick', 'Edit meals', 'alt') + b('decide', 'Decide') : b('pick', 'Post today’s meals')) : r.status === 'cook' || r.status === 'swap' ? b('reopen', 'Change my mind', 'alt') + b('cook', r.cook_id ? 'Change the cook' : 'Who cooks?') : b('reopen', 'Choose something for today')}</div>`;
}
function choose() {
  const mine = S.votes.find(v => v.member_id === S.me.id), open = S.round.status === 'open', isMom = S.me.boss, W = esc(N()), idea = S.ideas.find(i => i.member_id === S.me.id);
  const cards = S.options.map(o => {
    const m = meal(o.meal_id), v = votesFor(m.id), h = hits(m), d = hates(m).filter(p => !h.some(x => x.p.id === p.id));
    return `<article class="card" data-k="o${m.id}">${o.source !== 'mom' ? `<span class="tag">${o.source === 'back' ? 'The food is here' : 'Planned for today'}</span>` : ''}
    <button class="pic" data-a="meal" data-v="${m.id}" aria-label="See ingredients for ${esc(m.name)}"><img src="${dish(m.art)}" alt=""></button><div class="txt"><h3>${esc(m.name)}</h3>${meta(m)}
    ${h.length ? `<span class="flag">Allergy: ${esc(and(h.map(x => x.p.name)))}</span>` : ''}${d.length ? `<small>${esc(and(d.map(p => p.name)))} ${d.length > 1 ? 'don’t' : 'doesn’t'} like something in this.</small>` : ''}
    <div class="votes">${v.length ? '<span>' : ''}${v.map(p => `<img class="av s" data-k="${p.id}" src="${avatar(p.avatar)}" alt="${esc(p.name)}">`).join('')}${v.length ? '</span>' : ''}<b>${v.length ? plural(v.length, 'vote') : 'No votes yet'}</b></div>
    ${isMom || !open ? '' : mine ? (mine.meal_id === m.id ? '<p class="mine">Your vote is in</p>' : '') : `<button class="btn" data-a="vote" data-v="${m.id}">Vote for this</button>`}</div></article>`;
  }).join('');
  const ideas = S.ideas.map(i => ({ p: member(i.member_id), m: meal(i.meal_id) })).filter(i => i.p && !i.m.archived);
  return `<div class="pad stack" style="padding-top:8px">${S.round.status !== 'open' ? `<p>${W} has decided for today: <b>${KIND[S.round.status]}</b>.</p>` : S.options.length && !isMom ? `<p>${mine ? `You have voted. ${W} has the final say.` : 'You have one vote, so choose well.'}</p>` : ''}
  ${cards || `<div class="empty"><img src="${dish('empty')}" alt=""><h3>No meals to vote on yet</h3><p>${isMom ? 'Pick up to 4 meals and everyone can vote.' : `${W} will post some soon. Your idea might be one of them.`}</p></div>`}</div>
  <section class="pad"><div class="head"><h2>Family ideas</h2></div><div class="stack">
  ${ideas.map(({ p, m }) => `<div class="soon" data-k="i${p.id}"><img src="${dish(m.art)}" alt=""><div class="grow"><b>${esc(m.name)}</b><small>${esc(p.name)}’s idea</small></div>${isMom && open && S.options.length < 4 ? `<button class="mini" data-a="post" data-v="${m.id}" aria-label="Post ${esc(m.name)}">Post it</button>` : ''}</div>`).join('') || `<p>${isMom ? 'No ideas from the family yet.' : 'No ideas yet.'}</p>`}
  ${!isMom && open ? `<button class="btn alt" data-a="suggest">${idea ? 'Change my idea' : 'Suggest a meal'}</button>` : ''}<button class="link" data-a="book">See all ${menu().length} meals</button></div></section>${dock()}`;
}
function kitchen() {
  const have = S.foods.filter(f => f.status !== 'finished').length;
  return `<div class="pad" style="padding-top:8px"><p>${ui.edit ? 'Tap a food to change its name, group or allergy label.' : have ? 'Tap a food to change it: available, running low, finished.' : 'Your kitchen looks empty. Tap each food you have, or fill a whole group at once.'}</p>
  <div class="chips scroll" style="margin-top:14px">${Object.entries(GROUPS).map(([k, t]) => `<button class="chip" data-a="jump" data-v="${k}">${t}</button>`).join('')}</div>
  ${Object.entries(GROUPS).map(([k, t]) => { const fs = S.foods.filter(f => f.grp === k), n = fs.filter(f => f.status !== 'finished').length;
    return `<section id="g-${k}"><div class="head"><div><h2>${t}</h2><small>${n} of ${fs.length} at home</small></div>${fs.some(f => f.status !== 'available') && !ui.edit ? `<button class="mini" data-a="fill" data-v="${k}">We have all</button>` : ''}</div>
    <div class="foods">${fs.map(f => `<button class="food ${f.status}" data-k="f${f.id}" data-a="${ui.edit ? 'editfood' : 'food'}" data-v="${f.id}"><b>${esc(f.name)}</b><span><small>${SAY[f.status]}</small><i></i></span></button>`).join('')}</div></section>`; }).join('')}
  <div class="stack" style="margin-top:28px"><button class="btn alt" data-a="editfood">Add a food</button>${runs() ? `<button class="link" data-a="editmode">${ui.edit ? 'Done editing' : 'Edit foods'}</button>` : ''}</div></div>`;
}
function shopping() {
  const todo = S.shopping.filter(s => !s.bought), done = S.shopping.filter(s => s.bought), low = S.foods.filter(f => f.status === 'low' && !todo.some(s => s.food_id === f.id));
  const li = s => `<li class="item" data-k="s${s.id}"><button role="checkbox" aria-checked="${s.bought}" data-a="check" data-v="${s.id}">${TICK}<span><b>${esc(s.name)}</b>${s.meal_id ? `<small>For ${esc(meal(s.meal_id)?.name)}</small>` : ''}</span></button><button class="x" data-a="unshop" data-v="${s.id}" aria-label="Remove ${esc(s.name)}">${X}</button></li>`;
  return `<div class="pad stack" style="padding-top:8px"><form class="row" data-f="shop"><input id="shop-new" type="text" placeholder="Add something" aria-label="Add something to buy" maxlength="60" autocomplete="off" enterkeyhint="done"><button class="btn" style="width:auto">Add</button></form>
  ${todo.length ? `<ul class="list">${todo.map(li).join('')}</ul>` : `<div class="empty"><img src="${dish('empty')}" alt=""><h3>${done.length ? 'All bought. Well done!' : 'Nothing to buy'}</h3><p>${done.length ? 'The kitchen has been updated for you.' : `When ${esc(N())} says food is missing, it shows up here for everyone.`}</p></div>`}
  ${low.length ? `<h3 style="margin-top:16px">Running low</h3><div class="chips">${low.map(f => `<button class="chip" data-a="addlow" data-v="${f.id}" aria-label="Add ${esc(f.name)} to the list">+ ${esc(f.name)}</button>`).join('')}</div>` : ''}
  ${done.length ? `<div class="head" style="margin:16px 0 0"><h3>Bought</h3><button class="mini" data-a="clear">Clear bought</button></div><ul class="list">${done.map(li).join('')}</ul>` : ''}</div>`;
}

// ---------- joining ----------
const avPick = (sel, a) => `<div class="avs" role="radiogroup" aria-label="Pick a picture">${AVATARS.map(k => `<button type="button" role="radio" aria-checked="${k === sel}" data-a="${a}" data-v="${k}" aria-label="${k}"><img src="${avatar(k)}" alt=""></button>`).join('')}</div>`;
const artTop = k => `<div class="art"><img src="${dish(k)}" alt=""></div>`;
function joining() {
  const j = ui.join, err = j.err ? `<p class="err" role="alert">${esc(j.err)}</p>` : '';
  if (j.step === 'setup') return `<div class="join">${artTop('jollof')}<form data-f="setup"><h1>Set up your family</h1><p>Do this once. You become the owner, and decide the meals until you choose who is Mom.</p>
    <label>Setup key<input id="su-key" type="text" autocomplete="off" autocapitalize="characters"></label><label>Family name<input id="su-fam" type="text" maxlength="40" placeholder="The Bellos" autocomplete="off"></label><label>Your name<input id="su-name" type="text" maxlength="24" autocomplete="off"></label>
    ${avPick(j.avatar, 'jav')}<label>Your PIN, 4 to 6 numbers<input id="su-pin" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"></label>${err}<button class="btn">Start our family</button></form></div>`;
  if (j.step === 'who') return `<div class="join">${artTop('suya')}<div class="panel"><h1>Who are you?</h1><p>You are joining ${esc(j.family)}.</p>${j.members.map(m => `<button class="pickm" data-a="iam" data-v="${m.id}">${av(m, 'l')}<span class="grow"><b>${esc(m.name)}</b><small>${m.pin ? 'Needs their PIN' : 'That’s me'}</small></span></button>`).join('')}${err}<button class="btn" data-a="iamnew">I’m new here</button></div></div>`;
  if (j.step === 'new') return `<div class="join">${artTop('friedrice')}<form data-f="new"><h1>Nice to meet you</h1><label>Your name<input id="jn-name" type="text" maxlength="24" autocomplete="given-name"></label><b>Pick your picture</b>${avPick(j.avatar, 'jav')}${err}<button class="btn">Join the family</button><button type="button" class="link" data-a="back">Back</button></form></div>`;
  return `<div class="join">${artTop('jollof')}<form data-f="code"><h1>What are we eating?</h1><p>Vote with your family, and see what Mom decides.</p><label>Family code<input id="jn-code" type="text" value="${esc(j.code || '')}" placeholder="SUYA-ABC234" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go"></label>${err}<button class="btn">Join my family</button></form></div>`;
}
const signOut = () => { store.token = null; S = null; ws?.close(); closeSheet(); ui.join = { step: 'code', avatar: AVATARS[Math.floor(Math.random() * AVATARS.length)] }; ui.tab = 'today'; };
async function enter(token) { store.token = token; ui.join = null; const s = await call('fm_state', { p_token: token }); take(s); }

// ---------- sheets ----------
const sheet = (title, body, foot = '') => `<div class="top"><h2 tabindex="-1">${title}</h2><button class="x" data-a="close" aria-label="Close">${X}</button></div><div class="body">${body}</div>${foot ? `<div class="foot">${foot}</div>` : ''}`;
const pickRow = (m, on, a, extra = '', role = 'radio') => `<button class="pickm" role="${role}" aria-checked="${on}" data-k="m${m.id}" data-a="${a}" data-v="${m.id}"><img src="${dish(m.art)}" alt=""><span class="grow"><b>${esc(m.name)}</b><small>${time(m.minutes)}, </small>${state(m)}${extra}</span>${TICK}</button>`;
const sErr = () => ui.sheet.err ? `<p class="err" role="alert">${esc(ui.sheet.err)}</p>` : '';
const allergyNote = m => hits(m).length ? `<br><b class="lack" style="font:700 16px Figtree">Allergy: ${esc(and(hits(m).map(h => h.p.name)))}</b>` : '';
const chip = (on, a, v, t) => `<button type="button" class="chip" aria-pressed="${on}" data-a="${a}" data-v="${v}">${esc(t)}</button>`;
const byReady = () => menu().sort((a, b) => missing(a).length - missing(b).length || a.name.localeCompare(b.name));
const SHEETS = {
  pin: q => sheet(q.title || 'Your PIN', `${q.note ? `<p style="text-align:center">${q.note}</p>` : ''}<div class="dots" aria-label="${q.pin.length} numbers entered">${Array.from({ length: Math.max(4, q.pin.length) }, (_, i) => `<i class="${i < q.pin.length ? 'f' : ''}"></i>`).join('')}</div>${sErr()}<div class="pad3">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-a="key" data-v="${n}">${n}</button>`).join('')}<button class="wide" data-a="key" data-v="del">Delete</button><button data-a="key" data-v="0">0</button><button class="wide" data-a="key" data-v="ok">Done</button></div>`),
  vote: q => { const m = meal(q.id); return sheet('Give it your vote?', `<img src="${dish(m.art)}" alt="" style="width:210px;margin:auto"><h3 style="text-align:center">${esc(m.name)}</h3>${hits(m).some(h => h.p.id === S.me.id) ? allergyBox(m) : ''}<p style="text-align:center">You get one vote today and can’t change it.</p>`, `<button class="btn" data-a="voteyes">Yes, vote</button>`); },
  pick: q => sheet('Today’s meals', `<p>Pick up to 4. ${q.ids.length} picked.</p>${S.ideas.length ? `<h3>Family ideas</h3>${S.ideas.filter(i => !meal(i.meal_id).archived).map(i => pickRow(meal(i.meal_id), q.ids.includes(i.meal_id), 'toggle', `<br><small>${esc(member(i.member_id).name)}’s idea</small>${allergyNote(meal(i.meal_id))}`, 'checkbox')).join('')}<h3>All meals</h3>` : ''}${byReady().filter(m => !S.ideas.some(i => i.meal_id === m.id)).map(m => pickRow(m, q.ids.includes(m.id), 'toggle', allergyNote(m), 'checkbox')).join('')}`, `${sErr()}<button class="btn" data-a="postall" ${q.ids.length || S.options.length ? '' : 'disabled'}>${q.ids.length ? `Post ${plural(q.ids.length, 'meal')}` : 'Post no meals'}</button>`),
  suggest: q => sheet('Suggest a meal', `<p>You can suggest one meal. ${esc(N())} will see it.</p>${byReady().filter(m => !S.options.some(o => o.meal_id === m.id)).map(m => pickRow(m, q.id === m.id, 'sugpick')).join('')}`, `<button class="btn" data-a="sugyes" ${q.id ? '' : 'disabled'}>Send my idea</button>`),
  meal: q => { const m = meal(q.id); return sheet(esc(m.name), `<img src="${dish(m.art)}" alt="" style="width:240px;margin:auto">${meta(m)}${allergyBox(m)}<div>${foodsOf(m).map(f => `<div class="ing"><b>${esc(f.name)}</b><span class="${f.status === 'finished' ? 'lack' : f.status === 'low' ? '' : 'ready'}">${SAY[f.status]}</span></div>`).join('')}</div>${recipe(m)}`, runs() && !m.archived ? `<button class="btn alt" data-a="editmeal" data-v="${m.id}">Edit meal and recipe</button>` : ''); },
  book: () => sheet('All meals', menu().map(m => `<button class="pickm" data-k="m${m.id}" data-a="meal" data-v="${m.id}"><img src="${dish(m.art)}" alt=""><span class="grow"><b>${esc(m.name)}</b><small>${time(m.minutes)}, </small>${state(m)}</span></button>`).join(''), runs() ? '<button class="btn alt" data-a="editmeal">Add a new meal</button>' : ''),
  editmeal: q => sheet(q.id ? 'Edit meal' : 'New meal', `<label>Name<input id="em-name" data-s="name" type="text" maxlength="60" value="${esc(q.name)}" autocomplete="off"></label><label>Minutes to cook<input id="em-min" data-s="minutes" type="number" inputmode="numeric" min="1" max="600" value="${esc(q.minutes)}"></label>
    <b>Picture</b><div class="arts">${DISHES.map(k => `<button type="button" role="radio" aria-checked="${q.art === k}" data-a="emart" data-v="${k}" aria-label="${k}"><img src="${dish(k)}" alt=""></button>`).join('')}</div><b>Ingredients (${q.foods.length})</b>${Object.entries(GROUPS).map(([g, t]) => `<div class="stack"><small>${t}</small><div class="chips">${S.foods.filter(f => f.grp === g).map(f => chip(q.foods.includes(f.id), 'emfood', f.id, f.name)).join('')}</div></div>`).join('')}<small>Not in the list? Add the food in Kitchen first.</small><label>How to cook it, one step per line<textarea id="em-steps" data-s="steps" rows="8" maxlength="4000">
${esc(q.steps)}</textarea></label><label>Mom’s notes<textarea id="em-notes" data-s="notes" rows="3" maxlength="1000" placeholder="Less pepper for the little ones">
${esc(q.notes)}</textarea></label>${q.id ? '<button class="link" data-a="delmeal">Delete this meal</button>' : ''}`, `${sErr()}<button class="btn" data-a="savemeal">Save meal</button>`),
  editfood: q => sheet(q.id ? 'Edit food' : 'Add a food', `<label>Name<input id="ef-name" data-s="name" type="text" maxlength="40" value="${esc(q.name)}" autocomplete="off"></label><b>Group</b><div class="chips">${Object.entries(GROUPS).map(([k, t]) => chip(q.grp === k, 'efgrp', k, t)).join('')}</div><b>Does it contain any of these?</b><div class="chips">${Object.entries(ALLERGENS).map(([k, t]) => chip(q.allergens.includes(k), 'efall', k, t)).join('')}</div><small>This is how allergy warnings work, so check the packet.</small>${q.id ? '<button class="link" data-a="delfood">Delete this food</button>' : ''}`, `${sErr()}<button class="btn" data-a="savefood">Save food</button>`),
  profile: () => { const p = me(); return sheet('You', `<button class="pickm" data-a="person" data-v="${p.id}">${av(p, 'l')}<span class="grow"><b>${esc(p.name)}</b>${role(p)}<small>${tagLine(p)}</small></span><b class="lack">Edit</b></button>
    <h3>Family</h3>${S.members.filter(m => m.id !== p.id).map(m => { const b = `${av(m)}<span class="grow"><b>${esc(m.name)}</b>${role(m)}<small>${tagLine(m)}</small></span>`; return runs() ? `<button class="pickm" data-k="${m.id}" data-a="person" data-v="${m.id}">${b}<b class="lack">Edit</b></button>` : `<div class="pickm" data-k="${m.id}">${b}</div>`; }).join('') || '<p>Just you so far.</p>'}
    ${runs() ? `<button class="btn" data-a="invite">Invite the family</button><button class="btn alt" data-a="person">Add someone without a phone</button>${S.me.is_owner ? `<button class="btn alt" data-a="trip">${S.members.some(m => m.place !== 1) ? `Change the ${esc(place(2))} trip` : `Travel to ${esc(place(2))}`}</button>` : ''}<button class="btn alt" data-a="${S.me.open ? 'lock' : 'unlock'}">${S.me.open ? 'Lock my controls' : 'Unlock with PIN'}</button>${S.me.open ? '<button class="link" data-a="newpin">Change PIN</button>' : ''}` : ''}<button class="link" data-a="leave">Sign out of this phone</button>`); },
  trip: q => { const on = me().place !== 1, name = esc(place(2));
    if (S.me.is_mom) return sheet(name, `<p>Someone must decide the meals at Home while you travel.</p><p>First choose who is Mom: go back, tap their name, then tap <b>Make them Mom</b>.</p>`, '<button class="btn" data-a="profile">Back to the family</button>');
    return sheet(name, `<p>${name} has its own meals, kitchen and shopping list, and you decide there. Mom keeps deciding at Home.</p><h3>Who is travelling?</h3><ul class="list">${S.members.filter(m => !m.is_mom).map(m => `<li class="item" data-k="t${m.id}"><button role="checkbox" aria-checked="${q.ids.includes(m.id)}" data-a="going" data-v="${m.id}" ${m.id === S.me.id ? 'disabled' : ''}>${TICK}<span><b style="text-decoration:none;color:inherit">${esc(m.name)}</b>${m.id === S.me.id ? '<small>You</small>' : ''}</span></button></li>`).join('')}</ul>`,
      `${sErr()}<button class="btn" data-a="tripgo">${on ? 'Save who is travelling' : 'Start the trip'}</button>${on ? '<button class="btn alt" data-a="triphome">We are all back home</button>' : ''}`); },
  cook: () => sheet('Who cooks today?', here().map(p => `<button class="pickm" role="radio" aria-checked="${S.round.cook_id === p.id}" data-k="${p.id}" data-a="setcook" data-v="${p.id}">${av(p)}<span class="grow"><b>${esc(p.name)}</b>${role(p)}</span>${TICK}</button>`).join(''), S.round.cook_id ? '<button class="btn alt" data-a="setcook">Nobody yet</button>' : ''),
  invite: () => sheet('Invite the family', `<p>Send this to each person. It opens the app with the code filled in.</p><p class="code">${esc(S.family.code)}</p><p>Only share it with family. If it gets out, make a new one. Everyone already in stays in.</p>`, `<button class="btn" data-a="copy">Copy the invite</button><button class="btn alt" data-a="newcode">Make a new code</button>`),
  person: q => sheet(q.id ? esc(member(q.id)?.name) : 'Add someone', `<label>Name<input id="pp-name" data-s="name" type="text" maxlength="24" value="${esc(q.name)}" autocomplete="off"></label>${avPick(q.avatar, 'ppav')}
    <h3>Allergies</h3><p>There is a warning before a meal with these is approved.</p><div class="chips">${Object.entries(ALLERGENS).map(([k, t]) => chip(q.allergies.includes('a:' + k), 'ppall', 'a:' + k, t)).join('')}</div><details ${q.allergies.some(a => a[0] === 'f') ? 'open' : ''}><summary>Allergic to another food</summary><div class="chips">${S.foods.map(f => chip(q.allergies.includes('f:' + f.id), 'ppall', 'f:' + f.id, f.name)).join('')}</div></details>
    <h3>Doesn’t like</h3><details ${q.dislikes.some(a => a[0] === 'f') ? 'open' : ''}><summary>Foods</summary><div class="chips">${S.foods.map(f => chip(q.dislikes.includes('f:' + f.id), 'ppdis', 'f:' + f.id, f.name)).join('')}</div></details><details ${q.dislikes.some(a => a[0] === 'm') ? 'open' : ''}><summary>Meals</summary><div class="chips">${menu().map(m => chip(q.dislikes.includes('m:' + m.id), 'ppdis', 'm:' + m.id, m.name)).join('')}</div></details>${roles(q)}`, `${sErr()}<button class="btn" data-a="saveperson">Save</button>`),
  decide: q => {
    const L = leaders();
    if (!q.kind) { const m = q.meal && meal(q.meal);
      return sheet(L.length > 1 ? 'It’s a tie. You choose' : 'You decide', `${S.options.map(o => pickRow(meal(o.meal_id), q.meal === o.meal_id, 'dmeal', `<br><small>${plural(votesFor(o.meal_id).length, 'vote')}</small>${allergyNote(meal(o.meal_id))}`) + (q.meal === o.meal_id ? allergyBox(m) : '')).join('')}`,
        `<div class="four">${[['cook', 'Cook it', 'Today'], ['swap', 'Swap', 'See 3 others'], ['later', 'Another day', 'Pick a date'], ['missing', 'Missing food', 'Add to shopping']].map(([k, t, s]) => `<button class="${k === 'cook' ? 'go' : ''}" data-a="kind" data-v="${k}" ${m ? '' : 'disabled'}>${t}<small>${s}</small></button>`).join('')}</div>`); }
    const m = meal(q.meal), eat = q.kind === 'cook' ? m : q.kind === 'swap' && q.to ? meal(q.to) : null, h = eat ? hits(eat) : [], d = eat ? hates(eat) : []; let mid = '';
    if (q.kind === 'swap') { const three = swaps(m.id), ready = three.filter(x => !missing(x).length).length; mid = `<p>${ready === 3 ? 'You have everything for these three.' : ready ? 'The closest matches to what is in the kitchen.' : 'Nothing is fully ready, but these are the closest.'}</p>${three.map(x => pickRow(x, q.to === x.id, 'dto', allergyNote(x))).join('')}`; }
    if (q.kind === 'later') mid = `<div class="chips">${[1, 2, 3, 4, 5, 6, 7].map(n => plus(S.today, n)).map((x, i) => chip(q.date === x, 'ddate', x, i ? day(x, { weekday: 'short', day: 'numeric', month: 'short' }) : 'Tomorrow')).join('')}</div><label>Or another date<input id="d-date" type="date" data-s="date" min="${plus(S.today, 1)}" max="${plus(S.today, 365)}" value="${q.date || ''}"></label>`;
    if (q.kind === 'missing') mid = `<p>Tick everything you need to buy. Finished foods are ticked already.</p><ul class="list">${foodsOf(m).sort((a, b) => (b.status === 'finished') - (a.status === 'finished')).map(f => `<li class="item" data-k="d${f.id}"><button role="checkbox" aria-checked="${f.status === 'finished' || q.foods.includes(f.id)}" data-a="dfood" data-v="${f.id}" ${f.status === 'finished' ? 'disabled' : ''}>${TICK}<span><b style="text-decoration:none;color:inherit">${esc(f.name)}</b><small>${SAY[f.status]}</small></span></button></li>`).join('')}</ul>`;
    const ok = q.reason.trim() && (q.kind !== 'swap' || q.to) && (q.kind !== 'later' || q.date > S.today) && (q.kind !== 'missing' || missing(m).length || q.foods.length) && (!h.length || q.ack);
    return sheet(KIND[q.kind], `${q.kind === 'cook' ? `<img src="${dish(m.art)}" alt="" style="width:${h.length ? 96 : 190}px;margin:auto"><h3 style="text-align:center">${esc(m.name)}</h3>${missing(m).length ? `<p>You are missing ${esc(and(missing(m).map(f => f.name)))}.</p>` : ''}` : `<p>${{ swap: 'Instead of', later: 'Moving', missing: 'Shopping for' }[q.kind]} <b>${esc(m.name)}</b></p>`}${mid}
      ${eat ? allergyBox(eat) : ''}${h.length ? `<div class="item"><button role="checkbox" aria-checked="${!!q.ack}" data-a="dack">${TICK}<span><b style="text-decoration:none;color:inherit">I will keep ${esc(and(h.map(x => x.p.name)))} safe</b></span></button></div>` : ''}${d.length ? `<p>${esc(and(d.map(p => p.name)))} ${d.length > 1 ? 'don’t' : 'doesn’t'} like something in this.</p>` : ''}
      ${eat ? `<h3>Who cooks?</h3><div class="chips">${here().map(p => chip(q.cook === p.id, 'dcook', p.id, p.id === S.me.id ? 'Me' : p.name)).join('')}</div>` : ''}<h3>Tell the family why</h3><div class="stack">${WHY[q.kind].map(w => chip(q.reason === w, 'dwhy', w, w)).join('')}</div><input id="d-why" type="text" data-s="reason" maxlength="160" placeholder="Or write your own" aria-label="Your own reason" value="${esc(WHY[q.kind].includes(q.reason) ? '' : q.reason)}">`,
      `${sErr()}<button class="btn" data-a="dyes" ${ok ? '' : 'disabled'}>${h.length && !q.ack ? 'Tick the box first' : { cook: 'Cook it', swap: 'Swap to this', later: q.date ? `Move to ${day(q.date, { weekday: 'long', day: 'numeric', month: 'short' })}` : 'Pick a day', missing: 'Add to shopping list' }[q.kind]}</button><button class="link" style="text-align:center" data-a="dback">Back</button>`);
  },
};
const role = p => { const t = [p.is_mom && 'Mom', p.is_owner && 'Owner', p.is_helper && 'Helper', p.place !== 1 && `In ${esc(place(p.place))}`].filter(Boolean); return t.length ? `<small class="role">${t.join(', ')}</small>` : ''; };
const recipe = m => `<h3>How to cook it</h3>${m.steps ? `<ol class="steps">${m.steps.split('\n').filter(x => x.trim()).map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : `<p>No recipe yet.${runs() ? ' Tap the button below to write it.' : ''}</p>`}${m.notes ? `<div class="note"><b>Mom’s notes</b><p>${esc(m.notes)}</p></div>` : ''}`;
function roles(q) { // what Mom or the owner can change about someone
  const p = q.id && member(q.id); if (!p || !runs()) return ''; const mine = p.id === S.me.id, link = (a, t, again) => `<button class="link" data-a="${a}">${q.sure === { makemom: 'mom', resetpin: 'pin', delperson: 'del' }[a] ? again : t}</button>`;
  return `${!p.is_mom && !p.is_owner ? `<h3>Part of the family, or a helper?</h3><div class="chips">${chip(!p.is_helper, 'helper', 'family', 'Family')}${chip(p.is_helper, 'helper', 'helper', 'Helper')}</div><p>A helper sees today’s meal, the recipe, the kitchen and the shopping list, but doesn’t vote.</p>` : ''}
    ${S.me.is_owner && !p.is_mom && p.place === 1 ? link('makemom', mine ? 'Be Mom myself' : 'Make them Mom', mine ? 'Tap again to take over from Mom' : 'Tap again: they will have the final say').replace('class="link"', 'class="btn alt"') : ''}${S.me.is_owner && p.is_mom && !mine ? link('resetpin', 'Mom forgot her PIN', 'Tap again to let her choose a new PIN') : ''}${!mine && !p.is_mom && !p.is_owner ? link('delperson', 'Remove from the family', 'Tap again to remove them for good') : ''}`;
}
const tagLine = p => { const a = p.allergies.map(x => x[0] === 'a' ? ALLERGENS[x.slice(2)] : food(+x.slice(2))?.name).filter(Boolean); return a.length ? `Allergic to ${esc(and(a.map(x => x.toLowerCase())))}` : 'No allergies added'; };

// ---------- drawing: only what changed is touched, so typing and animations are never interrupted ----------
function morph(el, html) { const t = document.createElement('div'); t.innerHTML = html; kids(el, t); }
function kids(a, b) {
  const old = [...a.childNodes], keyed = new Map(old.filter(n => n.dataset?.k).map(n => [n.dataset.k, n])); let i = 0;
  for (const n of [...b.childNodes]) {
    const k = n.dataset?.k; let o = k ? keyed.get(k) : a.childNodes[i]; if (o && !k && o.dataset?.k) o = null;
    if (o && o.nodeName === n.nodeName) { if (a.childNodes[i] !== o) a.insertBefore(o, a.childNodes[i] || null); same(o, n); } else a.insertBefore(n, a.childNodes[i] || null);
    i++;
  }
  while (a.childNodes.length > i) a.lastChild.remove();
}
function same(o, n) {
  if (o.nodeType !== 1) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; return; }
  for (const { name } of [...o.attributes]) if (!n.hasAttribute(name) && !(o.nodeName === 'DETAILS' && name === 'open')) o.removeAttribute(name);
  for (const { name, value } of n.attributes) if (o.getAttribute(name) !== value) o.setAttribute(name, value);
  if (o.nodeName === 'INPUT' && o !== document.activeElement && o.dataset.s && o.value !== o.defaultValue) o.value = o.defaultValue;
  kids(o, n);
}
let shown = '';
function render() {
  if (!S) { morph(app, ui.join ? joining() : '<p class="boot">Setting the table…</p>'); shown = 'join'; return; }
  const todo = S.shopping.filter(s => !s.bought).length; if (S.me.is_helper && ui.tab === 'choose') ui.tab = 'today';
  morph(app, `${online ? '' : '<p class="off" role="alert">No connection. Showing what we last saw.</p>'}<div data-k="${ui.tab}">${top(ui.tab === 'today' ? day(S.today) : TABS[ui.tab], ui.tab === 'today')}<main>${{ today, choose, kitchen, shopping }[ui.tab]()}</main></div>
  <nav aria-label="Screens">${tabs().map(([k, t]) => `<button data-a="tab" data-v="${k}" ${ui.tab === k ? 'aria-current="page"' : ''}>${icon(k)}${t}${k === 'shopping' && todo ? `<i>${todo}</i>` : ''}</button>`).join('')}</nav>`);
  if (shown !== ui.tab) { shown = ui.tab; scrollTo(0, 0); }
  drawSheet();
}
function drawSheet() {
  const q = ui.sheet; if (!q) { if (sheetEl.open) sheetEl.close(); return; }
  if (q.id && q.n === 'person' && !member(q.id) || (q.n === 'decide' && (S.round.status !== 'open' || !S.me.boss)) || (q.n === 'cook' && !['cook', 'swap'].includes(S.round.status)) || (q.n === 'decide' && q.meal && !S.options.some(o => o.meal_id === q.meal))) return closeSheet();
  const fresh = sheetEl.dataset.n !== q.n + (q.kind || ''); if (fresh) sheetEl.replaceChildren();
  sheetEl.dataset.n = q.n + (q.kind || ''); morph(sheetEl, SHEETS[q.n](q));
  if (!sheetEl.open) sheetEl.showModal(); if (fresh) sheetEl.querySelector('h2').focus({ preventScroll: true });
}
const open = (n, q = {}) => { ui.sheet = { n, ...q }; drawSheet(); };
function closeSheet() { ui.sheet = null; delete sheetEl.dataset.n; if (sheetEl.open) sheetEl.close(); }
sheetEl.addEventListener('close', () => { if (ui.sheet && !sheetEl.open) closeSheet(); });
sheetEl.addEventListener('click', e => e.target === sheetEl && closeSheet());
let tt; function toast(t) { toastEl.textContent = t; toastEl.popover = 'manual'; try { toastEl.hidePopover(); toastEl.showPopover(); } catch { } requestAnimationFrame(() => toastEl.classList.add('on')); clearTimeout(tt); tt = setTimeout(() => { toastEl.classList.remove('on'); setTimeout(() => { try { if (!toastEl.classList.contains('on')) toastEl.hidePopover(); } catch { } }, 300); }, 3600); }

// ---------- actions ----------
const withPin = go => S.me.open ? go() : S.me.new_pin ? firstPin(go) : open('pin', { pin: '', done: async pin => { await send('fm_unlock', { p_pin: pin }); go(); } });
const firstPin = go => open('pin', { title: S.me.is_mom ? 'You are Mom now' : 'Choose your PIN', note: 'Choose a PIN of 4 to 6 numbers. Keep it to yourself.', pin: '', done: async pin => open('pin', { title: 'Type it again', pin: '', done: async again => { if (again !== pin) throw { code: 'PIN_DIFF' }; await send('fm_first_pin', { p_new: pin }); closeSheet(); toast('Your PIN is ready. You decide what we eat.'); go?.(); } }) });
const sure = k => ui.sheet.sure === k || void set({ sure: k });
const flip = (a, x) => a.includes(x) ? a.filter(y => y !== x) : [...a, x];
async function save(fn, args, then) { const q = ui.sheet; if (q.busy) return; q.busy = true; q.err = ''; try { await send(fn, args); if (ui.sheet === q) closeSheet(); then?.(); } catch (e) { q.busy = false; if (e.code === 'NEED_PIN') { withPinAgain(q); return; } if (!e.code) console.error(e); q.err = say(e.code) || ERR.OFFLINE; if (ui.sheet === q) drawSheet(); } }
const withPinAgain = q => open('pin', { pin: '', done: async pin => { await send('fm_unlock', { p_pin: pin }); ui.sheet = q; drawSheet(); } });
const set = o => { Object.assign(ui.sheet, o, { err: '' }); drawSheet(); };
const ACT = {
  tab: v => { ui.tab = v; ui.edit = false; if (v === shown) scrollTo({ top: 0, behavior: 'smooth' }); render(); }, close: closeSheet, profile: () => open('profile'), meal: v => open('meal', { id: +v }), book: () => open('book'),
  // choosing
  vote: v => open('vote', { id: +v }), voteyes: () => { const id = ui.sheet.id; save('fm_vote', { p_meal: id }, () => toast('Your vote is in!')); },
  suggest: () => open('suggest', { id: null }), sugpick: v => set({ id: +v }), sugyes: () => save('fm_suggest', { p_meal: ui.sheet.id }, () => toast(`Your idea is with ${N()}.`)),
  pick: () => withPin(() => open('pick', { ids: S.options.map(o => o.meal_id) })), toggle: v => { const ids = flip(ui.sheet.ids, +v); ids.length > 4 ? set({}) || toast(ERR.MAX_FOUR) : set({ ids }); },
  postall: () => save('fm_options', { p_meals: ui.sheet.ids }), post: v => withPin(() => { closeSheet(); quick('fm_options', { p_meals: [...S.options.map(o => o.meal_id), +v] }); }),
  // deciding
  decide: () => withPin(() => { const L = leaders(); open('decide', { meal: L.length === 1 ? L[0] : S.options.length === 1 ? S.options[0].meal_id : null }); }),
  dmeal: v => set({ meal: +v }), kind: v => set({ kind: v, to: null, date: null, foods: [], ack: false, reason: v === 'cook' && leaders().length === 1 && leaders()[0] === ui.sheet.meal ? WHY.cook[1] : WHY[v][0] }), dback: () => set({ kind: null }),
  dto: v => set({ to: +v, ack: false }), ddate: v => set({ date: v }), dfood: v => set({ foods: flip(ui.sheet.foods, +v) }), dack: () => set({ ack: !ui.sheet.ack }), dwhy: v => { const i = $('#d-why'); if (i) i.value = ''; set({ reason: v }); },
  dcook: v => set({ cook: ui.sheet.cook === v ? null : v }), cook: () => withPin(() => open('cook')), setcook: v => save('fm_cook', { p_member: v || null }),
  dyes: () => { const q = ui.sheet; save('fm_decide', { p_kind: q.kind, p_meal: q.meal, p_reason: q.reason, p_to: q.to, p_date: q.date || null, p_foods: q.foods, p_ack: q.ack, p_cook: q.cook || null }, () => { ui.tab = 'today'; render(); toast('The family can see it now.'); }); },
  reopen: () => withPin(() => { closeSheet(); quick('fm_reopen'); }), unplan: v => withPin(() => { closeSheet(); quick('fm_plan_remove', { p_id: +v }); }),
  // kitchen
  food: v => { const f = food(+v), st = NEXT[f.status]; navigator.vibrate?.(8); quick('fm_food_set', { p_ids: [f.id], p_status: st }, s => { s.foods.find(x => x.id === f.id).status = st; }); },
  fill: v => { const ids = S.foods.filter(f => f.grp === v).map(f => f.id); quick('fm_food_set', { p_ids: ids, p_status: 'available' }, s => s.foods.forEach(f => { if (f.grp === v) f.status = 'available'; })); },
  jump: v => $('#g-' + v).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }), editmode: () => { ui.edit = !ui.edit; render(); },
  editfood: v => { const go = () => { const f = v && food(+v); open('editfood', f ? { id: f.id, name: f.name, grp: f.grp, allergens: f.allergens } : { id: null, name: '', grp: null, allergens: [] }); }; v ? withPin(go) : go(); },
  efgrp: v => set({ grp: v }), efall: v => set({ allergens: flip(ui.sheet.allergens, v) }), savefood: () => { const q = ui.sheet; save('fm_food_save', { p_id: q.id, p_name: q.name, p_grp: q.grp, p_allergens: q.allergens }); }, delfood: () => save('fm_food_remove', { p_id: ui.sheet.id }),
  // shopping
  check: v => { const it = S.shopping.find(s => s.id === +v), b = !it.bought; navigator.vibrate?.(8); quick('fm_shop_check', { p_id: it.id, p_bought: b }, s => { s.shopping.find(x => x.id === it.id).bought = b; }); },
  unshop: v => quick('fm_shop_remove', { p_id: +v }, s => { s.shopping = s.shopping.filter(x => x.id !== +v); }), clear: () => quick('fm_shop_remove', { p_id: null }, s => { s.shopping = s.shopping.filter(x => !x.bought); }), addlow: v => quick('fm_shop_add', { p_name: food(+v).name }),
  // meals
  editmeal: v => withPin(() => { const m = v && meal(+v); open('editmeal', m ? { id: m.id, name: m.name, minutes: m.minutes, art: m.art, foods: m.foods, steps: m.steps, notes: m.notes } : { id: null, name: '', minutes: 45, art: 'jollof', foods: [], steps: '', notes: '' }); }), emart: v => set({ art: v }), emfood: v => set({ foods: flip(ui.sheet.foods, +v) }),
  savemeal: () => { const q = ui.sheet; save('fm_meal_save', { p_id: q.id, p_name: q.name, p_minutes: parseInt(q.minutes) || 0, p_art: q.art, p_foods: q.foods, p_steps: q.steps, p_notes: q.notes }, () => open('book')); }, delmeal: () => save('fm_meal_remove', { p_id: ui.sheet.id }, () => open('book')),
  // people
  person: v => { const go = () => { const p = v && member(v); open('person', p ? { id: p.id, name: p.name, avatar: p.avatar, allergies: p.allergies, dislikes: p.dislikes } : { id: null, name: '', avatar: AVATARS.find(a => !S.members.some(m => m.avatar === a)) || AVATARS[0], allergies: [], dislikes: [] }); }; v === S.me.id ? go() : withPin(go); },
  ppav: v => set({ avatar: v }), ppall: v => set({ allergies: flip(ui.sheet.allergies, v) }), ppdis: v => set({ dislikes: flip(ui.sheet.dislikes, v) }), saveperson: () => { const q = ui.sheet; save('fm_member_save', { p_id: q.id, p_name: q.name, p_avatar: q.avatar, p_allergies: q.allergies, p_dislikes: q.dislikes }); }, delperson: () => sure('del') && save('fm_member_remove', { p_id: ui.sheet.id }),
  helper: v => { const id = ui.sheet.id, n = member(id).name; quick('fm_role', { p_id: id, p_role: v }, s => { s.members.find(m => m.id === id).is_helper = v === 'helper'; }).then(s => s && toast(v === 'helper' ? `${n} is a helper now.` : `${n} can vote now.`)); },
  makemom: () => { const id = ui.sheet.id; sure('mom') && save('fm_role', { p_id: id, p_role: 'mom' }, () => toast(id === S.me.id ? 'You are Mom now.' : `${member(id).name} is Mom now. Open the app on their phone to choose a PIN.`)); },
  resetpin: () => sure('pin') && save('fm_pin_reset', {}, () => toast('Mom can choose a new PIN on her phone now.')),
  trip: () => withPin(() => open('trip', { ids: S.members.filter(m => m.place !== 1 || m.id === S.me.id).map(m => m.id) })), going: v => set({ ids: flip(ui.sheet.ids, v) }), tripgo: () => save('fm_trip', { p_members: ui.sheet.ids }), triphome: () => save('fm_trip', { p_members: [] }),
  invite: () => withPin(() => open('invite')), newcode: () => quick('fm_new_code'), copy: async () => { const t = `Join ${S.family.name} and vote for what we eat: ${location.origin}${location.pathname}#join-${S.family.code}\nFamily code: ${S.family.code}`; try { await navigator.clipboard.writeText(t); toast('Copied. Paste it to your family.'); } catch { toast(`Family code: ${S.family.code}`); } },
  unlock: () => withPin(() => open('profile')), lock: () => { closeSheet(); send('fm_lock', {}, s => { s.me.open = false; }).then(() => toast('Your controls are locked.'), tell); },
  newpin: () => open('pin', { title: 'Your PIN now', pin: '', done: async old => open('pin', { title: 'Your new PIN', pin: '', done: async pin => { try { await send('fm_new_pin', { p_old: old, p_new: pin }); closeSheet(); toast('Your PIN is changed.'); } catch (e) { if (e.code === 'BAD_PIN') { closeSheet(); toast('Your current PIN was not right.'); } else throw e; } } }) }),
  leave: () => { const t = store.token; signOut(); render(); call('fm_leave', { p_token: t }).catch(() => { }); },
  key: async v => { const q = ui.sheet; if (q.busy) return; if (v === 'del') return set({ pin: q.pin.slice(0, -1) }); if (v !== 'ok') return q.pin.length < 6 && set({ pin: q.pin + v }); if (q.pin.length < 4) return set({ err: '' }), ui.sheet.err = ERR.PIN_SHAPE, drawSheet();
    q.busy = true; try { await q.done(q.pin); if (ui.sheet === q) closeSheet(); } catch (e) { q.busy = false; q.pin = ''; q.err = say(e.code) || ERR.OFFLINE; if (ui.sheet === q) drawPin(); } },
  // joining
  jav: v => { ui.join.avatar = v; render(); }, back: () => { ui.join.step = 'who'; ui.join.err = ''; render(); }, iamnew: () => { ui.join.step = 'new'; ui.join.err = ''; render(); },
  iam: v => { const m = ui.join.members.find(x => x.id === v), go = pin => call('fm_join', { p_code: ui.join.code, p_member: v, p_name: null, p_avatar: null, p_pin: pin }).then(r => enter(r.token)); m.pin ? (ui.sheet = { n: 'pin', pin: '', done: go }, drawPin()) : go(null).catch(joinErr); },
};
const drawPin = () => { sheetEl.dataset.n = 'pin'; morph(sheetEl, SHEETS.pin(ui.sheet)); if (!sheetEl.open) sheetEl.showModal(); };
const joinErr = e => { if (ui.join) { ui.join.err = say(e.code) || ERR.OFFLINE; render(); } };
const FORM = {
  shop: () => { const i = $('#shop-new'), v = i.value.trim(); if (v) { i.value = ''; quick('fm_shop_add', { p_name: v }); } },
  code: () => { const c = $('#jn-code').value.trim(); if (!c) return; return call('fm_look', { p_code: c }).then(r => { Object.assign(ui.join, { code: c, family: r.family, members: r.members, step: 'who', err: '' }); render(); scrollTo(0, 0); }); },
  new: () => { const name = $('#jn-name').value; if (!name.trim()) throw { code: 'BAD_INPUT' }; return call('fm_join', { p_code: ui.join.code, p_member: null, p_name: name, p_avatar: ui.join.avatar, p_pin: null }).then(r => enter(r.token)).then(() => { ACT.person(S.me.id); toast('Welcome! Add any allergies so everyone knows.'); }); },
  setup: () => call('fm_setup', { p_setup: $('#su-key').value, p_family: $('#su-fam').value, p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Lagos', p_name: $('#su-name').value, p_avatar: ui.join.avatar, p_pin: $('#su-pin').value }).then(r => enter(r.token)).then(() => open('invite')),
};
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) ACT[b.dataset.a](b.dataset.v); });
document.addEventListener('submit', async e => { e.preventDefault(); const f = e.target, b = f.querySelector('.btn'); if (b.disabled) return; b.disabled = true; try { await FORM[f.dataset.f](); } catch (x) { joinErr(x); } finally { b.disabled = false; } });
document.addEventListener('input', e => { const k = e.target.dataset?.s; if (k && ui.sheet) { ui.sheet[k] = e.target.value; ui.sheet.err = ''; drawSheet(); } });
document.addEventListener('keydown', e => { if (ui.sheet?.n === 'pin' && /^(\d|Backspace)$/.test(e.key)) { e.preventDefault(); ACT.key(e.key === 'Backspace' ? 'del' : e.key); } });

// ---------- start ----------
(async () => {
  const code = location.hash.match(/^#join-([\w-]+)$/)?.[1]; if (code) history.replaceState(null, '', location.pathname);
  if (store.token) { try { return take(await call('fm_state', { p_token: store.token })); } catch (e) { if (e.code !== 'SIGNED_OUT') { app.innerHTML = '<p class="boot">No connection. Trying again…</p>'; return setTimeout(() => location.reload(), 5000); } } }
  signOut(); ui.join.code = code; render();
  try { if (!(await call('fm_hello')).ready) { ui.join.step = 'setup'; render(); } } catch (e) { joinErr(e); }
})();
