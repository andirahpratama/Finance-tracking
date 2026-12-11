-- ==============================================================================
-- FINANCE TRACKING - MIGRASI 002: LISENSI (TRIAL 7 HARI + LIFETIME)
-- ==============================================================================
-- Akun Supabase yang benar: razor (Finance Tracking + Affiliate Data Analytic).
-- JANGAN jalankan di akun Supabase lain.
-- Aman dijalankan ulang (idempotent). Backfill lifetime user lama hanya
-- berjalan sekali, dijaga tabel penanda license_migration_state, supaya
-- menjalankan ulang file ini tidak mengubah user trial menjadi lifetime.
--
-- Keputusan aa:
-- - User baru: trial 7 hari sejak daftar.
-- - Semua user yang sudah terdaftar sebelum migrasi ini: otomatis lifetime.
-- - Admin aktivasi lifetime langsung per email setelah pembayaran manual.
-- - Kunci sekali pakai format FIN-XXXX-XXXX-XXXX sebagai cadangan.
-- - Pembayaran manual dulu, gateway menyusul lewat fungsi bersama
--   activate_lifetime_for_user yang hanya boleh dipanggil service_role.
-- - Mode tamu DIHAPUS (keputusan aa 11 Des 2026). Semua pengguna wajib
--   daftar akun, lalu trial 7 hari. Tidak ada jalur masuk tanpa akun.
-- - Trial habis: aplikasi terkunci, data masih bisa dibaca dan diekspor
--   selama masa tenggang 30 hari sejak trial berakhir. Lewat 30 hari dan
--   belum aktivasi, data pengguna DIHAPUS permanen dari database supaya
--   database tidak penuh, lewat fungsi purge_expired_trial_users.
-- - User lama lifetime dan semua user lifetime TIDAK PERNAH dihapus.
--   Admin juga tidak pernah dihapus fungsi pembersihan ini.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. TABEL LISENSI PER USER
CREATE TABLE IF NOT EXISTS public.licenses (
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE PRIMARY KEY,
  email TEXT,
  plan TEXT NOT NULL DEFAULT 'trial' CHECK (plan IN ('trial', 'lifetime')),
  trial_ends_at TIMESTAMP WITH TIME ZONE,
  activated_at TIMESTAMP WITH TIME ZONE,
  activated_by TEXT,
  source TEXT CHECK (source IN ('existing_user', 'trial', 'admin', 'key', 'webhook')),
  note TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 2. TABEL KUNCI LISENSI (yang disimpan hanya hash SHA-256, bukan kunci asli)
CREATE TABLE IF NOT EXISTS public.license_keys (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  note TEXT,
  created_by TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  expires_at TIMESTAMP WITH TIME ZONE,
  used_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  used_at TIMESTAMP WITH TIME ZONE
);

-- 3. TABEL PERCOBAAN AKTIVASI (untuk batas percobaan kunci)
CREATE TABLE IF NOT EXISTS public.license_activation_attempts (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  success BOOLEAN NOT NULL DEFAULT false,
  reason TEXT,
  attempted_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_license_attempts_user_time
  ON public.license_activation_attempts(user_id, attempted_at DESC);
CREATE INDEX IF NOT EXISTS idx_license_keys_prefix
  ON public.license_keys(key_prefix);

-- 3b. LOG PENGHAPUSAN DATA TRIAL KEDALUWARSA
-- Hanya hash email dan jumlah baris, tanpa data keuangan dan tanpa email
-- asli, supaya ada bukti pembersihan berjalan tanpa menyimpan data pribadi.
CREATE TABLE IF NOT EXISTS public.license_deletion_log (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  email_hash TEXT NOT NULL,
  trial_ends_at TIMESTAMP WITH TIME ZONE,
  transactions_deleted INT NOT NULL DEFAULT 0,
  categories_deleted INT NOT NULL DEFAULT 0,
  deleted_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 4. TABEL PENANDA BACKFILL SEKALI JALAN
CREATE TABLE IF NOT EXISTS public.license_migration_state (
  id INT PRIMARY KEY CHECK (id = 1),
  backfill_done_at TIMESTAMP WITH TIME ZONE
);

-- 5. FUNGSI ADMIN (buat ulang agar migrasi ini berdiri sendiri,
--    definisi sama dengan migrasi 001)
CREATE TABLE IF NOT EXISTS public.admin_users (
  email TEXT PRIMARY KEY,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- 6. FUNGSI BERSAMA AKTIVASI LIFETIME
-- Dipakai jalur admin, kunci, dan webhook pembayaran masa depan.
-- Execute dicabut dari anon dan authenticated di bagian bawah, jadi hanya
-- service_role (webhook server) dan fungsi SECURITY DEFINER lain yang bisa.
CREATE OR REPLACE FUNCTION public.activate_lifetime_for_user(
  p_user_id UUID,
  p_source TEXT,
  p_actor TEXT DEFAULT NULL,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT;
BEGIN
  SELECT email INTO v_email FROM auth.users WHERE id = p_user_id;
  IF v_email IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'User tidak ditemukan.');
  END IF;

  INSERT INTO public.licenses (user_id, email, plan, trial_ends_at, activated_at, activated_by, source, note)
  VALUES (p_user_id, v_email, 'lifetime', NULL, now(), p_actor, p_source, p_note)
  ON CONFLICT (user_id) DO UPDATE SET
    email = EXCLUDED.email,
    plan = 'lifetime',
    activated_at = now(),
    activated_by = EXCLUDED.activated_by,
    source = EXCLUDED.source,
    note = COALESCE(EXCLUDED.note, public.licenses.note),
    updated_at = now();

  RETURN jsonb_build_object('ok', true, 'plan', 'lifetime', 'email', v_email);
END;
$$;

-- 7. STATUS LISENSI SAYA (dipanggil aplikasi setelah login)
CREATE OR REPLACE FUNCTION public.get_my_license()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_row public.licenses%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Belum login.');
  END IF;

  -- Jaring pengaman: user login yang belum punya baris lisensi dibuatkan
  -- trial 7 hari dari sekarang. User lama sudah lifetime dari backfill,
  -- jadi jalur ini hanya menyentuh user yang benar-benar baru atau terlewat.
  INSERT INTO public.licenses (user_id, email, plan, trial_ends_at, source)
  SELECT v_uid, email, 'trial', now() + interval '7 days', 'trial'
  FROM auth.users WHERE id = v_uid
  ON CONFLICT (user_id) DO NOTHING;

  SELECT * INTO v_row FROM public.licenses WHERE user_id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'plan', v_row.plan,
    'trial_ends_at', v_row.trial_ends_at,
    'activated_at', v_row.activated_at,
    'is_active', (v_row.plan = 'lifetime' OR (v_row.trial_ends_at IS NOT NULL AND v_row.trial_ends_at > now())),
    'days_left', CASE
      WHEN v_row.plan = 'lifetime' THEN NULL
      ELSE GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_row.trial_ends_at - now())) / 86400)::INT)
    END,
    'data_deletes_at', CASE
      WHEN v_row.plan = 'lifetime' OR v_row.trial_ends_at IS NULL THEN NULL
      ELSE v_row.trial_ends_at + interval '30 days'
    END,
    'grace_days_left', CASE
      WHEN v_row.plan = 'lifetime' OR v_row.trial_ends_at IS NULL THEN NULL
      ELSE GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_row.trial_ends_at + interval '30 days' - now())) / 86400)::INT)
    END
  );
