/**
 * Agent API Key Manager (aman, perbaikan audit 12 Des 2026)
 * Kunci acak 32 byte. Server hanya menyimpan hash SHA-256-nya lewat
 * RPC register_agent_key, dan endpoint memverifikasi hash itu.
 * Kunci lama format base64 user ID tidak lagi diterima server.
 */
import { supabase } from './supabase';

const STORAGE_KEY_AGENT_API_KEY = 'ft_agent_personal_api_key';

const randomKey = (): string => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  const encoded = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `ft_agent_${encoded}`;
};

const sha256Hex = async (text: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
};

const registerKey = (key: string): void => {
  const client = supabase;
  if (!client) return;
  sha256Hex(key)
    .then((hash) => client.rpc('register_agent_key', { p_key_hash: hash }))
    .catch(() => undefined);
};

const isNewFormat = (key: string): boolean =>
  /^ft_agent_[A-Za-z0-9_-]{43}$/.test(key);

export const getStoredAgentApiKey = (userId: string = 'demo-user'): string => {
  const storageKey = `${STORAGE_KEY_AGENT_API_KEY}_${userId}`;
  try {
    const existing = localStorage.getItem(storageKey);
    if (existing && isNewFormat(existing)) {
      registerKey(existing);
      return existing;
    }
    const fresh = randomKey();
    localStorage.setItem(storageKey, fresh);
    registerKey(fresh);
    return fresh;
  } catch {
    return randomKey();
  }
};

export const regenerateAgentApiKey = (userId: string = 'demo-user'): string => {
  const storageKey = `${STORAGE_KEY_AGENT_API_KEY}_${userId}`;
  const newKey = randomKey();
  try {
    localStorage.setItem(storageKey, newKey);
  } catch {
    // ignore
  }
  registerKey(newKey);
  return newKey;
};
