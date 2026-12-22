-- Stand-ins for the parts Supabase provides, for local tests only.
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
create schema if not exists extensions; create schema realtime;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql as
$$ select pg_notify('rt', jsonb_build_object('topic', topic, 'event', event, 'payload', payload)::text) $$;
