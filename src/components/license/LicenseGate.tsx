import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Clock, Download, KeyRound, Lock, LogOut, RefreshCw } from 'lucide-react';
import {
  LicenseStatus,
  activateWithKey,
  fetchMyLicense,
  formatRupiah,
  licensePaymentInfo,
  licensePriceIdr,
} from '../../lib/license';

interface LicenseGateProps {
  // Mode tamu sudah dihapus atas keputusan aa 11 Des 2026. Semua pengguna
  // wajib daftar akun, lalu trial 7 hari. Tidak ada jalur masuk tanpa akun.
  userEmail?: string;
  onSignOut: () => void;
  // Ekspor data pengguna, wajib disambungkan dari App.tsx memakai
  // exportTransactionsToCSV yang sudah ada, supaya pengguna trial yang
  // terkunci tetap bisa mengambil datanya sebelum tanggal penghapusan.
  onExportData: () => void;
  children: React.ReactNode;
}

const formatTanggal = (iso?: string | null): string | null => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric', month: 'long', year: 'numeric',
  }).format(d);
};

// Membungkus aplikasi utama. Trial aktif dan lifetime lewat seperti biasa,
// trial yang masih jalan menampilkan sisa hari, trial habis menampilkan
// layar terkunci. Keputusan aa 11 Des 2026: data pengguna trial yang belum
// aktivasi dihapus 30 hari setelah trial berakhir, jadi layar terkunci
// wajib menampilkan tanggal penghapusan dan tombol ekspor data. User
// lifetime tidak pernah dihapus.
export const LicenseGate: React.FC<LicenseGateProps> = ({
  userEmail,
  onSignOut,
  onExportData,
  children,
}) => {
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [key, setKey] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setStatus(await fetchMyLicense());
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (!status) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">
        Memeriksa status lisensi...
      </div>
    );
  }
  // Bila RPC gagal, misalnya migrasi belum dijalankan, aplikasi tetap dibuka
  // supaya pengguna lama tidak terkunci oleh kesalahan pemasangan.
  if (!status.ok) return <>{children}</>;

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!key.trim()) return;
    setBusy(true);
    setMessage(null);
    const result = await activateWithKey(key);
    setBusy(false);
    setMessage(result.message || (result.ok ? 'Aktivasi berhasil.' : 'Aktivasi gagal.'));
    if (result.ok) {
      setKey('');
      await refresh();
    }
  };

  if (!status.is_active) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="text-center space-y-2">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-400 flex items-center justify-center mx-auto">
              <Lock className="w-8 h-8 text-white" />
            </div>
            <h1 className="text-xl font-extrabold">Akun trial Anda sudah habis</h1>
            <p className="text-xs text-slate-400">
              Masa trial 7 hari sudah berakhir dan aplikasi terkunci. Anda harus
              membeli lisensi lifetime dalam 30 hari sejak trial berakhir untuk
              melanjutkan mencatat. Selama masa tenggang 30 hari ini data Anda
              masih bisa diekspor.
            </p>
            {userEmail && <p className="text-xs text-slate-500">{userEmail}</p>}
          </div>

          <div className="bg-red-500/10 border border-red-500/40 rounded-2xl p-3 space-y-2">
            <p className="text-xs font-bold text-red-300 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" /> Peringatan penghapusan data
            </p>
            <p className="text-xs text-red-200">
              {formatTanggal(status.data_deletes_at)
                ? `Beli lisensi sebelum ${formatTanggal(status.data_deletes_at)}${status.grace_days_left != null ? `, sisa ${status.grace_days_left} hari lagi` : ''}. Jika lewat 30 hari sejak trial berakhir dan belum aktivasi, data keuangan Anda akan dihapus permanen dari database dan tidak bisa dikembalikan.`
                : 'Jika lewat 30 hari sejak trial berakhir dan belum aktivasi, data keuangan Anda akan dihapus permanen dari database dan tidak bisa dikembalikan.'}
            </p>
            <button
              onClick={onExportData}
              className="w-full py-2.5 rounded-2xl border border-red-400/50 text-xs font-bold text-red-100 flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Ekspor Data Saya Sekarang
            </button>
          </div>

          {licensePriceIdr !== null && (
            <div className="text-center">
              <p className="text-xs text-slate-400">Lisensi lifetime, sekali bayar</p>
              <p className="text-2xl font-extrabold text-emerald-400">
                {formatRupiah(licensePriceIdr)}
              </p>
            </div>
          )}
          {licensePaymentInfo && (
            <div className="text-xs text-slate-300 bg-slate-950/80 border border-slate-800 rounded-2xl p-3 space-y-2">
              <p className="whitespace-pre-line">{licensePaymentInfo}</p>
              {licensePaymentInfo.match(/https?:\/\/\S+/) && (
                <a
                  href={licensePaymentInfo.match(/https?:\/\/\S+/)![0]}
                  target="_blank"
                  rel="noreferrer"
                  className="block w-full py-2.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-400 text-slate-950 font-extrabold text-center"
                >
                  Beli Lisensi di Lynk.id
                </a>
              )}
              <p>Sudah bayar? Hubungi admin dengan email akun Anda untuk aktivasi, atau masukkan kunci lisensi bila Anda menerimanya.</p>
            </div>
          )}
          {licensePriceIdr === null && !licensePaymentInfo && (
            <p className="text-xs text-slate-400 text-center">
              Hubungi admin untuk aktivasi lifetime setelah pembayaran.
            </p>
          )}

          <form onSubmit={handleActivate} className="space-y-3">
            <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider">
              Punya kunci lisensi?
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={key}
                onChange={(e) => setKey(e.target.value.toUpperCase())}
                placeholder="FIN-XXXX-XXXX-XXXX"
                className="w-full pl-10 pr-4 py-3 rounded-2xl bg-slate-950/80 border border-slate-800 text-xs font-semibold tracking-widest placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !key.trim()}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-400 text-slate-950 font-extrabold text-sm disabled:opacity-50"
            >
              {busy ? 'Mengaktifkan...' : 'Aktifkan Kunci'}
            </button>
          </form>

          {message && <p className="text-xs text-center text-amber-300">{message}</p>}

          <div className="flex gap-2">
            <button
              onClick={refresh}
              className="flex-1 py-2.5 rounded-2xl border border-slate-700 text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Cek Lagi
            </button>
            <button
              onClick={onSignOut}
              className="flex-1 py-2.5 rounded-2xl border border-slate-700 text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" /> Keluar
            </button>
          </div>
          <p className="text-[11px] text-slate-500 text-center">
            Sudah bayar tapi belum aktif? Tekan Cek Lagi setelah admin mengaktifkan email Anda.
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      {status.plan === 'trial' && (
        <div className="bg-amber-500/10 border-b border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-semibold px-4 py-2 flex items-center justify-center gap-1.5">
          <Clock className="w-3.5 h-3.5" />
          Masa trial, sisa {status.days_left ?? 0} hari. Aktifkan lifetime agar tidak terkunci. Bila trial habis dan belum aktivasi, data dihapus 30 hari setelahnya.
        </div>
      )}
      {children}
    </>
  );
};
