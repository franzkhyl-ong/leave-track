// @ts-check
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_ROLE_PASSWORD, databaseUrl, LOAD_DATABASE, OUT, setupLoadDatabase } from './setup.mjs';

/**
 * `npm run test:load` (TASK-024 AC1) — local only, never in CI, never against production data.
 *
 * 1. Rebuilds `leavetrack_load` with 800 synthetic staff and three years of history (setup.mjs).
 * 2. Builds the app (skip with --no-build) and starts it with `next start`, connected as the app
 *    role with production's pool (5 connections), APP_ENV=production, no Sentry.
 * 3. Runs tests/load/scenario.js in k6 (Docker, pinned image) against it.
 * 4. Optionally (--probe https://your-app.vercel.app) times the live site's public /api/health,
 *    to add real network time (Philippines → Vercel Singapore → Supabase) to the local numbers.
 * 5. Prints p50/p95/p99 per call and writes tests/load/.out/results.json.
 *
 * Shorter run: VUS=100 HOLD=30s npm run test:load -- --no-build
 */

const K6_IMAGE =
  'grafana/k6:2.4.0@sha256:d41bb79cd8de5a7ad619b53570e3712633e8bff0937010a5c6c57a4747e7a276';
const PORT = 3107;
const LOCAL_URL = `http://localhost:${PORT}`;
const args = process.argv.slice(2);
const probeAt = args.indexOf('--probe');
const probeUrl = probeAt >= 0 ? args[probeAt + 1] : undefined;

const say = (text) => process.stdout.write(`${text}\n`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForApp() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(`${LOCAL_URL}/api/health`);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await wait(500);
  }
  throw new Error('The app did not start — see tests/load/.out/server.log');
}

function percentile(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

/** Times the live site's public health check (no session, no data): the network share. */
async function probe(url) {
  const times = [];
  for (let i = 0; i < 30; i += 1) {
    const started = performance.now();
    const response = await fetch(`${url.replace(/\/$/, '')}/api/health`, { cache: 'no-store' });
    await response.arrayBuffer();
    times.push(performance.now() - started);
  }
  times.sort((a, b) => a - b);
  return { samples: times.length, p50: percentile(times, 50), p95: percentile(times, 95) };
}

function row(label, metric) {
  if (!metric) return `${label.padEnd(34)}  —`;
  const v = metric.values;
  const f = (n) => `${(n ?? 0).toFixed(0)} ms`.padStart(8);
  return `${label.padEnd(34)}${f(v.med)}${f(v['p(95)'])}${f(v['p(99)'])}`;
}

async function main() {
  if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) {
    throw new Error('Docker is not running (k6 runs in Docker).');
  }

  say('1/4  Building the load database (800 staff, 3 years of history)…');
  say(`     ${JSON.stringify(await setupLoadDatabase())}`);

  if (!args.includes('--no-build')) {
    say('2/4  Building the app…');
    const build = spawnSync('npm', ['run', 'build'], { encoding: 'utf8' });
    if (build.status !== 0) {
      process.stderr.write(`${build.stdout}${build.stderr}`);
      throw new Error('npm run build failed (output above)');
    }
  }

  say(`2/4  Starting the app on ${LOCAL_URL} as leavetrack_app…`);
  const log = createWriteStream(join(OUT, 'server.log'));
  // Keep idle connections open longer than a virtual user's pause (≤ 15s), as browsers keep
  // theirs to Vercel's edge. With Node's default (5s) every visit opens a new connection, and
  // Docker Desktop's port forwarding drops some of them ("dial: i/o timeout") — a test-rig limit,
  // not the app's (TASK-024 report).
  const server = spawn(
    'npx',
    ['next', 'start', '-p', String(PORT), '--keepAliveTimeout', '75000'],
    {
      detached: true,
      env: {
        ...process.env,
        APP_ENV: 'production',
        DATABASE_URL: databaseUrl(LOAD_DATABASE, {
          user: 'leavetrack_app',
          password: APP_ROLE_PASSWORD,
        }),
        SUPABASE_URL: 'http://127.0.0.1:54321',
        SUPABASE_ANON_KEY: 'load-test-placeholder-key',
        SENTRY_DSN: '',
        CRON_SECRET: '',
      },
    },
  );
  server.stdout.pipe(log);
  server.stderr.pipe(log);
  const stop = () => {
    try {
      process.kill(-(server.pid ?? 0), 'SIGTERM');
    } catch {
      // already gone
    }
  };
  process.on('exit', stop);
  // Ctrl-C or a kill: Node's default handler skips 'exit', which would leave the server running.
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      stop();
      process.exit(130);
    });
  }

  try {
    await waitForApp();
    // Warm up: compile caches, open the pool.
    const [token] = JSON.parse(readFileSync(join(OUT, 'sessions.json'), 'utf8'));
    for (let i = 0; i < 20; i += 1) {
      await fetch(`${LOCAL_URL}/api/leave-requests?scope=mine`, {
        headers: { Cookie: `lt_session=${token}` },
      });
    }

    say('3/4  Running k6 (this takes about 9 minutes with the defaults)…');
    const k6 = spawnSync(
      'docker',
      [
        'run',
        '--rm',
        '-v',
        `${join(OUT, '..')}:/scripts`,
        '-w',
        '/scripts',
        ...['BASE_URL', 'VUS', 'RAMP', 'HOLD', 'SPIKE_VUS', 'SPIKE'].flatMap((name) =>
          name === 'BASE_URL'
            ? ['-e', `BASE_URL=http://host.docker.internal:${PORT}`]
            : process.env[name]
              ? ['-e', `${name}=${process.env[name]}`]
              : [],
        ),
        K6_IMAGE,
        'run',
        '--quiet',
        '/scripts/scenario.js',
      ],
      { stdio: 'inherit' },
    );

    const summary = JSON.parse(readFileSync(join(OUT, 'summary.json'), 'utf8'));
    const m = summary.metrics;
    const network = probeUrl ? await probe(probeUrl) : null;

    say('4/4  Results (local production build, 800 synthetic staff)');
    say(`${''.padEnd(34)}${'p50'.padStart(8)}${'p95'.padStart(8)}${'p99'.padStart(8)}`);
    say(row('All calls (800 staff online)', m['http_req_duration{scenario:staff}']));
    say(row('  My requests + balances', m['http_req_duration{scenario:staff,call:list}']));
    say(row('  Older page', m['http_req_duration{scenario:staff,call:older-page}']));
    say(row('  Status tab', m['http_req_duration{scenario:staff,call:status-tab}']));
    say(row('Spike (200 users, no pause)', m['http_req_duration{scenario:spike}']));
    const failed = m['http_req_failed{scenario:staff}']?.values.rate ?? 0;
    say(
      `Errors: ${(failed * 100).toFixed(2)}%   Requests: ${m.http_reqs.values.count} (${m.http_reqs.values.rate.toFixed(1)}/s)`,
    );
    if (network) {
      say(
        `Live /api/health from here: p50 ${network.p50.toFixed(0)} ms, p95 ${network.p95.toFixed(0)} ms`,
      );
    }
    writeFileSync(
      join(OUT, 'results.json'),
      JSON.stringify({ at: new Date().toISOString(), network, k6: summary.metrics }, null, 1),
    );
    const passed = k6.status === 0;
    say(passed ? 'PASS — p95 under 500 ms and errors under 1%' : 'FAIL — see the thresholds above');
    process.exitCode = passed ? 0 : 1;
  } finally {
    stop();
  }
}

await main();