END;
$$;

-- 8. PENANDA LISENSI AKTIF (dipakai policy RLS penegakan di bawah)
CREATE OR REPLACE FUNCTION public.has_active_license()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.licenses
    WHERE user_id = auth.uid()
      AND (plan = 'lifetime' OR (trial_ends_at IS NOT NULL AND trial_ends_at > now()))
  );
$$;

-- 9. AKTIVASI DENGAN KUNCI FIN-XXXX-XXXX-XXXX
-- Batas: maksimal 5 percobaan gagal dalam 1 jam per user.
CREATE OR REPLACE FUNCTION public.activate_with_key(p_key TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_email TEXT;
  v_hash TEXT;
  v_key public.license_keys%ROWTYPE;
  v_failed INT;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Silakan login dulu sebelum aktivasi.');
  END IF;
  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;

  SELECT count(*) INTO v_failed
  FROM public.license_activation_attempts
  WHERE user_id = v_uid AND success = false
    AND attempted_at > now() - interval '1 hour';
  IF v_failed >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Terlalu banyak percobaan gagal. Coba lagi satu jam lagi.');
  END IF;

  v_hash := encode(digest(upper(trim(coalesce(p_key, ''))), 'sha256'), 'hex');
  SELECT * INTO v_key FROM public.license_keys WHERE key_hash = v_hash FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.license_activation_attempts (user_id, email, success, reason)
    VALUES (v_uid, v_email, false, 'key_not_found');
    RETURN jsonb_build_object('ok', false, 'message', 'Kunci tidak ditemukan. Periksa lagi kuncinya.');
  END IF;

  IF v_key.used_at IS NOT NULL THEN
    INSERT INTO public.license_activation_attempts (user_id, email, success, reason)
    VALUES (v_uid, v_email, false, 'key_already_used');
    RETURN jsonb_build_object('ok', false, 'message', 'Kunci ini sudah pernah dipakai.');
  END IF;

  IF v_key.expires_at IS NOT NULL AND v_key.expires_at <= now() THEN
    INSERT INTO public.license_activation_attempts (user_id, email, success, reason)
    VALUES (v_uid, v_email, false, 'key_expired');
    RETURN jsonb_build_object('ok', false, 'message', 'Kunci ini sudah kedaluwarsa.');
  END IF;

  UPDATE public.license_keys SET used_by = v_uid, used_at = now() WHERE id = v_key.id;
  PERFORM public.activate_lifetime_for_user(v_uid, 'key', v_email, v_key.note);
  INSERT INTO public.license_activation_attempts (user_id, email, success, reason)
  VALUES (v_uid, v_email, true, 'key_activated');

  RETURN jsonb_build_object('ok', true, 'plan', 'lifetime', 'message', 'Aktivasi berhasil. Akun Anda lifetime.');
END;
$$;

-- 10. ADMIN: AKTIVASI LIFETIME PER EMAIL (setelah pembayaran manual)
CREATE OR REPLACE FUNCTION public.admin_activate_lifetime(p_email TEXT, p_note TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Hanya admin yang boleh aktivasi.');
  END IF;

  SELECT id INTO v_user_id FROM auth.users
  WHERE lower(email) = lower(trim(coalesce(p_email, '')))
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Email belum terdaftar. Minta pembeli daftar akun dulu, lalu aktivasi lagi.');
  END IF;

  RETURN public.activate_lifetime_for_user(
    v_user_id, 'admin', auth.jwt() ->> 'email', p_note
  ) || jsonb_build_object('message', 'Lifetime aktif untuk ' || lower(trim(p_email)) || '.');
END;
$$;

-- 11. ADMIN: BUAT KUNCI BARU (kunci asli hanya tampil sekali di hasil fungsi ini)
CREATE OR REPLACE FUNCTION public.admin_generate_license_key(p_note TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw TEXT;
  v_key TEXT;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Hanya admin yang boleh membuat kunci.');
  END IF;

  v_raw := upper(encode(gen_random_bytes(6), 'hex'));
  v_key := 'FIN-' || substr(v_raw, 1, 4) || '-' || substr(v_raw, 5, 4) || '-' || substr(v_raw, 9, 4);

  INSERT INTO public.license_keys (key_hash, key_prefix, note, created_by)
  VALUES (
    encode(digest(v_key, 'sha256'), 'hex'),
    substr(v_key, 1, 8),
    p_note,
    auth.jwt() ->> 'email'
  );

  RETURN jsonb_build_object('ok', true, 'key', v_key, 'message', 'Simpan kunci ini sekarang, tidak bisa ditampilkan lagi.');
END;
$$;

-- 12. ADMIN: DAFTAR KUNCI (metadata saja, tanpa hash dan tanpa kunci asli)
CREATE OR REPLACE FUNCTION public.admin_list_license_keys()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Hanya admin.');
  END IF;
  RETURN jsonb_build_object('ok', true, 'keys', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'prefix', k.key_prefix,
      'note', k.note,
      'created_at', k.created_at,
      'used_at', k.used_at,
      'used_by_email', u.email
    ) ORDER BY k.created_at DESC)
    FROM public.license_keys k
    LEFT JOIN auth.users u ON u.id = k.used_by
  ), '[]'::jsonb));
