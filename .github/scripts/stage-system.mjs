#!/usr/bin/env node
// officina-pipeline-template: officina-m0@0.3.0
//
// stage-system.mjs — stages the installable Foundry system into <out-dir>
// with contents at what will become the ZIP ROOT, then pins the staged
// system.json to the release tag:
//   - version:  the tag name (release tags are bare semver versions)
//   - download: <server>/<owner>/<repo>/releases/download/<tag>/system.zip
// The committed system.json is never modified — only the staged copy — so a
// fresh clone rebuilds the same artifact with no Officina instance
// (pipeline-scaffolding spec: generated repo is standalone). The manifest
// field is left untouched: Officina chooses it at export time from repo
// visibility (GitHub Releases "latest" URL vs VPS mirror — design Decision 3).
//
// Usage: node .github/scripts/stage-system.mjs <ref-name> <out-dir>
//   <ref-name>  "v1.2.3" on tag builds; a branch name on workflow_dispatch
//               smoke builds (manifest then staged untouched).
//   <out-dir>   staging directory, recreated fresh on every run.
//
// Everything in the repo is staged except development-only entries
// (EXCLUDED below). Shipping the project source alongside the generated
// system files is deliberate: Foundry ignores unknown files, and a fixed
// exclusion list keeps the artifact deterministic without this script
// needing to know the generator's full output layout.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';

const EXCLUDED = new Set([
  '.git',
  '.github',
  'node_modules',
  'dist',
  'package.json',
  'package-lock.json',
]);

const RELEASE_TAG_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+(?:[-+].*)?$/;

const [refName, outDirArg] = process.argv.slice(2);
if (refName === undefined || outDirArg === undefined) {
  process.stderr.write('usage: node .github/scripts/stage-system.mjs <ref-name> <out-dir>\n');
  process.exit(2);
}

const repoRoot = process.cwd();
const outDir = resolve(repoRoot, outDirArg);

const manifest = JSON.parse(readFileSync(join(repoRoot, 'system.json'), 'utf8'));

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

for (const entry of readdirSync(repoRoot).sort()) {
  if (EXCLUDED.has(entry)) continue;
  cpSync(join(repoRoot, entry), join(outDir, entry), { recursive: true });
}

if (RELEASE_TAG_PATTERN.test(refName)) {
  manifest.version = refName;
  const server = process.env.GITHUB_SERVER_URL;
  const repo = process.env.GITHUB_REPOSITORY;
  if (server !== undefined && repo !== undefined) {
    manifest.download =
      server + '/' + repo + '/releases/download/' + refName + '/system.zip';
  }
}

writeFileSync(join(outDir, 'system.json'), JSON.stringify(manifest, null, 2) + '\n');

// Hard gate (11.2 zip-audit finding): every file the manifest declares must
// actually be in the staged tree, or the installed system cannot load.
const declared = [
  ...(Array.isArray(manifest.esmodules) ? manifest.esmodules : []),
  ...(Array.isArray(manifest.styles) ? manifest.styles : []),
];
const missing = declared.filter((rel) => !existsSync(join(outDir, rel)));
if (missing.length > 0) {
  process.stderr.write(
    'staging error: system.json declares files that are not in the staged system: ' +
      missing.join(', ') + '\n',
  );
  process.exit(1);
}
process.stderr.write('staged system into ' + outDir + '\n');
