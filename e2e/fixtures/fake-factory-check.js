#!/usr/bin/env node
// Stands in for `factory-s2 check` in e2e: prints the JSON the test left in .fake-check.json (read from the working directory,
// which designc sets to the registry) and exits like the real command: 0 ok, 1 errors. No dotnet, no Factory.
const fs = require('fs');
let text;
try { text = fs.readFileSync('.fake-check.json', 'utf8'); } catch { process.stderr.write('fake check: no .fake-check.json\n'); process.exit(2); }
process.stdout.write(text);
process.exit(JSON.parse(text).ok ? 0 : 1);
