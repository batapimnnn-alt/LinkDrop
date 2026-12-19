#!/usr/bin/env node
// Headless mode (no window): node core/cli.js [--port=8080] [--pin=123456] [--dir=./files] [--control]
'use strict';
const path = require('path');
const { createLinkDrop } = require('./server');
const args = process.argv.slice(2);
const arg = n => { const a = args.find(x => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : undefined; };

const ld = createLinkDrop({
  port: +(arg('port') || 8080), pin: arg('pin'),
  dir: arg('dir') || path.join(process.cwd(), 'linkdrop-files'),
  uiDir: path.join(__dirname, '..', 'ui'), control: args.includes('--control')
});
ld.start().then(port => {
  console.log('\n  LinkDrop is running. PIN: ' + ld.pin + '\n');
  ld.urls().forEach(u => console.log('  ' + u + '/?pin=' + ld.pin));
  console.log('\n  Files: ' + ld.dir + '\n  Remote control: ' + (ld.control ? 'ON' : 'off') + '\n');
}).catch(e => { console.error(e.message); process.exit(1); });
