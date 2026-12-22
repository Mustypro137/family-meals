#!/bin/bash
# Fresh local database with the setup key TEST-SETUP. OLD=1 stops at the first version, to test the update.
set -e; D=${FMDB:-fm}; cd "$(dirname "$0")/.."; P="psql -h /var/tmp/fmpg -p 5499 -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "drop database if exists $D with (force)" -c "create database $D"
$P -d $D -1 -f test/local.sql -f supabase/schema.sql -f supabase/seed.sql $([ -z "$OLD" ] && echo "-f supabase/002_roles_groups_recipes.sql -f supabase/003_recipe_drafts.sql")
$P -d $D -c "insert into family_meals.family (setup_hash) values (family_meals.hash('TEST-SETUP'))"
