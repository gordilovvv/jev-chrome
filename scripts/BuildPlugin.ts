import { chmodSync, copyFileSync } from 'node:fs';
import { build } from 'esbuild';

const OUT = 'plugin/server/Mcp.mjs';

await build({
    entryPoints: ['src/Mcp.ts'],
    outfile: OUT,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    conditions: ['development'],
    banner: {
        js: "#!/usr/bin/env node\nimport { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);",
    },
});
chmodSync(OUT, 0o755);
copyFileSync('src/Adapters/Input/MacInputHelper.swift', 'plugin/server/MacInputHelper.swift');
console.log(`built ${OUT}`);
