// Prepare la base de test : copie de la base de developpement, pour que les tests ne touchent jamais aux vraies donnees
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const { pgTool, pgEnv } = require('../server/backup');

const source = new URL(process.env.DATABASE_URL);
const name = process.argv[2] || 'pnrd_test';
if (!['pnrd_test', 'pnrd_demo'].includes(name)) throw new Error('Seules les bases de test et de demonstration peuvent etre recreees');
if (source.pathname === `/${name}`) throw new Error('DATABASE_URL pointe deja sur la base de test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pnrd-basetest-'));
const dump = path.join(tmp, 'base.dump');
const admin = { env: { ...pgEnv(), PGDATABASE: 'postgres' }, stdio: 'ignore' };
try {
  execFileSync(pgTool('pg_dump'), ['-Fc', '-f', dump], { env: pgEnv(), stdio: 'ignore' });
  execFileSync(pgTool('psql'), ['-v', 'ON_ERROR_STOP=1', '-c', `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`, '-c', `CREATE DATABASE ${name}`], admin);
  execFileSync(pgTool('pg_restore'), ['--no-owner', '-d', name, dump], { env: pgEnv(), stdio: 'ignore' });
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
