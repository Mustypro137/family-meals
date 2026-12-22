# Family meals
A private meal app for one family. Plain HTML, CSS and JavaScript on the phone, Supabase behind it.

- `index.html`, `styles.css`, `app.js`, `art.js` – the app. All food pictures are drawn in `art.js`.
- `config.js` – the Supabase address and publishable key. Both are safe to be public.
- `supabase/schema.sql`, `supabase/seed.sql` – private tables, server rules, 20 starter meals.
- `supabase/002_roles_groups_recipes.sql`, `supabase/003_recipe_drafts.sql` – owner, helpers, recipes, and the Home and Ivory Coast groups.
- `test/` – server rule tests, an update test and two tests on simulated phones.

## Go live
1. Run `schema.sql`, `seed.sql`, `002_…sql` and `003_…sql`, in that order, on the Supabase project.
2. Add a one-time setup key: `insert into family_meals.family (setup_hash) values (family_meals.hash('YOUR-KEY-IN-CAPITALS'));`
3. Fill in `config.js`, publish this repository with GitHub Pages (branch `main`, folder `/`), and open it on the owner's phone.

## Security
Tables are in a schema phones cannot reach, with row level security on and no policies. Phones only call `fm_*` functions,
which check a secret phone token. Mom and the owner each have their own PIN, checked on the server. Wrong codes and PINs are limited.
