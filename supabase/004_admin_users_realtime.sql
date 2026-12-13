-- Admin page user list mirrors Supabase profiles in real time.
-- Run once in Supabase Dashboard > SQL Editor (project Finance Tracking).
-- Requires public.is_admin() from 001_balasan_saran.sql.

DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
CREATE POLICY "Admins can view all profiles"
  ON public.profiles FOR SELECT
  USING (public.is_admin());

-- Stream profile inserts, updates, and deletes to the admin page.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'profiles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
  END IF;
END $$;

-- One live list for the admin page: every auth user with profile and plan.
-- Deleted auth users disappear because the list starts from auth.users.
CREATE OR REPLACE FUNCTION public.admin_list_users()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Hanya admin.', 'users', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object(
    'ok', true,
    'users', COALESCE((
      SELECT jsonb_agg(row ORDER BY row.created_at DESC)
      FROM (
        SELECT
          u.id,
          u.email,
          COALESCE(p.full_name, u.raw_user_meta_data->>'full_name', split_part(u.email, '@', 1)) AS full_name,
          COALESCE(p.avatar_url, '') AS avatar_url,
          u.created_at,
          u.last_sign_in_at AS last_login_at,
          COALESCE(l.plan, 'trial') AS plan,
          l.trial_ends_at,
          l.activated_at,
          (COALESCE(l.plan, 'trial') = 'lifetime'
            OR (l.trial_ends_at IS NOT NULL AND l.trial_ends_at > now())) AS is_active
        FROM auth.users u
        LEFT JOIN public.profiles p ON p.id = u.id
        LEFT JOIN public.licenses l ON l.user_id = u.id
      ) row
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_list_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users() TO authenticated;

-- Stream license changes too, so trial to lifetime updates live.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'licenses'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.licenses;
  END IF;
END $$;
