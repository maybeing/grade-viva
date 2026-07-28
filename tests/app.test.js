import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GradeVivaDatabase } from '../src/db.js';
import { createGradeVivaServer } from '../src/server.js';

async function startApp() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'grade-viva-'));
  const databasePath = path.join(directory, 'test.sqlite');
  const db = new GradeVivaDatabase(databasePath);
  const server = createGradeVivaServer({ db });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    db,
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: async () => {
      await new Promise(resolve => server.close(resolve));
      db.close();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  };
}

function client(baseUrl) {
  let accessToken = null;
  let cookie = null;
  return {
    get accessToken() { return accessToken; },
    setAccessToken(value) { accessToken = value; },
    async request(pathname, options = {}) {
      const headers = new Headers(options.headers || {});
      if (options.body) headers.set('Content-Type', 'application/json');
      if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
      if (cookie) headers.set('Cookie', cookie);
      const response = await fetch(`${baseUrl}${pathname}`, { ...options, headers });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      const payload = await response.json();
      return { response, payload };
    },
    applySession(payload) { accessToken = payload.accessToken; }
  };
}

test('configuração, autenticação, banco e controle de acesso', async t => {
  const app = await startApp();
  t.after(app.close);
  const admin = client(app.baseUrl);

  let result = await admin.request('/api/status');
  assert.equal(result.payload.initialized, false);

  result = await admin.request('/api/setup', {
    method: 'POST',
    body: JSON.stringify({
      organizationName: 'Escola Teste',
      adminName: 'Administrador',
      email: 'admin@teste.local',
      password: 'Senha123'
    })
  });
  assert.equal(result.response.status, 201);
  admin.applySession(result.payload);

  const stored = app.db.db.prepare('SELECT password_hash, password_salt FROM users WHERE email = ?').get('admin@teste.local');
  assert.notEqual(stored.password_hash, 'Senha123');
  assert.ok(stored.password_hash.length > 64);
  assert.ok(stored.password_salt.length >= 32);

  result = await admin.request('/api/bootstrap');
  assert.equal(result.response.status, 200);
  assert.equal(result.payload.organization.name, 'Escola Teste');
  assert.equal(result.payload.academic.teachers.length, 0);
  assert.equal(result.payload.academic.lessons.length, 0);
  assert.ok(result.payload.permissions.includes('users.manage'));

  const teacherRole = result.payload.roles.find(role => role.systemKey === 'teacher');
  assert.ok(teacherRole);

  result = await admin.request('/api/users', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Professor Consulta',
      email: 'professor@teste.local',
      password: 'Professor1',
      roleId: teacherRole.id,
      teacherId: null
    })
  });
  assert.equal(result.response.status, 201);

  const teacher = client(app.baseUrl);
  result = await teacher.request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'professor@teste.local', password: 'Professor1' })
  });
  assert.equal(result.response.status, 200);
  teacher.applySession(result.payload);

  result = await teacher.request('/api/users');
  assert.equal(result.response.status, 403);
  assert.equal(result.payload.error.code, 'forbidden');

  result = await teacher.request('/api/bootstrap');
  assert.equal(result.response.status, 200);
  assert.deepEqual(result.payload.users, []);
  assert.deepEqual(result.payload.roles, []);

  result = await teacher.request('/api/auth/refresh', { method: 'POST' });
  assert.equal(result.response.status, 200);
  assert.ok(result.payload.accessToken);
});

test('demonstração é explícita e cenários são calculados no servidor', async t => {
  const app = await startApp();
  t.after(app.close);
  const admin = client(app.baseUrl);

  let result = await admin.request('/api/setup', {
    method: 'POST',
    body: JSON.stringify({
      organizationName: 'Escola Cenários',
      adminName: 'Admin',
      email: 'admin@cenario.local',
      password: 'Senha123'
    })
  });
  admin.applySession(result.payload);

  result = await admin.request('/api/bootstrap');
  assert.equal(result.payload.academic.rooms.length, 0);

  result = await admin.request('/api/demo/load', { method: 'POST' });
  assert.equal(result.response.status, 201);

  result = await admin.request('/api/bootstrap');
  assert.ok(result.payload.academic.rooms.length > 0);
  assert.ok(result.payload.academic.lessons.length > 0);
  assert.equal(result.payload.academic.unavailability.length, 1);

  result = await admin.request('/api/validation');
  assert.equal(result.response.status, 200);
  assert.ok(result.payload.conflicts.length >= 1);

  result = await admin.request('/api/scenarios/generate', { method: 'POST' });
  assert.equal(result.response.status, 200);
  assert.equal(result.payload.items.length, 3);
  assert.ok(result.payload.items.every(item => Array.isArray(item.changes)));
  const applicable = result.payload.items.find(item => item.conflicts.length === 0 && item.unresolved.length === 0);
  assert.ok(applicable);

  result = await admin.request('/api/scenarios/apply', {
    method: 'POST',
    body: JSON.stringify({ changes: applicable.changes })
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.payload.validation.conflicts.length, 0);

  result = await admin.request('/api/publish', { method: 'POST' });
  assert.equal(result.response.status, 200);
  assert.ok(result.payload.publishedAt);
});
