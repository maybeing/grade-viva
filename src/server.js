import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { URL, fileURLToPath } from 'node:url';
import { config } from './config.js';
import { GradeVivaDatabase } from './db.js';
import {
  normalizeEmail,
  validatePassword,
  hashPassword,
  verifyPassword,
  createAccessToken,
  verifyAccessToken,
  createRefreshToken,
  hashRefreshToken,
  parseCookies,
  refreshCookie,
  clearRefreshCookie
} from './security.js';
import { allPermissionCodes } from './permissions.js';
import { validateSchedule, generateScenarios, describeChange } from './optimizer.js';

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
});

const academicPermissions = Object.freeze({
  teachers: { view: 'records.view', manage: 'records.manage' },
  classes: { view: 'records.view', manage: 'records.manage' },
  subjects: { view: 'records.view', manage: 'records.manage' },
  rooms: { view: 'rooms.view', manage: 'rooms.manage' },
  lessons: { view: 'schedule.view', manage: 'schedule.edit' },
  unavailability: { view: 'unavailability.view', manage: 'unavailability.manage' }
});

const rateLimits = new Map();

function securityHeaders() {
  return {
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': 'no-store'
  };
}

function sendJson(response, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    ...securityHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders
  });
  response.end(body);
}

function sendError(response, status, message, code = 'request_error') {
  sendJson(response, status, { error: { code, message } });
}

async function readJson(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > config.bodyLimitBytes) {
      const error = new Error('Corpo da requisição excede o limite permitido.');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('JSON inválido.');
    error.status = 400;
    throw error;
  }
}

function matchPath(pathname, pattern) {
  const pathParts = pathname.split('/').filter(Boolean);
  const patternParts = pattern.split('/').filter(Boolean);
  if (pathParts.length !== patternParts.length) return null;
  const params = {};
  for (let index = 0; index < patternParts.length; index += 1) {
    const expected = patternParts[index];
    const actual = pathParts[index];
    if (expected.startsWith(':')) params[expected.slice(1)] = decodeURIComponent(actual);
    else if (expected !== actual) return null;
  }
  return params;
}

function text(value, max = 160) {
  const result = String(value || '').trim();
  return result.length <= max ? result : result.slice(0, max);
}

function requiredText(value, field, max = 160) {
  const result = text(value, max);
  if (!result) {
    const error = new Error(`${field} é obrigatório.`);
    error.status = 400;
    throw error;
  }
  return result;
}

function integer(value, field, min, max) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    const error = new Error(`${field} deve estar entre ${min} e ${max}.`);
    error.status = 400;
    throw error;
  }
  return parsed;
}

function boolean(value, fallback = false) {
  return typeof value === 'boolean' ? value : fallback;
}

function arrayOfStrings(value, allowed = null) {
  if (!Array.isArray(value)) return [];
  const unique = [...new Set(value.map(item => String(item)).filter(Boolean))];
  return allowed ? unique.filter(item => allowed.includes(item)) : unique;
}

function loginRateKey(request, email) {
  return `${request.socket.remoteAddress || 'unknown'}:${email}`;
}

function checkLoginRateLimit(key) {
  const now = Date.now();
  const entry = rateLimits.get(key) || { attempts: [], blockedUntil: 0 };
  entry.attempts = entry.attempts.filter(value => now - value < 10 * 60 * 1000);
  if (entry.blockedUntil > now) return Math.ceil((entry.blockedUntil - now) / 1000);
  if (entry.attempts.length >= 8) {
    entry.blockedUntil = now + 5 * 60 * 1000;
    rateLimits.set(key, entry);
    return 300;
  }
  rateLimits.set(key, entry);
  return 0;
}

function registerLoginFailure(key) {
  const entry = rateLimits.get(key) || { attempts: [], blockedUntil: 0 };
  entry.attempts.push(Date.now());
  rateLimits.set(key, entry);
}

function clearLoginFailures(key) {
  rateLimits.delete(key);
}

function authContext(request, db) {
  const authorization = request.headers.authorization || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : null;
  const payload = verifyAccessToken(token);
  if (!payload) return null;
  const user = db.getUserById(payload.sub);
  if (!user || !user.active || user.organizationId !== payload.org || user.roleId !== payload.role) return null;
  return {
    user,
    publicUser: db.publicUser(user),
    permissions: db.getPermissionsForUser(user.id)
  };
}

