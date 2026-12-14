// Run the workspace Angular CLI with the build-time PrimeUI configuration.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Resolve the workspace-installed Angular CLI using this script location.
const cli = fileURLToPath(
  new URL('../node_modules/@angular/cli/bin/ng.js', import.meta.url)
);

const args = process.argv.slice(2);
const command = args[0];

// Only build and serve receive the browser compile-time define. JSON.stringify
// quotes the value for the CLI without shell interpolation. The value can
// appear in client output.
if (command === 'build' || command === 'serve') {
  args.push(
    '--define',
    `PRIMEUI_LICENSE_KEY=${JSON.stringify(process.env.PRIMEUI_LICENSE_KEY ?? '')}`
  );
}

// Inherit the terminal streams and propagate the CLI exit status to npm.
const result = spawnSync(process.execPath, [cli, ...args], {
  stdio: 'inherit'
});

if (result.error) {
  throw result.error;
}

process.exit(result.status ?? 1);
