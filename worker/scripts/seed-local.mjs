// Local development seed helper: calls the running Worker's protected /api/auth/bootstrap endpoint
// using the SETUP_SECRET from worker/.dev.vars.
import fs from 'node:fs';
import path from 'node:path';

const devVarsPath = path.resolve(process.cwd(), '.dev.vars');
if (!fs.existsSync(devVarsPath)) {
  console.error('Missing worker/.dev.vars. Copy worker/.dev.vars.example to worker/.dev.vars first.');
  process.exit(1);
}

const raw = fs.readFileSync(devVarsPath, 'utf8');
const env = {};
for (const line of raw.split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) continue;
  const idx = trimmed.indexOf('=');
  if (idx > 0) {
    env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }
}

const secret = env.SETUP_SECRET;
if (!secret) {
  console.error('SETUP_SECRET is missing in worker/.dev.vars');
  process.exit(1);
}

const targetUrl = process.env.WORKER_URL || 'http://127.0.0.1:8787';
const res = await fetch(`${targetUrl}/api/auth/bootstrap`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-Setup-Secret': secret,
  },
  body: JSON.stringify({ forceReset: process.argv.includes('--reset') }),
});

const data = await res.json();
if (!res.ok) {
  console.error('Bootstrap failed:', data);
  process.exit(1);
}
console.log('Seed result:', data);
