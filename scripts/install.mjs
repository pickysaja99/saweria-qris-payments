#!/usr/bin/env node
/**
 * Copy this skill into the skill folders used by Hermes, Claude Code, Codex,
 * OpenCode, and the shared .agents folder.
 *
 * Usage:
 *   node scripts/install.mjs                     # all global targets
 *   node scripts/install.mjs --target=hermes     # one or more, comma separated
 *   node scripts/install.mjs --project ./app     # also copy to <app>/.agents/skills/<name>
 *
 * Targets:
 *   hermes    ~/.hermes/skills/payments/<name>
 *   claude    ~/.claude/skills/<name>
 *   agents    ~/.agents/skills/<name>
 *   codex     ~/.codex/skills/<name>   (plus agents)
 *   opencode  ~/.config/opencode/skills/<name>   (plus agents)
 */
import { cpSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE = resolve(HERE, '..');
const HOME = homedir();

const SKILL_NAME = 'saweria-qris-payments';

function parseArgs(argv) {
  const options = { targets: ['all'], project: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--target=')) {
      options.targets = arg
        .slice('--target='.length)
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
    } else if (arg === '--target' && argv[i + 1]) {
      options.targets = argv[i + 1]
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      i += 1;
    } else if (arg === '--project' && argv[i + 1]) {
      options.project = resolve(argv[i + 1]);
      i += 1;
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
const allTargets = ['hermes', 'claude', 'agents', 'codex', 'opencode'];
const requested = options.targets.includes('all') ? allTargets : options.targets;

const valid = new Set([...allTargets, 'all']);
const unknown = requested.filter((t) => !valid.has(t));
if (unknown.length > 0) {
  console.error(`Unknown target(s): ${unknown.join(', ')}. Valid: ${allTargets.join(', ')}, all`);
  process.exit(1);
}

const destinations = [];
const add = (group, dest) => destinations.push({ group, dest });

for (const target of requested) {
  if (target === 'hermes') {
    add('hermes', join(HOME, '.hermes', 'skills', 'payments', SKILL_NAME));
  } else if (target === 'claude') {
    add('claude', join(HOME, '.claude', 'skills', SKILL_NAME));
  } else if (target === 'agents') {
    add('agents', join(HOME, '.agents', 'skills', SKILL_NAME));
  } else if (target === 'codex') {
    add('codex', join(HOME, '.agents', 'skills', SKILL_NAME));
    add('codex', join(HOME, '.codex', 'skills', SKILL_NAME));
  } else if (target === 'opencode') {
    add('opencode', join(HOME, '.agents', 'skills', SKILL_NAME));
    add('opencode', join(HOME, '.config', 'opencode', 'skills', SKILL_NAME));
  }
}

if (options.project) {
  add('project', join(options.project, '.agents', 'skills', SKILL_NAME));
}

if (!existsSync(join(SOURCE, 'SKILL.md'))) {
  console.error(`SKILL.md not found in ${SOURCE}`);
  process.exit(1);
}

const sourceNorm = resolve(SOURCE) + sep;
const installed = [];
const skipped = [];

function copySkill(dest) {
  const target = resolve(dest);
  if (target === resolve(SOURCE)) {
    skipped.push(`${target} (source is already here)`);
    return;
  }
  if (existsSync(target) && target.startsWith(sourceNorm)) {
    skipped.push(`${target} (inside source tree)`);
    return;
  }
  mkdirSync(dirname(target), { recursive: true });
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
  cpSync(SOURCE, target, { recursive: true });
  if (!statSync(join(target, 'SKILL.md')).isFile()) {
    throw new Error(`SKILL.md missing after copy to ${target}`);
  }
  installed.push(target);
}

const seen = new Set();
const uniqueDestinations = destinations.filter(({ dest }) => {
  const key = resolve(dest);
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
});

try {
  for (const { dest } of uniqueDestinations) copySkill(dest);
} catch (err) {
  console.error('Install failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
}

console.log(`Installed "${SKILL_NAME}" (${installed.length} location${installed.length === 1 ? '' : 's'}):`);
for (const dir of installed) console.log(`  - ${dir}`);
if (skipped.length > 0) {
  console.log('Skipped:');
  for (const dir of skipped) console.log(`  - ${dir}`);
}
console.log('\nHermes note: if the skill is inside a project (.hermes/skills or .agents/skills), run `hermes skills trust` in that project root.');
console.log('Freebuff note: save SKILL.md as an account skill from Settings → Skills, or keep this folder under .agents/skills/ in the project.');
