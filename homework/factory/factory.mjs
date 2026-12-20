import { runCli } from './src/cli/index.mjs';
import './src/export/events.mjs';

try {
  console.log(await runCli(process.argv.slice(2)));
} catch (error) {
  console.error(`Помилка — ${error.message}`);
  process.exitCode = 1;
}
