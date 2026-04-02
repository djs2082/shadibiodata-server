#!/usr/bin/env node
/**
 * Build script — bundles each Lambda with esbuild into a single file,
 * then zips it for AWS Lambda deployment.
 *
 * Usage:
 *   node scripts/build.mjs               # build both payment lambdas
 *   node scripts/build.mjs phonepe       # build PhonePe only
 *   node scripts/build.mjs razorpay      # build Razorpay only
 */

import { execSync } from 'child_process';
import { mkdirSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT      = resolve(__dirname, '..');
const DIST      = resolve(ROOT, 'dist');

const GATEWAYS = {
  phonepe: {
    entry:  'lambdas/phonepe/lambda.mjs',
    out:    'dist/phonepe/lambda.js',
    zip:    'dist/phonepe-lambda.zip',
  },
  razorpay: {
    entry:  'lambdas/razorpay/lambda.mjs',
    out:    'dist/razorpay/lambda.js',
    zip:    'dist/razorpay-lambda.zip',
  },
};

function run(cmd, cwd = ROOT) {
  console.log(`  $ ${cmd}`);
  execSync(cmd, { cwd, stdio: 'inherit' });
}

function build(name) {
  const g = GATEWAYS[name];
  if (!g) { console.error(`Unknown gateway: ${name}`); process.exit(1); }

  console.log(`\n▶  Building ${name} Lambda…`);

  // 1. Bundle with esbuild — resolves all imports into a single file
  //    No node_modules needed in the zip (crypto is built into Node.js runtime)
  run(`npx esbuild ${g.entry} \
    --bundle \
    --platform=node \
    --target=node20 \
    --format=esm \
    --outfile=${g.out} \
    --external:@aws-sdk/*`);
  //    @aws-sdk/* is excluded — Lambda runtime provides it natively

  // 2. Write package.json with "type": "module" so Lambda treats the bundle as ESM (Option B)
  const outDir = resolve(ROOT, g.out.replace(/\/[^/]+$/, ''));
  writeFileSync(resolve(outDir, 'package.json'), JSON.stringify({ type: 'module' }, null, 2));

  // 3. Zip bundled file + package.json
  run(`zip -j ${resolve(ROOT, g.zip)} ${resolve(ROOT, g.out)} ${resolve(outDir, 'package.json')}`);

  console.log(`  ✅  ${name}: ${g.zip}`);
}

// ─── Main ─────────────────────────────────────────────────────────────────────

mkdirSync(resolve(DIST, 'phonepe'),  { recursive: true });
mkdirSync(resolve(DIST, 'razorpay'), { recursive: true });

const target = process.argv[2];

if (target) {
  build(target);
} else {
  build('phonepe');
  build('razorpay');
}

console.log('\n✅  All builds complete. Zips are in dist/\n');
