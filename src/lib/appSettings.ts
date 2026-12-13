import { AppSettings, FeedbackMessage, UserProfile } from '../types';
import { supabase, isSupabaseConfigured } from './supabase';

const SETTINGS_KEY = 'ft_app_settings';
const FEEDBACK_KEY = 'ft_admin_feedbacks';

export const defaultSettings: AppSettings = {
  appName: 'Finance Tracking',
  customLogo: undefined,
  customFavicon: undefined,
};

export const getAppSettings = (): AppSettings => {
  try {
    const saved = localStorage.getItem(SETTINGS_KEY);
    if (saved) {
      return { ...defaultSettings, ...JSON.parse(saved) };
    }
  } catch (e) {
    console.error('Failed to load app settings:', e);
  }
  return defaultSettings;
};

export const saveAppSettings = (settings: AppSettings): AppSettings => {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    if (settings.customFavicon) {
      applyFavicon(settings.customFavicon);
    }
  } catch (e) {
    console.error('Failed to save app settings:', e);
  }
  return settings;
};

export const applyFavicon = (faviconUrl?: string) => {
  if (!faviconUrl) return;
  let link: HTMLLinkElement | null = document.querySelector("link[rel*='icon']");
  if (!link) {
    link = document.createElement('link');
    link.rel = 'shortcut icon';
    document.getElementsByTagName('head')[0].appendChild(link);
  }
  link.href = faviconUrl;
};

// Initial sample feedback messages if empty
const defaultFeedbacks: FeedbackMessage[] = [
  {
    id: 'fb-101',
    sender_name: 'Wigati ritmamurti',
    sender_email: 'wigatiritmamurti@gmail.com',
    category: 'saran',
    message: 'Aplikasi ini sangat membantu perencanaan keuangan keluarga saya. Bisakah ditambahkan fitur cetak PDF rekap bulanan?',
    created_at: new Date(Date.now() - 1000 * 60 * 60 * 5).toISOString(),
    read: false,
  },
  {
    id: 'fb-102',
    sender_name: 'SITI JAMILAH',
    sender_email: 'sjamilah@gmail.com',
    category: 'fitur',
    message: 'Tampilan grafiknya sangat informatif dan nyaman dilihat di HP. Terima kasih tim developer!',
    created_at: new Date(Date.now() - 1000 * 60 * 60 * 26).toISOString(),
    read: true,
  },
  {
    id: 'fb-103',
    sender_name: 'Andira H Pratama',
    sender_email: 'andira.harthony@gmail.com',
    category: 'bug',
    message: 'Saran untuk perbaikan responsive di tablet horizontal agar kriteria visualnya makin presisi.',
    created_at: new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString(),
    read: true,
  },
];

// Baca dari Supabase bila terkonfigurasi, cadangan localStorage bila gagal.
export const getFeedbacks = async (): Promise<FeedbackMessage[]> => {
  if (isSupabaseConfigured() && supabase) {
    try {
      const { data, error } = await supabase
        .from('feedback')
        .select('*')
        .order('created_at', { ascending: false });
      if (!error && data) return data as FeedbackMessage[];
    } catch (e) {
      console.warn('Supabase feedback query notice:', e);
    }
  }
  return getLocalFeedbacks();
};

export const getLocalFeedbacks = (): FeedbackMessage[] => {
  try {
    const saved = localStorage.getItem(FEEDBACK_KEY);
    if (saved) return JSON.parse(saved);
    localStorage.setItem(FEEDBACK_KEY, JSON.stringify(defaultFeedbacks));
    return defaultFeedbacks;
  } catch (e) {
    console.error('Failed to get feedbacks:', e);
    return defaultFeedbacks;
  }
};

// Pesan untuk user yang sedang login, supaya ia bisa melihat balasan admin.
export const getMyFeedbacks = async (userId: string): Promise<FeedbackMessage[]> => {
  if (!userId) return [];
  if (isSupabaseConfigured() && supabase) {
    try {
      const { data, error } = await supabase
        .from('feedback')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      if (!error && data) return data as FeedbackMessage[];
    } catch (e) {
      console.warn('Supabase my-feedback query notice:', e);
    }
  }
  return getLocalFeedbacks().filter((f) => f.user_id === userId);
};

