//reads the env variable and passes it as compile time constant
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(
  new URL('../node_modules/@angular/cli/bin/ng.js', import.meta.url)
);

const args = process.argv.slice(2);
const command = args[0];

if (command === 'build' || command === 'serve') {
  args.push(
    '--define',
    `PRIMEUI_LICENSE_KEY=${JSON.stringify(process.env.PRIMEUI_LICENSE_KEY ?? '')}`
  );
}

const result = spawnSync(process.execPath, [cli, ...args], {
  stdio: 'inherit'
});

if (result.error) {
  throw result.error;
}

process.exit(result.status ?? 1);
