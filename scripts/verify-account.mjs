#!/usr/bin/env node
/**
 * Read-only check that a Saweria username resolves to a user ID on its profile page.
 * It does NOT create any invoice and does NOT touch Saweria account settings.
 *
 * Usage: node scripts/verify-account.mjs <saweria_username>
 * Exit 0 when a user ID is found, 1 otherwise.
 */
const FRONTEND = 'https://saweria.co';

const args = process.argv.slice(2);
const rawUsername = (args[0] || process.env.SAWERIA_USERNAME || '').trim();
const username = rawUsername.replace(/^@/, '').toLowerCase();

if (!/^[a-z0-9_-]{3,30}$/.test(username)) {
  console.error('Usage: node scripts/verify-account.mjs <saweria_username>');
  console.error('Username must be 3-30 chars: lowercase letters, numbers, "_" or "-".');
  process.exit(1);
}

const headers = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

function extractUserId(html) {
  const source = typeof html === 'string' ? html : JSON.stringify(html);
  const match =
    source.match(/"id":"([0-9a-fA-F-]{36})"/) ||
    source.match(/"user_id":"([0-9a-fA-F-]{36})"/) ||
    source.match(/"id":"([0-9a-fA-F-]+)"/);
  return match ? match[1] : null;
}

async function main() {
  let lastError = '';
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(`${FRONTEND}/${username}`, {
        headers,
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
      } else {
        const html = await res.text();
        const userId = extractUserId(html);
        if (userId) {
          console.log(`OK: Saweria username "${username}" -> user ID ${userId}`);
          console.log('Profile page is readable. Make sure the account is active and payout details are set at saweria.co.');
          process.exit(0);
        }
        lastError = 'profile page returned no user ID (account may be inactive or the page layout changed)';
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (attempt < 3) {
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }

  console.error(`FAIL: could not resolve Saweria username "${username}" (${lastError}).`);
  console.error('Check the username, confirm the profile opens in a browser, and complete payout settings at saweria.co.');
  process.exit(1);
}

main();