END;
$$;

-- 13. TRIGGER USER BARU: TRIAL 7 HARI SEJAK DAFTAR
CREATE OR REPLACE FUNCTION public.handle_new_user_license()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.licenses (user_id, email, plan, trial_ends_at, source)
  VALUES (NEW.id, NEW.email, 'trial', now() + interval '7 days', 'trial')
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_license ON auth.users;
CREATE TRIGGER on_auth_user_created_license
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_license();

-- 14. BACKFILL SEKALI JALAN: SEMUA USER LAMA OTOMATIS LIFETIME
DO $$
BEGIN
  INSERT INTO public.license_migration_state (id, backfill_done_at)
  VALUES (1, NULL) ON CONFLICT (id) DO NOTHING;

  IF (SELECT backfill_done_at FROM public.license_migration_state WHERE id = 1) IS NULL THEN
    INSERT INTO public.licenses (user_id, email, plan, activated_at, activated_by, source, note)
    SELECT id, email, 'lifetime', now(), 'migration_002', 'existing_user',
           'User terdaftar sebelum migrasi lisensi, otomatis lifetime.'
    FROM auth.users
    ON CONFLICT (user_id) DO NOTHING;

    UPDATE public.license_migration_state SET backfill_done_at = now() WHERE id = 1;
  END IF;
