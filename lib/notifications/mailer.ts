import nodemailer, { type Transporter } from 'nodemailer';
import { type Recipient } from './recipients';
import { type EmailContent } from './templates';
import { getEnv } from '@/lib/env';
import { logger } from '@/lib/logger';
import { captureError } from '@/lib/monitoring/sentry';

/**
 * Sends notification emails over SMTP (TASK-025, ADR-LeaveTrack-E006): Gmail with an app password
 * in production, Supabase's Mailpit locally. Never throws — a failed email is logged (user id
 * only, never an address) and reported to Sentry, and the request it was about is unaffected.
 * No SMTP_USER/SMTP_PASSWORD → nothing is sent.
 */

const log = logger.child({ module: 'email' });
const TIMEOUT_MS = 10_000;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

export type EmailKind =
  'submitted' | 'decided' | 'cto_claim_submitted' | 'cto_claim_decided' | 'cto_credited';

interface MailConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
}

let warnedNoSender = false;

function mailConfig(): MailConfig | null {
  const env = getEnv();
  if (!env.SMTP_USER || !env.SMTP_PASSWORD) return null;
  // The From address: MAIL_FROM, else the login when it is an address (Gmail's is). Without one,
  // every server refuses the message (SMTP 553) — so don't try; say why, once.
  const from =
    env.MAIL_FROM ??
    (/^[^\s@<>]+@[^\s@<>]+$/.test(env.SMTP_USER) ? `LeaveTrack <${env.SMTP_USER}>` : null);
  if (!from) {
    if (!warnedNoSender) {
      warnedNoSender = true;
      log.warn('Email is off: SMTP_USER is not an email address, so set MAIL_FROM');
    }
    return null;
  }
  return {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    user: env.SMTP_USER,
    password: env.SMTP_PASSWORD,
    from,
  };
}

/** Is email sending configured? */
export function isMailOn(): boolean {
  return mailConfig() !== null;
}

let transport: Transporter | undefined;

function getTransport(config: MailConfig): Transporter {
  transport ??= nodemailer.createTransport({
    host: config.host,
    port: config.port,
    // 465 is TLS from the start (Gmail). Any other port must upgrade with STARTTLS — so a
    // network attacker can't strip it and read the password — except a server on this machine
    // (Mailpit), which speaks plain SMTP.
    secure: config.port === 465,
    requireTLS: config.port !== 465 && !LOCAL_HOSTS.has(config.host),
    auth: { user: config.user, pass: config.password },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
  return transport;
}

/** Only what's safe to log or report about an SMTP failure: its kind, never its text. */
function failureCode(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const { code, responseCode } = error as { code?: unknown; responseCode?: unknown };
    if (typeof responseCode === 'number') return `SMTP ${responseCode}`;
    if (typeof code === 'string' && /^[A-Z_]{2,32}$/.test(code)) return code;
  }
  return 'unknown';
}

/** Sends one email. Never throws; `true` when the SMTP server accepted it. */
export async function sendMail(kind: EmailKind, to: Recipient, content: EmailContent) {
  const config = mailConfig();
  if (!config) return false;
  try {
    await getTransport(config).sendMail({
      from: config.from,
      to: { name: to.name, address: to.email },
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    log.info({ kind, userId: to.id }, 'Email sent');
    return true;
  } catch (error) {
    const code = failureCode(error);
    // The SMTP error's own text can quote the address; neither the log nor Sentry gets it.
    log.warn({ kind, userId: to.id, code }, 'Email failed');
    await captureError(new Error(`Notification email failed (${kind}): ${code}`), {
      source: 'email',
      tags: { kind },
    });
    return false;
  }
}
