import type { AuthUser, Role } from '@bizops/shared';

export interface Env {
  DB: D1Database;
  ENVIRONMENT?: string;
  ALLOWED_ORIGIN?: string;
  COOKIE_SAMESITE?: 'Lax' | 'Strict' | 'None';
  SESSION_TTL_HOURS?: string;
  BOOTSTRAP_OWNER_USERNAME?: string;
  BOOTSTRAP_OWNER_PASSWORD?: string;
  BOOTSTRAP_OWNER_NAME?: string;
  BOOTSTRAP_MANAGER_USERNAME?: string;
  BOOTSTRAP_MANAGER_PASSWORD?: string;
  BOOTSTRAP_MANAGER_NAME?: string;
  BOOTSTRAP_STAFF_USERNAME?: string;
  BOOTSTRAP_STAFF_PASSWORD?: string;
  BOOTSTRAP_STAFF_NAME?: string;
  SETUP_SECRET?: string;
}

export interface AppVariables {
  user: AuthUser;
  sessionId: string;
  csrfToken: string;
  clientIp: string;
}

export type AppContextEnv = {
  Bindings: Env;
  Variables: AppVariables;
};

export interface UserRow {
  id: number;
  username: string;
  display_name: string;
  role: Role;
  password_hash: string;
  is_active: number;
  failed_login_attempts: number;
  locked_until: string | null;
  last_login_at: string | null;
  password_updated_at: string;
  created_at: string;
  updated_at: string;
}
