-- Run on a NEW, empty PostgreSQL database only. No access via the Supabase Data API.
BEGIN;
DO $$
BEGIN
 IF to_regclass('public.catalog_entries') IS NOT NULL OR to_regclass('public.source_items') IS NOT NULL
    OR (to_regclass('public.accounts') IS NOT NULL AND to_regclass('public.cinevo_personal') IS NULL) THEN
    RAISE EXCEPTION 'Expected an empty Cinevo personal database; legacy database left untouched';
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.viewer_profiles (
 id varchar(36) PRIMARY KEY, retired boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.accounts (
 id varchar(36) PRIMARY KEY, email varchar(254) UNIQUE NOT NULL, name varchar(60) NOT NULL,
 password_hash varchar(255) NOT NULL, profile_id varchar(36) UNIQUE NOT NULL REFERENCES public.viewer_profiles(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.account_sessions (
 token_hash varchar(64) PRIMARY KEY, account_id varchar(36) NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS personal_session_account ON public.account_sessions(account_id);
CREATE INDEX IF NOT EXISTS personal_session_expiry ON public.account_sessions(expires_at);
CREATE TABLE IF NOT EXISTS public.auth_rate_limits (
 bucket varchar(64), "window" bigint, hits integer NOT NULL, expires_at timestamptz NOT NULL, PRIMARY KEY(bucket,"window")
);
CREATE INDEX IF NOT EXISTS personal_rate_expiry ON public.auth_rate_limits(expires_at);
CREATE TABLE IF NOT EXISTS public.cinevo_personal (
 profile_id varchar(36) REFERENCES public.viewer_profiles(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('saved','history','likes','settings')), slug varchar(300) NOT NULL,
 value jsonb NOT NULL CHECK(jsonb_typeof(value)='object' AND octet_length(value::text)<=16384),
 version bigint NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(profile_id,kind,slug)
);
CREATE INDEX IF NOT EXISTS personal_recent ON public.cinevo_personal(profile_id,kind,updated_at DESC);
DO $$
DECLARE t text; r text;
BEGIN
 FOREACH t IN ARRAY ARRAY['viewer_profiles','accounts','account_sessions','auth_rate_limits','cinevo_personal'] LOOP
   EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC',t);
   FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
     IF EXISTS(SELECT FROM pg_roles WHERE rolname=r) THEN
       EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I',t,r);
     END IF;
   END LOOP;
 END LOOP;
END $$;
-- Serialize bounded changes per profile. Only the server supplies the authenticated profile.
CREATE OR REPLACE FUNCTION public.cinevo_save(p_profile text,p_kind text,p_item jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE
 p_slug text := p_item->>'slug';
 event_id bigint := coalesce((p_item#>>'{progress,event_version}')::bigint,0);
 previous jsonb;
 prior_id bigint;
 cap int := CASE p_kind WHEN 'history' THEN 40 WHEN 'settings' THEN 1 ELSE 150 END;
BEGIN
 PERFORM 1 FROM public.viewer_profiles WHERE id=p_profile FOR UPDATE;
 IF p_kind='history' THEN
   SELECT value->'progress',version INTO previous,prior_id FROM public.cinevo_personal
    WHERE profile_id=p_profile AND kind='history' AND slug=p_slug;
   IF prior_id>=event_id THEN RETURN false; END IF;
   IF p_item#>>'{progress,position}' IS NULL AND previous->>'server'=p_item#>>'{progress,server}'
      AND previous->>'episode_slug'=p_item#>>'{progress,episode_slug}' THEN
     p_item=jsonb_set(p_item,'{progress}',previous || ((p_item->'progress') - 'position' - 'duration' - 'completed'));
   END IF;
   p_item=jsonb_set(p_item,'{progress,updated_at}',to_jsonb(clock_timestamp()));
 END IF;
 INSERT INTO public.cinevo_personal(profile_id,kind,slug,value,version) VALUES(p_profile,p_kind,p_slug,p_item,event_id)
 ON CONFLICT(profile_id,kind,slug) DO UPDATE SET value=excluded.value,version=excluded.version,updated_at=clock_timestamp();
 DELETE FROM public.cinevo_personal WHERE profile_id=p_profile AND kind=p_kind AND slug IN
   (SELECT slug FROM public.cinevo_personal WHERE profile_id=p_profile AND kind=p_kind ORDER BY updated_at DESC,slug OFFSET cap);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.cinevo_save(text,text,jsonb) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
   IF EXISTS(SELECT FROM pg_roles WHERE rolname=r) THEN
     EXECUTE format('REVOKE ALL ON FUNCTION public.cinevo_save(text,text,jsonb) FROM %I',r);
   END IF;
 END LOOP;
END $$;
COMMIT;
