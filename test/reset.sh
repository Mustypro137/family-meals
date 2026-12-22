#!/bin/bash
# Fresh local database with the setup key TEST-SETUP
set -e; D=${FMDB:-fm}; cd "$(dirname "$0")/.."; P="psql -h /var/tmp/fmpg -p 5499 -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "drop database if exists $D with (force)" -c "create database $D"
$P -d $D -1 -f test/local.sql -f supabase/schema.sql -f supabase/seed.sql
$P -d $D -c "insert into family_meals.family (setup_hash) values (family_meals.hash('TEST-SETUP'))"
