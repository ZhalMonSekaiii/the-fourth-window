// THE FOURTH WINDOW — make.fun X Video Bounty Entrypoint (Node 22 stdlib only)
// Freshness anchor: makefun anchor cb5c4b42001589fecb22cf618e7e1f052a5402ca round 34437761

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const X_POST_URL_RE =
  /^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/(?:i\/web|[A-Za-z0-9_]{1,32})\/status\/\d+(?:[/?#].*)?$/;

function runEntry(): void {
  const botRoot = resolve(process.env.MAKEFUN_BOT_DIR || '/bot');
  const outRoot = resolve(process.env.MAKEFUN_OUTPUT_DIR || '/output');
  const sourcePostPath = join(botRoot, 'POST.json');
  const targetPostPath = join(outRoot, 'POST.json');

  const rawText = readFileSync(sourcePostPath, 'utf8');
  const parsed = JSON.parse(rawText) as { url?: unknown };

  if (typeof parsed?.url !== 'string' || !X_POST_URL_RE.test(parsed.url.trim())) {
    throw new Error(`Invalid X post URL in ${sourcePostPath}: ${String(parsed?.url)}`);
  }

  const normalizedPayload = JSON.stringify({ url: parsed.url.trim() }) + '\n';
  mkdirSync(outRoot, { recursive: true });
  writeFileSync(targetPostPath, normalizedPayload, 'utf8');
}

try {
  runEntry();
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Entrypoint failed: ${message}\n`);
  process.exit(1);
}