END $$;

-- 15. TRIGGER updated_at
CREATE OR REPLACE FUNCTION public.set_license_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_licenses_updated_at ON public.licenses;
CREATE TRIGGER trg_licenses_updated_at
  BEFORE UPDATE ON public.licenses
  FOR EACH ROW EXECUTE FUNCTION public.set_license_updated_at();

-- 16. ROW LEVEL SECURITY
ALTER TABLE public.licenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.license_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.license_activation_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.license_migration_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.license_deletion_log ENABLE ROW LEVEL SECURITY;
-- Log penghapusan: tidak ada policy baca untuk user biasa, admin boleh audit.
DROP POLICY IF EXISTS "Admins can view deletion log" ON public.license_deletion_log;
CREATE POLICY "Admins can view deletion log"
  ON public.license_deletion_log FOR SELECT TO authenticated
  USING (public.is_admin());
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;

-- Lisensi: user hanya membaca miliknya, admin membaca semua.
-- Tidak ada policy INSERT, UPDATE, DELETE untuk user biasa, jadi status
-- lisensi tidak bisa diubah dari browser. Semua perubahan lewat RPC di atas.
DROP POLICY IF EXISTS "Users can view their own license" ON public.licenses;
CREATE POLICY "Users can view their own license"
  ON public.licenses FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_admin());

-- Kunci: tidak ada policy sama sekali. Hanya RPC admin yang mengaksesnya.
-- Percobaan aktivasi: admin boleh membaca untuk audit.
DROP POLICY IF EXISTS "Admins can view activation attempts" ON public.license_activation_attempts;
CREATE POLICY "Admins can view activation attempts"
  ON public.license_activation_attempts FOR SELECT TO authenticated
  USING (public.is_admin());

