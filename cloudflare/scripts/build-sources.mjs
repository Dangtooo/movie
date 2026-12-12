import { copyFile, mkdir } from 'node:fs/promises';
const root = new URL('../../', import.meta.url);
const target = new URL('../sources/src/app/', import.meta.url);
await mkdir(target, { recursive: true });
for (const file of ['__init__.py','auth_inputs.py','personal_input.py','edge_sources.py','kkphim.py','nguonc.py','schemas.py','identity.py','discovery.py']) {
  await copyFile(new URL('backend/app/' + file, root), new URL(file, target));
}
console.log('Prepared existing Python source adapters (no SQLAlchemy/psycopg in Worker).');
