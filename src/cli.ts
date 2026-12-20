import { runCheck } from './check';
import { runBatch, runUrlsBatch } from './batch';
import { printSummary } from './report';
import { runFix, printFixSummary } from './fix';
import { buildSite } from './site';
import { startApp } from './app';
import { AppError } from './errors';

const [command, arg] = process.argv.slice(2);

const usage = (): never => {
  console.error('Usage:');
  console.error('  npx tsx src/cli.ts check <dev.to article URL>');
  console.error('  npx tsx src/cli.ts batch <dev.to username>');
  console.error('  npx tsx src/cli.ts batch --urls <file with one dev.to article URL per line>');
  console.error('  npx tsx src/cli.ts fix <dev.to article URL>');
  console.error('  npx tsx src/cli.ts site');
  console.error('  npx tsx src/cli.ts app');
  process.exit(2);
};

try {
  if (command === 'check' && arg) {
    const report = await runCheck(arg);
    printSummary(report);
  } else if (command === 'batch' && arg === '--urls') {
    const file = process.argv[4] ?? usage();
    await runUrlsBatch(file);
  } else if (command === 'batch' && arg) {
    await runBatch(arg);
  } else if (command === 'fix' && arg) {
    const fixReport = await runFix(arg);
    printFixSummary(fixReport);
  } else if (command === 'site') {
    const { siteDir, model, fromExamples } = buildSite();
    const s = model.stats;
    console.log(`site: ${siteDir}/index.html${fromExamples ? ' (built from examples/)' : ''}`);
    console.log(
      `numbers: scanned ${s.myScanned}, tested ${s.myTested}, problems ${s.myWithProblems}, older checked ${s.olderChecked}, older broken ${s.olderBroken}, repaired ${s.blocksRepaired}, left for human ${s.blocksLeftHuman}`,
    );
  } else if (command === 'app') {
    await startApp();
  } else {
    usage();
  }
} catch (e) {
  if (e instanceof AppError) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
  throw e;
}