function requireAuth(request, response, db) {
  const context = authContext(request, db);
  if (!context) {
    sendError(response, 401, 'Sua sessão expirou ou é inválida.', 'unauthorized');
    return null;
  }
  return context;
}

function requirePermission(request, response, db, permission) {
  const context = requireAuth(request, response, db);
  if (!context) return null;
  if (!context.permissions.includes(permission)) {
    sendError(response, 403, 'Você não possui permissão para realizar esta ação.', 'forbidden');
    return null;
  }
  return context;
}

function issueSession(db, user) {
  const accessToken = createAccessToken(user);
  const refreshToken = createRefreshToken();
  const expiresAt = new Date(Date.now() + config.refreshTokenDays * 24 * 60 * 60 * 1000).toISOString();
  db.createRefreshToken(user.id, hashRefreshToken(refreshToken), expiresAt);
  return { accessToken, refreshToken };
}

function validateAcademicPayload(type, payload) {
  switch (type) {
    case 'teachers':
      return {
        name: requiredText(payload.name, 'Nome', 100),
        email: normalizeEmail(payload.email),
        subjectIds: arrayOfStrings(payload.subjectIds)
      };
    case 'classes':
      return { name: requiredText(payload.name, 'Nome', 60), size: integer(payload.size, 'Quantidade de alunos', 1, 200) };
    case 'subjects': {
      const roomTypes = ['common', 'science', 'computer', 'multimedia', 'sports'];
      const requiredRoomType = payload.requiredRoomType ? String(payload.requiredRoomType) : null;
      if (requiredRoomType && !roomTypes.includes(requiredRoomType)) throw Object.assign(new Error('Tipo de sala inválido.'), { status: 400 });
      return { name: requiredText(payload.name, 'Nome', 80), requiredRoomType };
    }
    case 'rooms':
      return {
        name: requiredText(payload.name, 'Nome', 80),
        type: ['common', 'science', 'computer', 'multimedia', 'sports'].includes(payload.type) ? payload.type : 'common',
        capacity: integer(payload.capacity, 'Capacidade', 1, 500),
        resources: arrayOfStrings(payload.resources).map(item => text(item, 60)).slice(0, 20)
      };
    case 'lessons':
      return {
        subjectId: requiredText(payload.subjectId, 'Disciplina', 80),
        classId: requiredText(payload.classId, 'Turma', 80),
        teacherId: requiredText(payload.teacherId, 'Professor', 80),
        roomId: requiredText(payload.roomId, 'Sala', 80),
        day: integer(payload.day, 'Dia', 0, 4),
        period: integer(payload.period, 'Horário', 0, 4),
        locked: boolean(payload.locked)
      };
    case 'unavailability': {
      const typeValue = ['room', 'teacher'].includes(payload.type) ? payload.type : null;
      if (!typeValue) throw Object.assign(new Error('Tipo de indisponibilidade inválido.'), { status: 400 });
      const startPeriod = integer(payload.startPeriod, 'Horário inicial', 0, 4);
      const endPeriod = integer(payload.endPeriod, 'Horário final', 0, 4);
      if (endPeriod < startPeriod) throw Object.assign(new Error('O horário final não pode ser anterior ao inicial.'), { status: 400 });
      return {
        type: typeValue,
        resourceId: requiredText(payload.resourceId, 'Recurso', 80),
        day: integer(payload.day, 'Dia', 0, 4),
        startPeriod,
        endPeriod,
        reason: requiredText(payload.reason, 'Motivo', 160),
        active: payload.active === undefined ? true : boolean(payload.active)
      };
    }
    default:
      throw Object.assign(new Error('Recurso acadêmico inválido.'), { status: 404 });
  }
}

function academicExists(db, orgId, type) {
  return db.listAcademic(orgId)[type] || [];
}

