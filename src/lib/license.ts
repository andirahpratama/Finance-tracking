import { supabase } from './supabase';

export interface LicenseStatus {
  ok: boolean;
  plan?: 'trial' | 'lifetime';
  trial_ends_at?: string | null;
  activated_at?: string | null;
  is_active?: boolean;
  days_left?: number | null;
  // Tanggal data dihapus bila trial habis dan belum aktivasi,
  // yaitu 30 hari setelah trial berakhir. Null untuk lifetime.
  data_deletes_at?: string | null;
  grace_days_left?: number | null;
  message?: string;
}

export interface LicenseKeyMeta {
  prefix: string;
  note?: string | null;
  created_at: string;
  used_at?: string | null;
  used_by_email?: string | null;
}

// Harga resmi dari aa 11 Des 2026 adalah Rp49.000 lewat Lynk.id. Nilai
// bawaan ini dipakai bila env Vercel belum terisi, dan env tetap bisa
// menimpanya untuk perubahan harga atau tautan pembayaran berikutnya.
const rawPrice = (import.meta.env.VITE_LICENSE_PRICE_IDR || '49000').trim();
export const licensePriceIdr: number | null = /^\d+$/.test(rawPrice)
  ? parseInt(rawPrice, 10)
  : null;

export const licensePaymentInfo: string = (
  import.meta.env.VITE_LICENSE_PAYMENT_INFO ||
  'Beli lisensi lifetime di Lynk.id: https://lynk.id/andira.hpratama/m1k41dm946gv'
).trim();

export const formatRupiah = (value: number): string =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);

export async function fetchMyLicense(): Promise<LicenseStatus> {
  if (!supabase) return { ok: false, message: 'Supabase belum terkonfigurasi.' };
  const { data, error } = await supabase.rpc('get_my_license');
  if (error) return { ok: false, message: error.message };
  return data as LicenseStatus;
}

export async function activateWithKey(key: string): Promise<LicenseStatus> {
  if (!supabase) return { ok: false, message: 'Supabase belum terkonfigurasi.' };
  const { data, error } = await supabase.rpc('activate_with_key', {
    p_key: key.trim().toUpperCase(),
  });
  if (error) return { ok: false, message: error.message };
  return data as LicenseStatus;
}

export async function adminActivateLifetime(
  email: string,
  note?: string
): Promise<LicenseStatus> {
  if (!supabase) return { ok: false, message: 'Supabase belum terkonfigurasi.' };
  const { data, error } = await supabase.rpc('admin_activate_lifetime', {
    p_email: email.trim(),
    p_note: note?.trim() || null,
  });
  if (error) return { ok: false, message: error.message };
  return data as LicenseStatus;
}

export async function adminGenerateLicenseKey(
  note?: string
): Promise<{ ok: boolean; key?: string; message?: string }> {
  if (!supabase) return { ok: false, message: 'Supabase belum terkonfigurasi.' };
  const { data, error } = await supabase.rpc('admin_generate_license_key', {
    p_note: note?.trim() || null,
  });
  if (error) return { ok: false, message: error.message };
  return data as { ok: boolean; key?: string; message?: string };
}

export async function adminListLicenseKeys(): Promise<{
  ok: boolean;
  keys?: LicenseKeyMeta[];
  message?: string;
}> {
  if (!supabase) return { ok: false, message: 'Supabase belum terkonfigurasi.' };
  const { data, error } = await supabase.rpc('admin_list_license_keys');
  if (error) return { ok: false, message: error.message };
  return data as { ok: boolean; keys?: LicenseKeyMeta[]; message?: string };
}

export async function checkIsAdmin(): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase.rpc('is_admin');
  return !error && data === true;
}
