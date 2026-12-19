import { runCheck } from './check';
import { runBatch } from './batch';
import { printSummary } from './report';
import { AppError } from './errors';

const [command, arg] = process.argv.slice(2);

const usage = () => {
  console.error('Usage:');
  console.error('  npx tsx src/cli.ts check <dev.to article URL>');
  console.error('  npx tsx src/cli.ts batch <dev.to username>');
  process.exit(2);
};

if (command === 'check' && arg) {
  try {
    const report = await runCheck(arg);
    printSummary(report);
  } catch (e) {
    if (e instanceof AppError) {
      console.error(`error: ${e.message}`);
      process.exit(1);
    }
    throw e;
  }
} else if (command === 'batch' && arg) {
  await runBatch(arg.replace(/^@/, ''));
} else {
  usage();
}
