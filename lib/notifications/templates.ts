import {
  type CtoClaimDecidedNotice,
  type CtoClaimSubmittedNotice,
  type CtoCreditedNotice,
  type DecidedNotice,
  type RequestFacts,
  type SubmittedNotice,
} from './recipients';
import { formatDate, formatDateRange } from '@/lib/utils/dates';
import { formatDays } from '@/lib/utils/format';

/**
 * The notification emails (TASK-025; CTO's three, TASK-049): plain text plus simple HTML. Pure — no I/O — so every
 * word is unit-tested. Every user-written string (names, reasons) is HTML-escaped. No balances, no
 * ids, no action buttons: decisions are made in the app, behind sign-in.
 */

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char]!);
}

/** One line for a subject: no line breaks, at most 150 characters. */
function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 150 ? `${flat.slice(0, 149)}…` : flat;
}

const when = (request: RequestFacts) =>
  `${formatDateRange(request.startDate, request.endDate)} (${formatDays(request.days)})`;

function layout(heading: string, rows: [string, string][], link: { href: string; label: string }) {
  const cells = rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:4px 16px 4px 0;color:#555;vertical-align:top">${escapeHtml(label)}</td>` +
        `<td style="padding:4px 0;white-space:pre-wrap">${escapeHtml(value)}</td></tr>`,
    )
    .join('');
  return (
    `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;color:#1a1a1a;max-width:560px">` +
    `<p style="font-size:17px;font-weight:600;margin:0 0 12px">${escapeHtml(heading)}</p>` +
    `<table style="border-collapse:collapse;margin:0 0 16px">${cells}</table>` +
    `<p style="margin:0 0 16px"><a href="${escapeHtml(link.href)}" style="color:#0073a8;font-weight:600">${escapeHtml(link.label)}</a></p>` +
    `<p style="margin:0;color:#666;font-size:13px">You get this email because of your role in LeaveTrack.</p>` +
    `</div>`
  );
}

function plain(heading: string, rows: [string, string][], link: { href: string; label: string }) {
  return [
    heading,
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    `${link.label}: ${link.href}`,
    '',
    'You get this email because of your role in LeaveTrack.',
  ].join('\n');
}

/** To the approver: a request is waiting for them. */
export function requestSubmittedEmail(notice: SubmittedNotice, appUrl: string): EmailContent {
  const { request } = notice;
  const heading = `${request.requesterName} has asked for leave`;
  const rows: [string, string][] = [
    ['Leave', request.leaveType],
    ['Dates', when(request)],
    ['Note', request.reason],
  ];
  const link = { href: `${appUrl}/approvals`, label: 'Review it in LeaveTrack' };
  return {
    subject: oneLine(
      `Leave request from ${request.requesterName}: ${request.leaveType}, ${when(request)}`,
    ),
    text: plain(heading, rows, link),
    html: layout(heading, rows, link),
  };
}

/** To the employee: their request was decided. */
export function requestDecidedEmail(notice: DecidedNotice, appUrl: string): EmailContent {
  const { request } = notice;
  const approved = notice.status === 'approved';
  const heading = approved
    ? `Your leave request was approved`
    : `Your leave request was not approved`;
  const rows: [string, string][] = [
    ['Leave', request.leaveType],
    ['Dates', when(request)],
    ['Decision', `${approved ? 'Approved' : 'Not approved'} by ${notice.deciderName}`],
    ...(notice.decisionReason ? [['Reason', notice.decisionReason] as [string, string]] : []),
  ];
  const link = { href: `${appUrl}/requests`, label: 'See it in LeaveTrack' };
  return {
    subject: oneLine(`${heading}: ${request.leaveType}, ${when(request)}`),
    text: plain(heading, rows, link),
    html: layout(heading, rows, link),
  };
}

const workedDay = (facts: { days: number; workedOn: string }) =>
  `${formatDays(facts.days)}, worked ${formatDate(facts.workedOn)}`;

/** To the reviewer: a CTO claim is waiting for them (TASK-049). */
export function ctoClaimSubmittedEmail(
  notice: CtoClaimSubmittedNotice,
  appUrl: string,
): EmailContent {
  const { claim } = notice;
  const heading = `${claim.name} has claimed CTO`;
  const rows: [string, string][] = [
    ['CTO', workedDay(claim)],
    ['Note', claim.reason],
  ];
  const link = { href: `${appUrl}/approvals`, label: 'Review it in LeaveTrack' };
  return {
    subject: oneLine(`CTO claim from ${claim.name}: ${workedDay(claim)}`),
    text: plain(heading, rows, link),
    html: layout(heading, rows, link),
  };
}

/** To the claimant: their CTO claim was decided (TASK-049). */
export function ctoClaimDecidedEmail(notice: CtoClaimDecidedNotice, appUrl: string): EmailContent {
  const { claim } = notice;
  const approved = notice.status === 'approved';
  const heading = approved ? 'Your CTO claim was approved' : 'Your CTO claim was not approved';
  const rows: [string, string][] = [
    ['CTO', workedDay(claim)],
    ['Decision', `${approved ? 'Approved' : 'Not approved'} by ${notice.deciderName}`],
    ...(approved && notice.expiresOn
      ? [['Use by', formatDate(notice.expiresOn)] as [string, string]]
      : []),
    ...(notice.decisionReason ? [['Reason', notice.decisionReason] as [string, string]] : []),
  ];
  const link = { href: `${appUrl}/balance`, label: 'See your CTO in LeaveTrack' };
  return {
    subject: oneLine(`${heading}: ${workedDay(claim)}`),
    text: plain(heading, rows, link),
    html: layout(heading, rows, link),
  };
}

/** To the person credited: a manager or HR credited them CTO (TASK-049). */
export function ctoCreditedEmail(notice: CtoCreditedNotice, appUrl: string): EmailContent {
  const { credit } = notice;
  const heading = `You were credited ${formatDays(credit.days)} of CTO`;
  const rows: [string, string][] = [
    ['CTO', workedDay(credit)],
    ['Use by', formatDate(notice.expiresOn)],
    ['Credited by', notice.grantedByName],
    ['Note', credit.reason],
  ];
  const link = { href: `${appUrl}/balance`, label: 'See your CTO in LeaveTrack' };
  return {
    subject: oneLine(`${heading}, use by ${formatDate(notice.expiresOn)}`),
    text: plain(heading, rows, link),
    html: layout(heading, rows, link),
  };
}
