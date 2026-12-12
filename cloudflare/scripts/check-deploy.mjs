import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
function stop(message) { console.error(message); process.exit(1); }
const path = new URL('../wrangler.jsonc',import.meta.url);
const text = await readFile(path,'utf8');
const config = JSON.parse(text.split('\n').filter(line => !/^\s*\/\//.test(line)).join('\n'));
const id = config.hyperdrive?.find(x => x.binding==='DB')?.id;
if (!id || !/^(?!0{32}$)[a-f0-9]{32}$/i.test(id))
  stop('Fill your Hyperdrive ID in cloudflare/wrangler.jsonc first. Use a NEW personal database. See docs/LIVE_PERSONAL.md.');
// Query through Wrangler's existing login. Never print its response or origin credentials.
const cli = new URL('../node_modules/wrangler/bin/wrangler.js',import.meta.url);
const result = spawnSync(process.execPath,[fileURLToPath(cli),
  'hyperdrive','get',id],{ cwd:fileURLToPath(new URL('../',import.meta.url)),encoding:'utf8',env:{...process.env,WRANGLER_SEND_METRICS:'false'} });
if (result.status!==0) stop('Cannot verify Hyperdrive. Run npx wrangler login and check the selected Cloudflare account.');
try {
  const output = result.stdout;
  const db = JSON.parse(output.slice(output.indexOf('{'),output.lastIndexOf('}')+1));
  if (db.caching?.disabled !== true)
    stop('STOP: disable Hyperdrive query caching before deployment. Session revocation and private data must never be cached.');
} catch { stop('Could not verify Hyperdrive caching settings. Do not deploy until caching is confirmed disabled.'); }
console.log("Deploying '"+config.name+"' with private API caching disabled. PBKDF2 remains 600,000 rounds. Free CPU limits still apply; production Free runtime is unverified.");