export const addFeedback = async (
  feedback: Omit<FeedbackMessage, 'id' | 'created_at' | 'read'>
): Promise<FeedbackMessage> => {
  const payload = { ...feedback, read: false };
  if (isSupabaseConfigured() && supabase) {
    try {
      const { data, error } = await supabase
        .from('feedback')
        .insert(payload)
        .select()
        .single();
      if (!error && data) return data as FeedbackMessage;
    } catch (e) {
      console.warn('Supabase feedback insert notice:', e);
    }
  }
  const current = getLocalFeedbacks();
  const newMessage: FeedbackMessage = {
    ...payload,
    id: 'fb-' + Date.now().toString(36) + Math.random().toString(36).substring(2, 5),
    created_at: new Date().toISOString(),
  };
  try {
    localStorage.setItem(FEEDBACK_KEY, JSON.stringify([newMessage, ...current]));
  } catch (e) {
    console.error('Failed to add feedback:', e);
  }
  return newMessage;
};

// Admin menulis balasan. Menandai pesan sudah dibaca sekaligus.
export const replyToFeedback = async (
  id: string,
  reply: string,
  repliedBy: string
): Promise<FeedbackMessage | null> => {
  const text = reply.trim();
  if (!text) return null;
  if (isSupabaseConfigured() && supabase) {
    try {
      const { data, error } = await supabase
        .from('feedback')
        .update({
          admin_reply: text,
          replied_at: new Date().toISOString(),
          replied_by: repliedBy || 'Admin',
          read: true,
        })
        .eq('id', id)
        .select()
        .single();
      if (!error && data) return data as FeedbackMessage;
    } catch (e) {
      console.warn('Supabase feedback reply notice:', e);
    }
  }
  const current = getLocalFeedbacks();
  const updated = current.map((f) =>
    f.id === id
      ? { ...f, admin_reply: text, replied_at: new Date().toISOString(), replied_by: repliedBy || 'Admin', read: true }
      : f
  );
  try {
    localStorage.setItem(FEEDBACK_KEY, JSON.stringify(updated));
  } catch (e) {
    console.error('Failed to reply feedback:', e);
  }
  return updated.find((f) => f.id === id) || null;
};

export const markFeedbackAsRead = async (id: string, read: boolean = true): Promise<FeedbackMessage[]> => {
  if (isSupabaseConfigured() && supabase) {
    try {
      await supabase.from('feedback').update({ read }).eq('id', id);
      return await getFeedbacks();
    } catch (e) {
      console.warn('Supabase feedback read notice:', e);
    }
  }
  const current = getLocalFeedbacks();
  const updated = current.map((f) => (f.id === id ? { ...f, read } : f));
  try {
    localStorage.setItem(FEEDBACK_KEY, JSON.stringify(updated));
  } catch (e) {
    console.error('Failed to update feedback:', e);
  }
  return updated;
};

export const deleteFeedback = async (id: string): Promise<FeedbackMessage[]> => {
  if (isSupabaseConfigured() && supabase) {
    try {
      await supabase.from('feedback').delete().eq('id', id);
      return await getFeedbacks();
    } catch (e) {
      console.warn('Supabase feedback delete notice:', e);
    }
  }
  const current = getLocalFeedbacks();
  const updated = current.filter((f) => f.id !== id);
  try {
    localStorage.setItem(FEEDBACK_KEY, JSON.stringify(updated));
  } catch (e) {
    console.error('Failed to delete feedback:', e);
  }
  return updated;
};

// Admin user list mirrors Supabase public.profiles in real time.
// No hard-coded users and no localStorage merge: a user deleted in
// Supabase must disappear from the admin page immediately.
export const recordUserActivity = (_user: UserProfile): void => {
  // Kept as a no-op for existing callers. Registration and login
  // activity live in Supabase, not in this browser.
};

export const getSystemUsers = async (_currentUser?: UserProfile | null): Promise<UserProfile[]> => {
  if (!isSupabaseConfigured() || !supabase) return [];
  const { data, error } = await supabase.rpc('admin_list_users');
  if (error) throw error;
  const users = (data?.users ?? []) as any[];
  return users.map((u) => ({
    id: u.id,
    email: u.email,
    full_name: u.full_name || u.email.split('@')[0],
    avatar_url: u.avatar_url || '',
    created_at: u.created_at,
    last_login_at: u.last_login_at,
    plan: u.plan,
    trial_ends_at: u.trial_ends_at,
    activated_at: u.activated_at,
    is_active: u.is_active,
  }));
};
