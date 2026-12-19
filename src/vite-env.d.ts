/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** OAuth Client ID вебзастосунку з Google Cloud. Без нього синхронізація з Диском вимкнена. */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
}
