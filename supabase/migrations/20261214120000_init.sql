-- Raifchat: Instagram comment auto-responder (comment reply and/or DM)
-- Multi-user: each user connects their own Instagram account and manages up to 20 active posts.

-- ---------------------------------------------------------------------------
-- Profiles + invite-only signup
-- ---------------------------------------------------------------------------
CREATE TABLE public.ar_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  is_admin BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.ar_invites (
  code TEXT PRIMARY KEY DEFAULT substr(md5(gen_random_uuid()::text), 1, 12),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  note TEXT,
  used_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Signup rule: the very first account becomes admin. Every later account
-- must carry a valid unused invite code in its signup metadata.
CREATE OR REPLACE FUNCTION public.ar_handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT := NEW.raw_user_meta_data->>'invite_code';
  v_first BOOLEAN;
BEGIN
  LOCK TABLE public.ar_profiles IN EXCLUSIVE MODE;
  SELECT NOT EXISTS (SELECT 1 FROM public.ar_profiles) INTO v_first;

  IF NOT v_first THEN
    UPDATE public.ar_invites
       SET used_by = NEW.id, used_at = now()
     WHERE code = v_code AND used_by IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVITE_INVALID';
    END IF;
  END IF;

  INSERT INTO public.ar_profiles (id, email, is_admin) VALUES (NEW.id, NEW.email, v_first);
  RETURN NEW;
END;
$$;

CREATE TRIGGER ar_on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.ar_handle_new_user();

CREATE OR REPLACE FUNCTION public.ar_is_admin()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT coalesce((SELECT is_admin FROM public.ar_profiles WHERE id = auth.uid()), false) $$;

ALTER TABLE public.ar_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own profile" ON public.ar_profiles FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.ar_is_admin());

ALTER TABLE public.ar_invites ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins read invites" ON public.ar_invites FOR SELECT TO authenticated USING (public.ar_is_admin());
CREATE POLICY "admins create invites" ON public.ar_invites FOR INSERT TO authenticated
  WITH CHECK (public.ar_is_admin() AND created_by = auth.uid() AND used_by IS NULL);
CREATE POLICY "admins delete unused invites" ON public.ar_invites FOR DELETE TO authenticated
  USING (public.ar_is_admin() AND used_by IS NULL);

-- ---------------------------------------------------------------------------
-- Connected Instagram accounts. Tokens live in a separate table that only
-- the edge functions (service role) can read.
-- ---------------------------------------------------------------------------
CREATE TABLE public.ar_ig_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  ig_user_id TEXT NOT NULL UNIQUE,
  username TEXT,
  token_expires_at TIMESTAMPTZ,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.ar_ig_tokens (
  account_id UUID PRIMARY KEY REFERENCES public.ar_ig_accounts(id) ON DELETE CASCADE,
  access_token TEXT NOT NULL,
  refreshed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.ar_oauth_states (
  state TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  return_to TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.ar_ig_accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own account read" ON public.ar_ig_accounts FOR SELECT TO authenticated USING (owner_id = auth.uid());
CREATE POLICY "own account delete" ON public.ar_ig_accounts FOR DELETE TO authenticated USING (owner_id = auth.uid());

ALTER TABLE public.ar_ig_tokens ENABLE ROW LEVEL SECURITY;      -- no policies: service role only
ALTER TABLE public.ar_oauth_states ENABLE ROW LEVEL SECURITY;   -- no policies: service role only

-- ---------------------------------------------------------------------------
-- Automations: one per post
-- ---------------------------------------------------------------------------
CREATE TABLE public.ar_automations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.ar_ig_accounts(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL,
  permalink TEXT,
  caption TEXT,
  thumbnail_url TEXT,
  enabled BOOLEAN NOT NULL DEFAULT true,
  match_mode TEXT NOT NULL DEFAULT 'any' CHECK (match_mode IN ('any', 'keywords')),
  keywords TEXT[] NOT NULL DEFAULT '{}',
  action TEXT NOT NULL DEFAULT 'both' CHECK (action IN ('reply', 'dm', 'both')),
  reply_texts TEXT[] NOT NULL DEFAULT '{}',
  dm_text TEXT NOT NULL DEFAULT '',
  once_per_user BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, media_id),
  CHECK (match_mode = 'any' OR cardinality(keywords) > 0),
  CHECK (action = 'dm' OR cardinality(reply_texts) > 0),
  CHECK (action = 'reply' OR length(trim(dm_text)) > 0)
);

CREATE INDEX idx_ar_automations_lookup ON public.ar_automations(account_id, media_id) WHERE enabled;

-- Max 20 active posts per account
CREATE OR REPLACE FUNCTION public.ar_enforce_limit()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.enabled AND (
    SELECT count(*) FROM public.ar_automations
     WHERE account_id = NEW.account_id AND enabled AND id <> NEW.id
  ) >= 20 THEN
    RAISE EXCEPTION 'LIMIT_20';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ar_automations_limit
BEFORE INSERT OR UPDATE ON public.ar_automations
FOR EACH ROW EXECUTE FUNCTION public.ar_enforce_limit();

ALTER TABLE public.ar_automations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own automations all" ON public.ar_automations FOR ALL TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (
    owner_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.ar_ig_accounts a WHERE a.id = account_id AND a.owner_id = auth.uid())
  );

-- ---------------------------------------------------------------------------
-- Activity log (also the dedupe guard: one row per comment)
-- ---------------------------------------------------------------------------
CREATE TABLE public.ar_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  automation_id UUID NOT NULL REFERENCES public.ar_automations(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  comment_id TEXT NOT NULL UNIQUE,
  commenter_id TEXT,
  commenter_username TEXT,
  comment_text TEXT,
  matched BOOLEAN NOT NULL DEFAULT false,
  skipped_reason TEXT,
  replied BOOLEAN NOT NULL DEFAULT false,
  dm_sent BOOLEAN NOT NULL DEFAULT false,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_ar_events_automation ON public.ar_events(automation_id, created_at DESC);
CREATE INDEX idx_ar_events_commenter ON public.ar_events(automation_id, commenter_id) WHERE matched;

ALTER TABLE public.ar_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own events read" ON public.ar_events FOR SELECT TO authenticated USING (owner_id = auth.uid());
