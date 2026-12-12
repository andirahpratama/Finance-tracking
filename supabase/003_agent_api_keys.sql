-- 003: API key agent yang aman (perbaikan audit 12 Des 2026)
-- Kunci lama hanya user ID di-encode base64, bisa dipalsukan siapa pun.
-- Sekarang kunci acak panjang, server hanya menyimpan hash SHA-256-nya.

CREATE TABLE IF NOT EXISTS public.agent_api_keys (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_agent_api_keys_user ON public.agent_api_keys(user_id);
ALTER TABLE public.agent_api_keys ENABLE ROW LEVEL SECURITY;
-- Tanpa policy: tidak ada akses langsung dari anon/authenticated.
-- Semua lewat fungsi security definer di bawah.

CREATE OR REPLACE FUNCTION public.register_agent_key(p_key_hash TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'login diperlukan'; END IF;
  IF p_key_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'format hash salah'; END IF;
  UPDATE public.agent_api_keys SET revoked_at = now()
    WHERE user_id = auth.uid() AND revoked_at IS NULL AND key_hash <> p_key_hash;
  INSERT INTO public.agent_api_keys (user_id, key_hash)
  VALUES (auth.uid(), p_key_hash)
  ON CONFLICT (key_hash) DO UPDATE SET revoked_at = NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_agent_key(p_key_hash TEXT)
RETURNS UUID
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  SELECT user_id FROM public.agent_api_keys
  WHERE key_hash = p_key_hash AND revoked_at IS NULL
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.register_agent_key(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_agent_key(TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.verify_agent_key(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_agent_key(TEXT) TO anon, authenticated, service_role;