function bootstrapPayload(db, context) {
  return {
    organization: db.organization(context.user.organizationId),
    currentUser: context.publicUser,
    permissions: context.permissions,
    roles: context.permissions.includes('roles.manage') || context.permissions.includes('users.manage')
      ? db.listRoles(context.user.organizationId)
      : [],
    users: context.permissions.includes('users.manage') ? db.listUsers(context.user.organizationId) : [],
    permissionCatalog: context.permissions.includes('roles.manage') ? db.listPermissions() : [],
    academic: db.listAcademic(context.user.organizationId),
    activities: db.listAudit(context.user.organizationId, 30)
  };
}

async function handleApi(request, response, db, url) {
  const { pathname } = url;

  if (request.method === 'GET' && pathname === '/api/health') {
    sendJson(response, 200, { status: 'ok', database: 'sqlite', time: new Date().toISOString() });
    return true;
  }

  if (request.method === 'GET' && pathname === '/api/status') {
    sendJson(response, 200, { initialized: db.isInitialized() });
    return true;
  }

  if (request.method === 'POST' && pathname === '/api/setup') {
    const body = await readJson(request);
    const organizationName = requiredText(body.organizationName, 'Nome da escola', 120);
    const adminName = requiredText(body.adminName, 'Nome do administrador', 100);
    const email = normalizeEmail(body.email);
    if (!/^\S+@\S+\.\S+$/.test(email)) return sendError(response, 400, 'Informe um e-mail válido.', 'validation_error'), true;
    const passwordError = validatePassword(body.password);
    if (passwordError) return sendError(response, 400, passwordError, 'validation_error'), true;
    const password = hashPassword(body.password);
    try {
      const created = db.createOrganizationWithAdmin({
        organizationName,
        adminName,
        email,
        passwordHash: password.hash,
        passwordSalt: password.salt
      });
      const user = db.getUserById(created.userId);
      const session = issueSession(db, user);
      sendJson(response, 201, {
        accessToken: session.accessToken,
        user: db.publicUser(user),
        permissions: db.getPermissionsForUser(user.id)
      }, { 'Set-Cookie': refreshCookie(session.refreshToken) });
    } catch (error) {
      sendError(response, 409, error.message, 'already_initialized');
    }
    return true;
  }

  if (request.method === 'POST' && pathname === '/api/auth/login') {
    const body = await readJson(request);
    const email = normalizeEmail(body.email);
    const rateKey = loginRateKey(request, email);
    const retryAfter = checkLoginRateLimit(rateKey);
    if (retryAfter) {
      sendJson(response, 429, { error: { code: 'rate_limited', message: 'Muitas tentativas. Tente novamente mais tarde.' } }, { 'Retry-After': String(retryAfter) });
      return true;
    }
    const user = db.getUserByEmail(email);
    if (!user || !user.active || !verifyPassword(body.password, user.passwordSalt, user.passwordHash)) {
      registerLoginFailure(rateKey);
      sendError(response, 401, 'E-mail ou senha inválidos.', 'invalid_credentials');
      return true;
    }
    clearLoginFailures(rateKey);
    const session = issueSession(db, user);
    db.audit(user.organizationId, user.id, 'auth.login', 'user', user.id, 'Login realizado.');
    sendJson(response, 200, {
      accessToken: session.accessToken,
      user: db.publicUser(user),
      permissions: db.getPermissionsForUser(user.id)
    }, { 'Set-Cookie': refreshCookie(session.refreshToken) });
    return true;
  }

  if (request.method === 'POST' && pathname === '/api/auth/refresh') {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies.gv_refresh;
    const stored = token ? db.getActiveRefreshToken(hashRefreshToken(token)) : null;
    if (!stored) {
      sendError(response, 401, 'Refresh token inválido ou expirado.', 'invalid_refresh_token');
      return true;
    }
    db.revokeRefreshToken(hashRefreshToken(token));
    const user = db.getUserById(stored.userId);
    const session = issueSession(db, user);
    sendJson(response, 200, {
      accessToken: session.accessToken,
      user: db.publicUser(user),
      permissions: db.getPermissionsForUser(user.id)
    }, { 'Set-Cookie': refreshCookie(session.refreshToken) });
    return true;
  }

  if (request.method === 'POST' && pathname === '/api/auth/logout') {
    const cookies = parseCookies(request.headers.cookie);
    if (cookies.gv_refresh) db.revokeRefreshToken(hashRefreshToken(cookies.gv_refresh));
    sendJson(response, 200, { ok: true }, { 'Set-Cookie': clearRefreshCookie() });
    return true;
  }

  if (request.method === 'GET' && pathname === '/api/bootstrap') {
    const context = requireAuth(request, response, db);
    if (!context) return true;
    sendJson(response, 200, bootstrapPayload(db, context));
    return true;
  }

  if (request.method === 'PATCH' && pathname === '/api/onboarding') {
    const context = requireAuth(request, response, db);
    if (!context) return true;
    const body = await readJson(request);
    db.setOnboardingCompleted(context.user.id, boolean(body.completed, true));
    sendJson(response, 200, { ok: true });
    return true;
  }

  if (request.method === 'PATCH' && pathname === '/api/organization') {
    const context = requirePermission(request, response, db, 'settings.manage');
    if (!context) return true;
    const body = await readJson(request);
    const name = requiredText(body.name, 'Nome da escola', 120);
    db.updateOrganization(context.user.organizationId, name);
    db.audit(context.user.organizationId, context.user.id, 'organization.updated', 'organization', context.user.organizationId, `Nome alterado para ${name}.`);
    sendJson(response, 200, { organization: db.organization(context.user.organizationId) });
    return true;
  }

  if (request.method === 'GET' && pathname === '/api/permissions') {
    const context = requirePermission(request, response, db, 'roles.manage');
    if (!context) return true;
    sendJson(response, 200, { items: db.listPermissions() });
    return true;
  }

  if (request.method === 'GET' && pathname === '/api/roles') {
    const context = requirePermission(request, response, db, 'roles.manage');
    if (!context) return true;
    sendJson(response, 200, { items: db.listRoles(context.user.organizationId) });
    return true;
  }

  if (request.method === 'POST' && pathname === '/api/roles') {
    const context = requirePermission(request, response, db, 'roles.manage');
    if (!context) return true;
    const body = await readJson(request);
    const name = requiredText(body.name, 'Nome', 80);
    const description = text(body.description, 240);
    const permissions = arrayOfStrings(body.permissions, allPermissionCodes);
    try {
      const id = db.createRole(context.user.organizationId, { name, description, permissions });
      db.audit(context.user.organizationId, context.user.id, 'role.created', 'role', id, name);
      sendJson(response, 201, { id });
    } catch (error) {
      sendError(response, 409, 'Já existe um perfil com esse nome.', 'duplicate_role');
    }
    return true;
  }

  let params = matchPath(pathname, '/api/roles/:id');
  if (params && request.method === 'PATCH') {
    const context = requirePermission(request, response, db, 'roles.manage');
    if (!context) return true;
    const body = await readJson(request);
    const name = requiredText(body.name, 'Nome', 80);
    const description = text(body.description, 240);
    const permissions = arrayOfStrings(body.permissions, allPermissionCodes);
    try {
      const updated = db.updateRole(context.user.organizationId, params.id, { name, description, permissions });
      if (!updated) return sendError(response, 404, 'Perfil não encontrado.', 'not_found'), true;
      db.audit(context.user.organizationId, context.user.id, 'role.updated', 'role', params.id, name);
      sendJson(response, 200, { ok: true });
    } catch {
      sendError(response, 409, 'Já existe um perfil com esse nome.', 'duplicate_role');
    }
    return true;
  }
  if (params && request.method === 'DELETE') {
    const context = requirePermission(request, response, db, 'roles.manage');
    if (!context) return true;
    const result = db.deleteRole(context.user.organizationId, params.id);
    if (!result.ok) {
      const messages = { system: 'Perfis padrão não podem ser excluídos.', in_use: 'O perfil está vinculado a usuários.', missing: 'Perfil não encontrado.' };
      sendError(response, result.reason === 'missing' ? 404 : 409, messages[result.reason], result.reason);
      return true;
    }
    db.audit(context.user.organizationId, context.user.id, 'role.deleted', 'role', params.id, 'Perfil excluído.');
    sendJson(response, 200, { ok: true });
    return true;
  }

  if (request.method === 'GET' && pathname === '/api/users') {
    const context = requirePermission(request, response, db, 'users.manage');
    if (!context) return true;
    sendJson(response, 200, { items: db.listUsers(context.user.organizationId) });
    return true;
  }

  if (request.method === 'POST' && pathname === '/api/users') {
    const context = requirePermission(request, response, db, 'users.manage');
    if (!context) return true;
    const body = await readJson(request);
    const name = requiredText(body.name, 'Nome', 100);
    const email = normalizeEmail(body.email);
    if (!/^\S+@\S+\.\S+$/.test(email)) return sendError(response, 400, 'Informe um e-mail válido.', 'validation_error'), true;
    const passwordError = validatePassword(body.password);
    if (passwordError) return sendError(response, 400, passwordError, 'validation_error'), true;
    const role = db.listRoles(context.user.organizationId).find(item => item.id === body.roleId);
    if (!role) return sendError(response, 400, 'Perfil inválido.', 'validation_error'), true;
    const password = hashPassword(body.password);
    try {
      const id = db.createUser(context.user.organizationId, {
        name, email, roleId: body.roleId, teacherId: body.teacherId || null,
        passwordHash: password.hash, passwordSalt: password.salt
      });
      db.audit(context.user.organizationId, context.user.id, 'user.created', 'user', id, `${name} · ${role.name}`);
      sendJson(response, 201, { id });
    } catch {
      sendError(response, 409, 'Já existe um usuário com esse e-mail.', 'duplicate_user');
    }
    return true;
  }

  params = matchPath(pathname, '/api/users/:id');
  if (params && request.method === 'PATCH') {
    const context = requirePermission(request, response, db, 'users.manage');
    if (!context) return true;
    const body = await readJson(request);
    if (params.id === context.user.id && body.active === false) return sendError(response, 409, 'Você não pode desativar o próprio usuário.', 'self_deactivation'), true;
    const name = requiredText(body.name, 'Nome', 100);
    const email = normalizeEmail(body.email);
    const role = db.listRoles(context.user.organizationId).find(item => item.id === body.roleId);
    if (!role) return sendError(response, 400, 'Perfil inválido.', 'validation_error'), true;
    try {
      const updated = db.updateUser(context.user.organizationId, params.id, {
        name, email, roleId: body.roleId, teacherId: body.teacherId || null, active: body.active !== false
      });
      if (!updated) return sendError(response, 404, 'Usuário não encontrado.', 'not_found'), true;
      db.audit(context.user.organizationId, context.user.id, 'user.updated', 'user', params.id, `${name} · ${role.name}`);
      sendJson(response, 200, { ok: true });
    } catch {
      sendError(response, 409, 'Já existe um usuário com esse e-mail.', 'duplicate_user');
    }
    return true;
  }

  params = matchPath(pathname, '/api/users/:id/password');
  if (params && request.method === 'POST') {
    const context = requirePermission(request, response, db, 'users.manage');
    if (!context) return true;
    const body = await readJson(request);
    const passwordError = validatePassword(body.password);
    if (passwordError) return sendError(response, 400, passwordError, 'validation_error'), true;
    const password = hashPassword(body.password);
    const updated = db.resetUserPassword(context.user.organizationId, params.id, password.hash, password.salt);
    if (!updated) return sendError(response, 404, 'Usuário não encontrado.', 'not_found'), true;
    db.audit(context.user.organizationId, context.user.id, 'user.password_reset', 'user', params.id, 'Senha redefinida pelo administrador.');
    sendJson(response, 200, { ok: true });
    return true;
  }

  const academicCollection = matchPath(pathname, '/api/academic/:type');
  if (academicCollection && academicPermissions[academicCollection.type]) {
    const type = academicCollection.type;
    if (request.method === 'GET') {
      const context = requirePermission(request, response, db, academicPermissions[type].view);
      if (!context) return true;
      sendJson(response, 200, { items: academicExists(db, context.user.organizationId, type) });
      return true;
    }
    if (request.method === 'POST') {
      const context = requirePermission(request, response, db, academicPermissions[type].manage);
      if (!context) return true;
      const payload = validateAcademicPayload(type, await readJson(request));
      try {
        const id = db.createAcademicEntity(type, context.user.organizationId, payload);
        db.audit(context.user.organizationId, context.user.id, `${type}.created`, type, id, payload.name || payload.reason || 'Registro criado.');
        sendJson(response, 201, { id });
      } catch (error) {
        sendError(response, 409, 'Não foi possível criar o registro. Verifique os vínculos informados.', 'academic_create_failed');
      }
      return true;
    }
  }

  const academicItem = matchPath(pathname, '/api/academic/:type/:id');
  if (academicItem && academicPermissions[academicItem.type]) {
    const { type, id } = academicItem;
    if (request.method === 'PATCH') {
      const context = requirePermission(request, response, db, academicPermissions[type].manage);
      if (!context) return true;
      const payload = validateAcademicPayload(type, await readJson(request));
      try {
        const updated = db.updateAcademicEntity(type, context.user.organizationId, id, payload);
        if (!updated) return sendError(response, 404, 'Registro não encontrado.', 'not_found'), true;
        db.audit(context.user.organizationId, context.user.id, `${type}.updated`, type, id, payload.name || payload.reason || 'Registro atualizado.');
        sendJson(response, 200, { ok: true });
      } catch {
        sendError(response, 409, 'Não foi possível atualizar o registro. Verifique conflitos ou vínculos.', 'academic_update_failed');
      }
      return true;
    }
    if (request.method === 'DELETE') {
      const context = requirePermission(request, response, db, academicPermissions[type].manage);
      if (!context) return true;
      try {
        const deleted = db.deleteAcademicEntity(type, context.user.organizationId, id);
        if (!deleted) return sendError(response, 404, 'Registro não encontrado.', 'not_found'), true;
        db.audit(context.user.organizationId, context.user.id, `${type}.deleted`, type, id, 'Registro excluído.');
        sendJson(response, 200, { ok: true });
      } catch {
        sendError(response, 409, 'O registro possui vínculos e não pode ser excluído.', 'entity_in_use');
      }
      return true;
    }
  }

  if (request.method === 'POST' && pathname === '/api/demo/load') {
    const context = requirePermission(request, response, db, 'demo.load');
    if (!context) return true;
    try {
      db.loadDemo(context.user.organizationId);
      db.audit(context.user.organizationId, context.user.id, 'demo.loaded', 'organization', context.user.organizationId, 'Dados demonstrativos carregados por ação explícita.');
      sendJson(response, 201, { ok: true });
    } catch (error) {
      sendError(response, 409, error.message, 'demo_load_failed');
    }
    return true;
  }

  if (request.method === 'DELETE' && pathname === '/api/demo') {
    const context = requirePermission(request, response, db, 'demo.clear');
    if (!context) return true;
    db.clearAcademic(context.user.organizationId);
    db.audit(context.user.organizationId, context.user.id, 'academic.cleared', 'organization', context.user.organizationId, 'Dados acadêmicos removidos.');
    sendJson(response, 200, { ok: true });
    return true;
  }

  if (request.method === 'GET' && pathname === '/api/validation') {
    const context = requirePermission(request, response, db, 'validation.view');
    if (!context) return true;
    sendJson(response, 200, validateSchedule(db.listAcademic(context.user.organizationId)));
    return true;
  }

  if (request.method === 'POST' && pathname === '/api/scenarios/generate') {
    const context = requirePermission(request, response, db, 'scenarios.generate');
    if (!context) return true;
    const data = db.listAcademic(context.user.organizationId);
    const scenarios = generateScenarios(data).map(item => ({
      ...item,
      descriptions: item.changes.map(change => describeChange(change, data))
    }));
    db.audit(context.user.organizationId, context.user.id, 'scenarios.generated', 'schedule', null, `${scenarios.length} alternativas calculadas.`);
    sendJson(response, 200, { items: scenarios });
    return true;
  }

  if (request.method === 'POST' && pathname === '/api/scenarios/apply') {
    const context = requirePermission(request, response, db, 'scenarios.apply');
    if (!context) return true;
    const body = await readJson(request);
    if (!Array.isArray(body.changes) || body.changes.length > 100) return sendError(response, 400, 'Lista de alterações inválida.', 'validation_error'), true;
    const changes = body.changes.map(item => ({
      lessonId: requiredText(item.lessonId, 'Aula', 100),
      to: {
        day: integer(item.to?.day, 'Dia', 0, 4),
        period: integer(item.to?.period, 'Horário', 0, 4),
        roomId: requiredText(item.to?.roomId, 'Sala', 100),
        teacherId: requiredText(item.to?.teacherId, 'Professor', 100)
      }
    }));
    db.applyScenario(context.user.organizationId, changes);
    const validation = validateSchedule(db.listAcademic(context.user.organizationId));
    db.audit(context.user.organizationId, context.user.id, 'scenario.applied', 'schedule', null, `${changes.length} alterações aplicadas ao rascunho.`);
    sendJson(response, 200, { validation });
    return true;
  }

  if (request.method === 'POST' && pathname === '/api/publish') {
    const context = requirePermission(request, response, db, 'schedule.publish');
    if (!context) return true;
    const validation = validateSchedule(db.listAcademic(context.user.organizationId));
    if (!validation.valid) return sendJson(response, 409, { error: { code: 'schedule_invalid', message: 'A grade possui conflitos bloqueantes.' }, validation }), true;
    const publishedAt = db.publish(context.user.organizationId);
    db.audit(context.user.organizationId, context.user.id, 'schedule.published', 'schedule', null, `Grade publicada em ${publishedAt}.`);
    sendJson(response, 200, { publishedAt });
    return true;
  }

  if (request.method === 'GET' && pathname === '/api/export') {
    const context = requirePermission(request, response, db, 'data.export');
    if (!context) return true;
    const payload = {
      exportedAt: new Date().toISOString(),
      organization: db.organization(context.user.organizationId),
      roles: db.listRoles(context.user.organizationId),
      users: db.listUsers(context.user.organizationId),
      academic: db.listAcademic(context.user.organizationId),
      activities: db.listAudit(context.user.organizationId, 200)
    };
    const content = JSON.stringify(payload, null, 2);
    response.writeHead(200, {
      ...securityHeaders(),
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="grade-viva-export.json"',
      'Content-Length': Buffer.byteLength(content)
    });
    response.end(content);
    return true;
  }

  return false;
}

