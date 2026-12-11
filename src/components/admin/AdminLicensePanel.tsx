import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, UserCheck } from 'lucide-react';
import {
  LicenseKeyMeta,
  adminActivateLifetime,
  adminGenerateLicenseKey,
  adminListLicenseKeys,
} from '../../lib/license';

// Panel admin lisensi, dipasang sebagai tab baru di AdminDashboard.
// Aktivasi per email dipakai setelah pembayaran manual diterima.
// Kunci FIN-XXXX hanya tampil sekali saat dibuat.
export const AdminLicensePanel: React.FC = () => {
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [keyNote, setKeyNote] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);
  const [keys, setKeys] = useState<LicenseKeyMeta[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadKeys = useCallback(async () => {
    const result = await adminListLicenseKeys();
    if (result.ok && result.keys) setKeys(result.keys);
  }, []);

  useEffect(() => {
    loadKeys();
  }, [loadKeys]);

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const result = await adminActivateLifetime(email, note);
    setBusy(false);
    setMessage(result.message || (result.ok ? 'Berhasil.' : 'Gagal.'));
    if (result.ok) {
      setEmail('');
      setNote('');
    }
  };

  const handleGenerate = async () => {
    setBusy(true);
    setMessage(null);
    const result = await adminGenerateLicenseKey(keyNote);
    setBusy(false);
    if (result.ok && result.key) {
      setNewKey(result.key);
      setKeyNote('');
      await loadKeys();
    } else {
      setMessage(result.message || 'Gagal membuat kunci.');
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleActivate} className="space-y-3">
        <h3 className="text-sm font-extrabold flex items-center gap-2">
          <UserCheck className="w-4 h-4" /> Aktivasi Lifetime per Email
        </h3>
        <p className="text-xs text-slate-500">
          Pakai setelah pembayaran manual diterima. Pembeli harus sudah daftar
          akun dengan email yang sama.
        </p>
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email pembeli"
          className="w-full px-4 py-3 rounded-2xl border border-slate-300 dark:border-slate-700 bg-transparent text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
        />
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Catatan, misalnya tanggal dan cara bayar"
          className="w-full px-4 py-3 rounded-2xl border border-slate-300 dark:border-slate-700 bg-transparent text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
        />
        <button
          type="submit"
          disabled={busy}
          className="px-5 py-3 rounded-2xl bg-emerald-600 text-white font-extrabold text-xs disabled:opacity-50"
        >
          {busy ? 'Memproses...' : 'Aktifkan Lifetime'}
        </button>
      </form>

      <div className="space-y-3">
        <h3 className="text-sm font-extrabold flex items-center gap-2">
          <KeyRound className="w-4 h-4" /> Kunci Lisensi Sekali Pakai
        </h3>
        <input
          type="text"
          value={keyNote}
          onChange={(e) => setKeyNote(e.target.value)}
          placeholder="Catatan kunci, misalnya untuk pembeli atau promo"
          className="w-full px-4 py-3 rounded-2xl border border-slate-300 dark:border-slate-700 bg-transparent text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
        />
        <button
          onClick={handleGenerate}
          disabled={busy}
          className="px-5 py-3 rounded-2xl border border-emerald-600 text-emerald-600 font-extrabold text-xs disabled:opacity-50"
        >
          Buat Kunci Baru
        </button>
        {newKey && (
          <p className="text-sm font-extrabold tracking-widest bg-amber-500/10 border border-amber-500/40 rounded-2xl p-3">
            {newKey}
            <span className="block text-[11px] font-semibold tracking-normal text-slate-500 mt-1">
              Salin dan kirim ke pembeli sekarang. Kunci ini tidak bisa ditampilkan lagi.
            </span>
          </p>
        )}
        {keys.length > 0 && (
          <ul className="text-xs space-y-1.5">
            {keys.map((k) => (
              <li key={k.prefix + k.created_at} className="flex flex-wrap gap-x-3 gap-y-0.5">
                <span className="font-bold tracking-widest">{k.prefix}...</span>
                <span className="text-slate-500">
                  {k.used_at
                    ? `Sudah dipakai ${k.used_by_email || ''}`
                    : 'Belum dipakai'}
                </span>
                {k.note && <span className="text-slate-500">{k.note}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>

      {message && <p className="text-xs font-semibold text-amber-600">{message}</p>}
    </div>
  );
};
