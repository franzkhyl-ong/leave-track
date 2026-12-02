/** Types for setup.mjs (plain JavaScript so `node` runs it without a TypeScript loader). */
export const OUT: string;
export const LOAD_DATABASE: string;
export const APP_ROLE_PASSWORD: string;
export const STAFF: number;
export const MANAGERS: number;
export const REQUESTS_PER_PERSON: number;
export function assertLocal(url: string): void;
export function adminUrl(): string;
export function databaseUrl(database: string, login?: { user?: string; password?: string }): string;
export function setupLoadDatabase(): Promise<{
  users: number;
  requests: number;
  audit: number;
  sessions: number;
}>;