function serveStatic(response, pathname) {
  let relative = pathname === '/' ? '/index.html' : pathname;
  relative = decodeURIComponent(relative).replaceAll('\\', '/');
  const resolved = path.resolve(config.publicDir, `.${relative}`);
  if (!resolved.startsWith(config.publicDir)) {
    sendError(response, 403, 'Acesso negado.', 'forbidden');
    return;
  }
  let filePath = resolved;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) filePath = path.join(config.publicDir, 'index.html');
  const extension = path.extname(filePath).toLowerCase();
  const content = fs.readFileSync(filePath);
  response.writeHead(200, {
    ...securityHeaders(),
    'Content-Type': MIME_TYPES[extension] || 'application/octet-stream',
    'Content-Length': content.length,
    'Cache-Control': extension === '.html' ? 'no-store' : 'public, max-age=3600'
  });
  response.end(content);
}

export function createGradeVivaServer(options = {}) {
  const db = options.db || new GradeVivaDatabase(options.databasePath);
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    try {
      if (url.pathname.startsWith('/api/')) {
        const handled = await handleApi(request, response, db, url);
        if (!handled) sendError(response, 404, 'Endpoint não encontrado.', 'not_found');
      } else if (request.method === 'GET' || request.method === 'HEAD') {
        serveStatic(response, url.pathname);
      } else {
        sendError(response, 405, 'Método não permitido.', 'method_not_allowed');
      }
    } catch (error) {
      console.error(error);
      if (!response.headersSent) sendError(response, error.status || 500, error.status ? error.message : 'Erro interno do servidor.', 'internal_error');
      else response.end();
    }
  });
  server.gradeVivaDb = db;
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const server = createGradeVivaServer();
  server.listen(config.port, config.host, () => {
    console.log(`Grade Viva disponível em http://${config.host}:${config.port}`);
    console.log(`Banco de dados: ${config.databasePath}`);
    if (config.usingDevelopmentSecret) {
      console.warn('Aviso: JWT_SECRET não configurado. Uma chave de desenvolvimento foi usada. Configure-a antes de publicar.');
    }
  });
}
