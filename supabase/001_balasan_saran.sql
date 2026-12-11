-- ==============================================================================
-- FINANCE TRACKING - MIGRASI 001: BALASAN ADMIN UNTUK SARAN & MASUKAN
-- ==============================================================================
-- Jalankan di Supabase Dashboard -> SQL Editor -> New Query -> Run.
-- Aman dijalankan ulang (idempotent): semua objek dibuat bila belum ada.
--
-- KENAPA TABEL BARU (bukan localStorage):
-- Sebelum migrasi ini, saran user hanya tersimpan di localStorage browser
-- masing-masing (key ft_admin_feedbacks). Balasan admin yang ditulis di
-- browser admin TIDAK PERNAH bisa sampai ke browser user. Agar balasan
-- bisa dibaca user di aplikasinya, pesan dan balasan harus tinggal di
-- database Supabase. Tabel ini menggantikan localStorage sebagai sumber
-- utama; localStorage tetap dipakai aplikasi sebagai cadangan bila
-- Supabase tidak terjangkau.
--
-- TIDAK ADA EMAIL: repo tidak punya pengiriman email (tidak ada
-- nodemailer/emailjs/resend/sendgrid). Balasan hanya tampil di aplikasi.
-- ==============================================================================

-- 1. TABEL ADMIN (daftar email yang boleh membaca dan membalas semua pesan)
CREATE TABLE IF NOT EXISTS public.admin_users (
  email TEXT PRIMARY KEY,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Pemilik aplikasi sebagai admin pertama (email ini sudah dipakai di data
-- contoh repo). Tambah admin lain dengan INSERT ke tabel ini.
INSERT INTO public.admin_users (email) VALUES ('andira.harthony@gmail.com')
ON CONFLICT (email) DO NOTHING;

-- 2. FUNGSI PENANDA ADMIN (dipakai policy RLS di bawah)
-- SECURITY DEFINER agar bisa membaca admin_users tanpa membuka tabel itu
-- langsung ke pengguna biasa.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE email = (auth.jwt() ->> 'email')
  );
$$;

-- 3. TABEL FEEDBACK (pesan saran/masukan + balasan admin)
CREATE TABLE IF NOT EXISTS public.feedback (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  sender_name TEXT NOT NULL,
  sender_email TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('saran', 'fitur', 'bug', 'lainnya')),
  message TEXT NOT NULL,
  read BOOLEAN DEFAULT false NOT NULL,
  admin_reply TEXT,
  replied_at TIMESTAMP WITH TIME ZONE,
  replied_by TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Kolom balasan bila tabel sudah dibuat manual sebelumnya tanpa kolom itu
ALTER TABLE public.feedback ADD COLUMN IF NOT EXISTS admin_reply TEXT;
ALTER TABLE public.feedback ADD COLUMN IF NOT EXISTS replied_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.feedback ADD COLUMN IF NOT EXISTS replied_by TEXT;
ALTER TABLE public.feedback ADD COLUMN IF NOT EXISTS read BOOLEAN DEFAULT false NOT NULL;
ALTER TABLE public.feedback ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL;

-- 4. TRIGGER updated_at
CREATE OR REPLACE FUNCTION public.set_feedback_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = timezone('utc'::text, now());
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_feedback_updated_at ON public.feedback;
CREATE TRIGGER trg_feedback_updated_at
  BEFORE UPDATE ON public.feedback
  FOR EACH ROW EXECUTE FUNCTION public.set_feedback_updated_at();

-- 5. ROW LEVEL SECURITY
ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;

-- 5a. Semua orang (termasuk tamu tanpa login) boleh MENGIRIM pesan.
-- user_id harus kosong atau sama dengan akun yang sedang login.
DROP POLICY IF EXISTS "Anyone can send feedback" ON public.feedback;
CREATE POLICY "Anyone can send feedback"
  ON public.feedback FOR INSERT
  TO anon, authenticated
  WITH CHECK (user_id IS NULL OR user_id = auth.uid());

-- 5b. Pengguna login hanya bisa MEMBACA pesannya sendiri (di sinilah ia
-- melihat balasan admin untuk pesannya).
DROP POLICY IF EXISTS "Users can view their own feedback" ON public.feedback;
CREATE POLICY "Users can view their own feedback"
  ON public.feedback FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- 5c. Admin bisa MEMBACA semua pesan.
DROP POLICY IF EXISTS "Admins can view all feedback" ON public.feedback;
CREATE POLICY "Admins can view all feedback"
  ON public.feedback FOR SELECT
  TO authenticated
  USING (public.is_admin());

-- 5d. Admin bisa MENGUBAH pesan (menulis balasan, menandai dibaca).
DROP POLICY IF EXISTS "Admins can update feedback" ON public.feedback;
CREATE POLICY "Admins can update feedback"
  ON public.feedback FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 5e. Admin bisa MENGHAPUS pesan.
DROP POLICY IF EXISTS "Admins can delete feedback" ON public.feedback;
CREATE POLICY "Admins can delete feedback"
  ON public.feedback FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- 5f. Tabel admin_users tidak bisa dibaca atau diubah pengguna biasa.
-- Tidak ada policy SELECT/INSERT/UPDATE/DELETE untuk tabel ini, jadi hanya
-- fungsi is_admin() (SECURITY DEFINER) yang bisa memakainya.

-- 6. INDEX
CREATE INDEX IF NOT EXISTS idx_feedback_user_created ON public.feedback(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_read_created ON public.feedback(read, created_at DESC);

-- 7. REALTIME (opsional, mengikuti pola schema.sql)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'feedback'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.feedback;
  END IF;
END $$;