-- 17. PENEGAKAN DI DATABASE
-- Trial habis: data tetap bisa dibaca dan diekspor, tapi menulis transaksi
-- dan kategori ditolak database, bukan hanya disembunyikan tampilan.
-- Policy RESTRICTIVE ini menempel di atas policy lama yang sudah ada.
DROP POLICY IF EXISTS "License required to write transactions" ON public.transactions;
CREATE POLICY "License required to write transactions"
  ON public.transactions AS RESTRICTIVE
  FOR INSERT TO authenticated
  WITH CHECK (public.has_active_license());

DROP POLICY IF EXISTS "License required to update transactions" ON public.transactions;
CREATE POLICY "License required to update transactions"
  ON public.transactions AS RESTRICTIVE
  FOR UPDATE TO authenticated
  USING (public.has_active_license())
  WITH CHECK (public.has_active_license());

DROP POLICY IF EXISTS "License required to delete transactions" ON public.transactions;
CREATE POLICY "License required to delete transactions"
  ON public.transactions AS RESTRICTIVE
  FOR DELETE TO authenticated
  USING (public.has_active_license());

DROP POLICY IF EXISTS "License required to write categories" ON public.categories;
CREATE POLICY "License required to write categories"
  ON public.categories AS RESTRICTIVE
  FOR INSERT TO authenticated
  WITH CHECK (public.has_active_license());

DROP POLICY IF EXISTS "License required to update categories" ON public.categories;
CREATE POLICY "License required to update categories"
  ON public.categories AS RESTRICTIVE
  FOR UPDATE TO authenticated
  USING (public.has_active_license())
  WITH CHECK (public.has_active_license());

DROP POLICY IF EXISTS "License required to delete categories" ON public.categories;
CREATE POLICY "License required to delete categories"
  ON public.categories AS RESTRICTIVE
  FOR DELETE TO authenticated
  USING (public.has_active_license());

