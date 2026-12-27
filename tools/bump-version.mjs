#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const VERSION_QUERY_RE = /(\?v=)(\d+\.\d+\.\d+)(?=["'`\s&)|]|$)/g;
const DATASET_VERSION_RE = /(dataset\.version\s*!==\s*['"])([^'"]+)(['"])/g;
const FALLBACK_VERSION_RE = /(const\s+FALLBACK_VERSION\s*=\s*['"])([^'"]+)(['"])/g;
const MODEL_VERSION_RE = /(export\s+const\s+VERSION\s*=\s*['"])([^'"]+)(['"])/g;
const MANIFEST_VERSION_RE = /("version"\s*:\s*")([^"]+)(")/g;

function walkJsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkJsFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.js')) results.push(full);
  }
  return results.sort();
}

function collectFiles() {
  const srcDir = path.join(ROOT, 'src');
  const srcFiles = fs.existsSync(srcDir) ? walkJsFiles(srcDir) : [];
  return [
    path.join(ROOT, 'manifest.json'),
    path.join(ROOT, 'index.js'),
    ...srcFiles,
  ].filter(p => fs.existsSync(p));
}

function rel(filePath) {
  return path.relative(ROOT, filePath).replace(/\\/g, '/');
}

function transformLine(filePath, line, expected, mode) {
  const isVendor = path.basename(filePath) === 'reading-vendor.js';
  const base = path.basename(filePath);
  const mismatches = [];
  let count = 0;
  let next = line;

  const apply = (regex, getVer, replacer, label) => {
    regex.lastIndex = 0;
    next = next.replace(regex, (...args) => {
      const found = getVer(args);
      count++;
      if (found !== expected) {
        mismatches.push({ label, found, expected });
        return mode === 'bump' ? replacer(args, expected) : args[0];
      }
      return args[0];
    });
  };

  if (base === 'manifest.json') {
    apply(MANIFEST_VERSION_RE, a => a[2], (a, v) => `${a[1]}${v}${a[3]}`, 'manifest version');
  } else {
    if (base === 'index.js') {
      apply(FALLBACK_VERSION_RE, a => a[2], (a, v) => `${a[1]}${v}${a[3]}`, 'FALLBACK_VERSION');
      apply(DATASET_VERSION_RE, a => a[2], (a, v) => `${a[1]}${v}${a[3]}`, 'dataset.version');
    }
    if (base === 'model.js') {
      apply(MODEL_VERSION_RE, a => a[2], (a, v) => `${a[1]}${v}${a[3]}`, 'export const VERSION');
    }
    if (!isVendor || /^\s*(?:import|export)\b/.test(line)) {
      apply(VERSION_QUERY_RE, a => a[2], (a, v) => `${a[1]}${v}`, '?v=');
    }
  }
  return { line: next, count, mismatches };
}

function runCheck() {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const expected = String(manifest.version || '').trim();
  const issues = [];
  if (!SEMVER_RE.test(expected)) {
    issues.push(`manifest.json: version "${expected}" 不符合 x.y.z 格式`);
  }

  const files = collectFiles();
  let totalChecks = 0;
  for (const filePath of files) {
    const content = fs.readFileSync(filePath, 'utf8');
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const res = transformLine(filePath, lines[i], expected, 'check');
      totalChecks += res.count;
      for (const m of res.mismatches) {
        issues.push(`${rel(filePath)}:${i + 1} [${m.label}] 期望 "${m.expected}"，实际 "${m.found}"`);
      }
    }
  }

  if (issues.length) {
    console.error(`[CHECK FAILED] 发现 ${issues.length} 处版本号不一致（基准 manifest.json = ${expected}）：`);
    for (const issue of issues) console.error(`  - ${issue}`);
    process.exit(1);
  }
  console.log(`[CHECK PASSED] 全部 ${files.length} 个文件、${totalChecks} 处版本标记与 manifest.json (${expected}) 完全一致。`);
}

function runBump(newVersion) {
  if (!SEMVER_RE.test(newVersion)) {
    console.error(`版本号格式无效: "${newVersion}"，请使用 x.y.z（例如 1.4.2）。`);
    process.exit(1);
  }
  const files = collectFiles();
  let changedFiles = 0;
  let totalReplacements = 0;

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, 'utf8');
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    const lines = content.split(/\r?\n/);
    let fileChanged = false;
    let fileReplacements = 0;

    const updated = lines.map(line => {
      const res = transformLine(filePath, line, newVersion, 'bump');
      if (res.mismatches.length) {
        fileChanged = true;
        fileReplacements += res.mismatches.length;
      }
      return res.line;
    });

    if (fileChanged) {
      fs.writeFileSync(filePath, updated.join(eol), 'utf8');
      changedFiles++;
      totalReplacements += fileReplacements;
    }
  }
  console.log(`[BUMP DONE] 已将版本号同步为 ${newVersion}：修改 ${changedFiles} 个文件，替换 ${totalReplacements} 处。`);
}

const arg = process.argv[2];
if (!arg || arg === '--check') {
  runCheck();
} else if (arg === '--help' || arg === '-h') {
  console.log('用法:\n  node tools/bump-version.mjs --check\n  node tools/bump-version.mjs <x.y.z>');
} else {
  runBump(arg);
}
