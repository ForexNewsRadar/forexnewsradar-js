#!/usr/bin/env node

import { runCli } from '../dist/cli.js';

process.stdout.on('error', (err) => {
  if (err && err.code === 'EPIPE') process.exit(0);
});

const exitCode = await runCli(process.argv.slice(2), {
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
  isTty: Boolean(process.stdout.isTTY),
  env: process.env,
});
process.exitCode = exitCode;
