import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CheckReport, CopyResult } from './check';

export function writeReportFile(report: CheckReport, dir: string): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${report.slug}.json`);
  writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
  return file;
}

const VERDICT_TEXT: Record<CheckReport['verdict'], string> = {
  'no-break-found': 'NO BREAK FOUND — no error appears under the new versions that was not already there',
  'broken-by-updates': 'BROKEN BY UPDATES — errors appear under the new versions that were not there at publish time',
  'article-error': 'ARTICLE ERROR — problems in the article itself (no update break found)',
  'could-not-check': 'COULD NOT CHECK',
};

function copyLine(label: string, c: CopyResult | null): string {
  if (!c) return `${label}: not run`;
  if (!c.installOk) return `${label}: install FAILED — ${c.installLog.split('\n').at(-1) ?? c.installLog.slice(0, 120)}`;
  const n = c.errors.length;
  return `${label}: install ok · tsc ${c.typecheckOk ? 'passed' : `${n} error${n === 1 ? '' : 's'}`}`;
}

export function printSummary(r: CheckReport): void {
  const w = (s: string) => process.stdout.write(s);
  const changed = r.packages.filter((p) => p.changed);
  const extra =
    r.verdict === 'broken-by-updates' && r.articleErrors.length > 0
      ? ` (+ ${r.articleErrors.length} article error${r.articleErrors.length === 1 ? '' : 's'})`
      : '';

  w(`tutorial-fixer — ${r.title}\n`);
  w(`${r.url} · published ${r.publishedAt.slice(0, 10)} · by @${r.username}\n\n`);
  w(`Verdict: ${VERDICT_TEXT[r.verdict]}${extra}\n`);
  if (r.reason) w(`  reason: ${r.reason}\n`);
  w(`Coverage: ${r.coverage.checked} of ${r.coverage.total} code blocks checked\n`);

  if (r.updateBreaks.length > 0) {
    w(`\nUpdate breaks (${r.updateBreaks.length}):\n`);
    for (const b of r.updateBreaks.slice(0, 12)) {
      const versions = b.pkg ? `${b.pkg} ${b.thenVersion} → ${b.nowVersion}` : 'package undetermined';
      w(`  ${versions} · ${b.file}:${b.line} ${b.code}: ${b.message}\n`);
    }
    if (r.updateBreaks.length > 12) w(`  … ${r.updateBreaks.length - 12} more in the report\n`);
    if (r.culprits.length === 0) w('  no single package update reproduces the errors on its own (combination)\n');
    else w(`  caused by: ${r.culprits.join(', ')}\n`);
    if (r.bisectUntested.length > 0) w(`  could not test this package alone (install failed): ${r.bisectUntested.join(', ')}\n`);
  }

  if (r.articleErrors.length > 0) {
    w(`\nArticle errors (${r.articleErrors.length}):\n`);
    for (const e of r.articleErrors.slice(0, 10)) {
      w(`  [${e.kind}]${e.block !== null ? ` block #${e.block + 1}` : ''}: ${e.detail}\n`);
    }
    if (r.articleErrors.length > 10) w(`  … ${r.articleErrors.length - 10} more in the report\n`);
  }

  if (r.typeDisagreements.length > 0) {
    w(`\nTypes disagree, not counted (${r.typeDisagreements.length}):\n`);
    for (const e of r.typeDisagreements.slice(0, 5)) {
      w(`  ${e.block !== null ? `block #${e.block + 1}: ` : ''}${e.detail.slice(0, 140)}\n`);
    }
    if (r.typeDisagreements.length > 5) w(`  … ${r.typeDisagreements.length - 5} more in the report\n`);
  }

  if (r.missingContext.length > 0) {
    w(`\nMissing context, not counted (${r.missingContext.length}):\n`);
    for (const e of r.missingContext.slice(0, 5)) {
      w(`  ${e.block !== null ? `block #${e.block + 1}: ` : ''}${e.detail.slice(0, 140)}\n`);
    }
    if (r.missingContext.length > 5) w(`  … ${r.missingContext.length - 5} more in the report\n`);
  }

  w('\n');
  w(`${copyLine('THEN copy', r.then)}\n`);
  w(`${copyLine('NOW copy', r.now)}\n`);

  w('\n');
  if (r.packages.length === 0) {
    w('Packages: none referenced by the article\n');
  } else {
    w(`Packages: ${r.packages.length} total, ${changed.length} changed since publish\n`);
    for (const p of changed.slice(0, 15)) {
      w(`  ${p.name}  ${p.then} → ${p.now}${p.pinned ? ' (pinned in article)' : ''}\n`);
    }
    if (changed.length > 15) w(`  … ${changed.length - 15} more in the report\n`);
  }

  const snippets = r.blocks.filter((b) => b.mode === 'snippet').length;
  const files = r.blocks.filter((b) => b.mode === 'file' || b.mode === 'mislabelled-file').length;
  const skipped = r.blocks.filter((b) => b.mode === 'not-checkable' || b.mode === 'does-not-parse').length;
  const nothing = r.parsedNothingToCheck.length;
  if (r.blocks.length > 0) {
    w(`\nBlocks: ${files} from files, ${snippets} checked as snippets, ${nothing} parsed nothing to check, ${skipped} excluded (not parseable)\n`);
  }
  if (r.unplacedOther.length > 0) {
    w(`Unplaced non-code blocks: ${r.unplacedOther.map((b) => `#${b.index + 1} (${b.lang}, line ${b.line})`).join(', ')}\n`);
  }
  if (r.duplicatePaths.length > 0) {
    w(`Duplicate file paths (last block wins): ${[...new Set(r.duplicatePaths)].join(', ')}\n`);
  }
  for (const warn of r.warnings) w(`warning: ${warn}\n`);

  w(`\nReport: reports/${r.slug}.json · took ${r.seconds.toFixed(1)}s\n`);
}