-- 18. HAK EKSEKUSI FUNGSI
REVOKE ALL ON FUNCTION public.activate_lifetime_for_user(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_lifetime_for_user(UUID, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.get_my_license() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_license() TO authenticated;

REVOKE ALL ON FUNCTION public.activate_with_key(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activate_with_key(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_activate_lifetime(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_activate_lifetime(TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_generate_license_key(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_generate_license_key(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_list_license_keys() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_license_keys() TO authenticated;

REVOKE ALL ON FUNCTION public.has_active_license() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_active_license() TO authenticated;

-- 19. PEMBERSIHAN DATA TRIAL KEDALUWARSA LEWAT MASA TENGGANG 30 HARI
-- Keputusan aa 11 Des 2026. Kriteria yang sangat sempit, semuanya wajib:
-- plan trial, trial_ends_at sudah lewat lebih dari 30 hari, bukan lifetime,
-- bukan admin. User lama lifetime tidak akan pernah tersentuh karena plan
-- mereka lifetime. Fungsi ini hanya boleh dipanggil service_role atau
-- penjadwal database, tidak pernah dari browser.
-- p_dry_run true hanya menghitung calon tanpa menghapus, untuk uji aman.
CREATE OR REPLACE FUNCTION public.purge_expired_trial_users(
  p_dry_run BOOLEAN DEFAULT true,
  p_limit INT DEFAULT 100
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user RECORD;
  v_tx INT;
  v_cat INT;
  v_users INT := 0;
  v_total_tx INT := 0;
  v_total_cat INT := 0;
BEGIN
  FOR v_user IN
    SELECT l.user_id, l.email, l.trial_ends_at
    FROM public.licenses l
    WHERE l.plan = 'trial'
      AND l.trial_ends_at IS NOT NULL
      AND l.trial_ends_at <= now() - interval '30 days'
      AND NOT EXISTS (
        SELECT 1 FROM public.admin_users a
        WHERE lower(a.email) = lower(coalesce(l.email, ''))
      )
    ORDER BY l.trial_ends_at
    LIMIT GREATEST(1, LEAST(coalesce(p_limit, 100), 500))
    FOR UPDATE OF l SKIP LOCKED
  LOOP
    SELECT count(*) INTO v_tx FROM public.transactions WHERE user_id = v_user.user_id;
    SELECT count(*) INTO v_cat FROM public.categories WHERE user_id = v_user.user_id;
    v_users := v_users + 1;
    v_total_tx := v_total_tx + v_tx;
    v_total_cat := v_total_cat + v_cat;

    IF NOT p_dry_run THEN
      -- Catat dulu sebelum data hilang, hanya hash email dan jumlah baris.
      INSERT INTO public.license_deletion_log
        (email_hash, trial_ends_at, transactions_deleted, categories_deleted)
      VALUES (
        encode(digest(lower(coalesce(v_user.email, '')), 'sha256'), 'hex'),
        v_user.trial_ends_at, v_tx, v_cat
      );
      DELETE FROM public.transactions WHERE user_id = v_user.user_id;
      DELETE FROM public.categories WHERE user_id = v_user.user_id;
      DELETE FROM public.feedback WHERE user_id = v_user.user_id;
      DELETE FROM public.license_activation_attempts WHERE user_id = v_user.user_id;
      DELETE FROM public.profiles WHERE id = v_user.user_id;
      DELETE FROM public.licenses WHERE user_id = v_user.user_id;
      -- Terakhir akun loginnya, supaya email yang sama bisa daftar ulang
      -- dari nol bila suatu hari kembali. Cascade membersihkan sisa relasi.
      DELETE FROM auth.users WHERE id = v_user.user_id;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'dry_run', p_dry_run,
    'users', v_users,
    'transactions', v_total_tx,
    'categories', v_total_cat
  );
END;
$$;

REVOKE ALL ON FUNCTION public.purge_expired_trial_users(BOOLEAN, INT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_trial_users(BOOLEAN, INT)
  TO service_role;

-- 20. PENJADWALAN PEMBERSIHAN DI SUPABASE razor
-- Cara utama: pg_cron, jalan tiap hari jam 19:00 UTC, yaitu 02:00 WIB.
-- Blok ini tidak menggagalkan migrasi bila pg_cron belum tersedia di
-- project razor. Bila muncul NOTICE, aktifkan dulu lewat Dashboard
-- Supabase razor, menu Database, Extensions, cari pg_cron, aktifkan,
-- lalu jalankan ulang bagian 20 ini saja.
-- Uji aman sebelum jadwal aktif: SELECT public.purge_expired_trial_users(true);
-- Hasil dry_run menunjukkan calon user dan jumlah data tanpa menghapus.
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron belum bisa diaktifkan otomatis: %. Aktifkan manual di Dashboard Supabase razor, Database, Extensions, lalu jalankan ulang bagian 20.', SQLERRM;
    RETURN;
  END;

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-expired-trial-users') THEN
    PERFORM cron.unschedule('purge-expired-trial-users');
  END IF;

  PERFORM cron.schedule(
    'purge-expired-trial-users',
    '0 19 * * *',
    $cron$SELECT public.purge_expired_trial_users(false, 100)$cron$
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Penjadwalan pg_cron gagal: %. Periksa ekstensi pg_cron di Supabase razor.', SQLERRM;
END $$;

-- Bila pg_cron tidak tersedia di paket project razor, alternatifnya:
-- jadwalkan pemanggilan RPC purge_expired_trial_users(false, 100) memakai
-- service_role dari luar database, misalnya cron terjadwal yang memanggil
-- endpoint RPC Supabase. Kunci service_role tidak boleh masuk kode browser.
