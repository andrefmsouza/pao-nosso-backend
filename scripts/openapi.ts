// Writes docs/openapi.json. CI checks that the committed file matches the code (npm run openapi:check).
import { readFileSync, writeFileSync } from 'node:fs';
import { buildOpenApiSpec } from '../src/openapi/spec.js';

const FILE = 'docs/openapi.json';
// The server URL depends on PUBLIC_URL: pin it so the file does not change between machines
const spec = { ...buildOpenApiSpec(), servers: [{ url: 'http://localhost:3000' }] };
const content = `${JSON.stringify(spec, null, 2)}\n`;

if (process.argv.includes('--check')) {
    let current = '';
    try {
        current = readFileSync(FILE, 'utf8');
    } catch {
        // Missing file: reported below
    }
    if (current.replace(/\r\n/g, '\n') !== content) {
        console.error(`${FILE} is out of date. Run npm run openapi and commit the result.`);
        process.exit(1);
    }
    console.log(`${FILE} is up to date.`);
} else {
    writeFileSync(FILE, content);
    console.log(`Wrote ${FILE}`);
}
