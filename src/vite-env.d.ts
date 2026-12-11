/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  readonly VITE_LICENSE_PRICE_IDR?: string;
  readonly VITE_LICENSE_PAYMENT_INFO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
