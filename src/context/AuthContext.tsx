import React, { createContext, useContext, useEffect, useState } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { recordUserActivity } from '../lib/appSettings';
import { UserProfile } from '../types';

interface AuthContextType {
  user: UserProfile | null;
  isLoading: boolean;
  isConfigured: boolean;
  signInWithEmail: (email: string, password: string) => Promise<{ error: string | null }>;
  signUpWithEmail: (email: string, password: string, fullName: string) => Promise<{ error: string | null; needsEmailConfirmation?: boolean }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const toProfile = (authUser: {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
  created_at: string;
  last_sign_in_at?: string;
}): UserProfile => ({
  id: authUser.id,
  email: authUser.email || '',
  full_name:
    (authUser.user_metadata?.full_name as string | undefined) ||
    authUser.email?.split('@')[0],
  avatar_url: (authUser.user_metadata?.avatar_url as string | undefined) || '',
  created_at: authUser.created_at,
  last_login_at: authUser.last_sign_in_at || new Date().toISOString(),
});

// Mode tamu dihapus atas keputusan aa 11 Des 2026. Semua pengguna wajib
// daftar akun Supabase, lalu trial 7 hari. Tanpa sesi login, belum login.
export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const configured = isSupabaseConfigured();

  useEffect(() => {
    // Bersihkan sisa mode tamu lama agar tidak masuk otomatis.
    localStorage.removeItem('ft_guest_user');
    localStorage.removeItem('ft_admin_authenticated');

    if (!configured || !supabase) {
      setUser(null);
      setIsLoading(false);
      return;
    }

    const client = supabase;

    const getInitialSession = async () => {
      try {
        const { data: { session } } = await client.auth.getSession();
        if (session?.user) {
          const profile = toProfile(session.user);
          setUser(profile);
          recordUserActivity(profile);
        } else {
          setUser(null);
        }
      } catch (err) {
        console.error('Error fetching Supabase session:', err);
        setUser(null);
      } finally {
        setIsLoading(false);
      }
    };

    getInitialSession();

    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        const profile = toProfile(session.user);
        setUser(profile);
        recordUserActivity(profile);
      } else {
        setUser(null);
      }
      setIsLoading(false);
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [configured]);

  const signInWithEmail = async (email: string, password: string): Promise<{ error: string | null }> => {
    if (!configured || !supabase) {
      return { error: 'Supabase belum terkonfigurasi. Hubungi admin aplikasi.' };
    }

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        if (error.message.includes('Invalid login credentials')) {
          return { error: 'Email atau kata sandi salah. Silakan periksa kembali.' };
        }
        if (error.message.includes('Email not confirmed')) {
          return { error: 'Email belum dikonfirmasi. Buka email Anda untuk klik link verifikasi.' };
        }
        return { error: error.message };
      }

      if (data.user) {
        const profile = toProfile(data.user);
        setUser(profile);
        recordUserActivity(profile);
      }

      return { error: null };
    } catch (err: any) {
      return { error: err.message || 'Gagal masuk akun' };
    }
  };

  const signUpWithEmail = async (
    email: string,
    password: string,
    fullName: string
  ): Promise<{ error: string | null; needsEmailConfirmation?: boolean }> => {
    if (!configured || !supabase) {
      return { error: 'Supabase belum terkonfigurasi. Hubungi admin aplikasi.' };
    }

    try {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            full_name: fullName,
          },
        },
      });

      if (error) {
        if (error.message.includes('User already registered')) {
          return { error: 'Email ini sudah terdaftar. Silakan pilih menu Masuk (Login).' };
        }
        return { error: error.message };
      }

      if (data.user && !data.session) {
        if (data.user.identities && data.user.identities.length === 0) {
          return { error: 'Email ini sudah terdaftar. Silakan pilih menu Masuk (Login).' };
        }
        return { error: null, needsEmailConfirmation: true };
      }

      if (data.user && data.session) {
        const profile = { ...toProfile(data.user), full_name: fullName };
        setUser(profile);
        recordUserActivity(profile);
      }

      return { error: null, needsEmailConfirmation: false };
    } catch (err: any) {
      return { error: err.message || 'Gagal mendaftar akun' };
    }
  };

  const signOut = async () => {
    if (configured && supabase) {
      await supabase.auth.signOut();
    }
    setUser(null);
    localStorage.removeItem('ft_guest_user');
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isConfigured: configured,
        signInWithEmail,
        signUpWithEmail,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
