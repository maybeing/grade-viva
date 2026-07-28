import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { permissionCatalog, defaultRoles } from './permissions.js';

function nowIso() {
  return new Date().toISOString();
}

export function newId(prefix) {
  return `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`;
}

export class GradeVivaDatabase {
  constructor(databasePath = config.databasePath) {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    this.db = new DatabaseSync(databasePath);
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    this.migrate();
  }

  migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS organizations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        dirty INTEGER NOT NULL DEFAULT 0,
        published_at TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS permissions (
        code TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        group_name TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS roles (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        system_key TEXT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        is_system INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(organization_id, name),
        FOREIGN KEY(organization_id) REFERENCES organizations(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS role_permissions (
        role_id TEXT NOT NULL,
        permission_code TEXT NOT NULL,
        PRIMARY KEY(role_id, permission_code),
        FOREIGN KEY(role_id) REFERENCES roles(id) ON DELETE CASCADE,
        FOREIGN KEY(permission_code) REFERENCES permissions(code) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        role_id TEXT NOT NULL,
        teacher_id TEXT NULL,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        onboarding_completed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(organization_id, email),
        FOREIGN KEY(organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
        FOREIGN KEY(role_id) REFERENCES roles(id)
      );

      CREATE TABLE IF NOT EXISTS refresh_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        revoked_at TEXT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS teachers (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        name TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        subject_ids TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(organization_id) REFERENCES organizations(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS classes (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        name TEXT NOT NULL,
        size INTEGER NOT NULL CHECK(size > 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(organization_id) REFERENCES organizations(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS subjects (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        name TEXT NOT NULL,
        required_room_type TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(organization_id) REFERENCES organizations(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        capacity INTEGER NOT NULL CHECK(capacity > 0),
        resources TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(organization_id) REFERENCES organizations(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS lessons (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        subject_id TEXT NOT NULL,
        class_id TEXT NOT NULL,
        teacher_id TEXT NOT NULL,
        room_id TEXT NOT NULL,
        day INTEGER NOT NULL CHECK(day BETWEEN 0 AND 4),
        period INTEGER NOT NULL CHECK(period BETWEEN 0 AND 4),
        locked INTEGER NOT NULL DEFAULT 0,
        changed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
        FOREIGN KEY(subject_id) REFERENCES subjects(id),
        FOREIGN KEY(class_id) REFERENCES classes(id),
        FOREIGN KEY(teacher_id) REFERENCES teachers(id),
        FOREIGN KEY(room_id) REFERENCES rooms(id)
      );

      CREATE TABLE IF NOT EXISTS unavailability (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('room', 'teacher')),
        resource_id TEXT NOT NULL,
        day INTEGER NOT NULL CHECK(day BETWEEN 0 AND 4),
        start_period INTEGER NOT NULL CHECK(start_period BETWEEN 0 AND 4),
        end_period INTEGER NOT NULL CHECK(end_period BETWEEN 0 AND 4),
        reason TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        FOREIGN KEY(organization_id) REFERENCES organizations(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        user_id TEXT NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NULL,
        detail TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY(organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
      CREATE INDEX IF NOT EXISTS idx_lessons_org_slot ON lessons(organization_id, day, period);
      CREATE INDEX IF NOT EXISTS idx_unavailability_org ON unavailability(organization_id, active);
      CREATE INDEX IF NOT EXISTS idx_audit_org_created ON audit_logs(organization_id, created_at DESC);
    `);

    const permissionStatement = this.db.prepare(`
      INSERT INTO permissions(code, name, description, group_name)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(code) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        group_name = excluded.group_name
    `);
    this.transaction(() => {
      for (const permission of permissionCatalog) permissionStatement.run(...permission);
    });
  }

  transaction(callback) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  isInitialized() {
    return Boolean(this.db.prepare('SELECT 1 AS value FROM organizations LIMIT 1').get());
  }

  createOrganizationWithAdmin({ organizationName, adminName, email, passwordHash, passwordSalt }) {
    return this.transaction(() => {
      if (this.isInitialized()) throw new Error('O ambiente já foi configurado.');
      const timestamp = nowIso();
      const organizationId = newId('org');
      this.db.prepare(`INSERT INTO organizations(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)`)
        .run(organizationId, organizationName, timestamp, timestamp);

      const roleInsert = this.db.prepare(`
        INSERT INTO roles(id, organization_id, system_key, name, description, is_system, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?)
      `);
      const permissionInsert = this.db.prepare(`INSERT INTO role_permissions(role_id, permission_code) VALUES (?, ?)`);
      const roleIds = {};
      for (const role of defaultRoles) {
        const roleId = newId('role');
        roleIds[role.key] = roleId;
        roleInsert.run(roleId, organizationId, role.key, role.name, role.description, timestamp, timestamp);
        for (const code of role.permissions) permissionInsert.run(roleId, code);
      }

      const userId = newId('usr');
      this.db.prepare(`
        INSERT INTO users(id, organization_id, role_id, name, email, password_hash, password_salt, active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(userId, organizationId, roleIds.admin, adminName, email, passwordHash, passwordSalt, timestamp, timestamp);
      this.audit(organizationId, userId, 'setup.completed', 'organization', organizationId, 'Escola e administrador criados.');
      return { organizationId, userId };
    });
  }

  audit(organizationId, userId, action, entityType, entityId, detail = '') {
    this.db.prepare(`
      INSERT INTO audit_logs(id, organization_id, user_id, action, entity_type, entity_id, detail, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(newId('log'), organizationId, userId || null, action, entityType, entityId || null, detail, nowIso());
  }

  getUserByEmail(email) {
    return this.mapUser(this.db.prepare(`
      SELECT u.*, r.name AS role_name
      FROM users u JOIN roles r ON r.id = u.role_id
      WHERE lower(u.email) = lower(?)
      LIMIT 1
    `).get(email));
  }

  getUserById(id) {
    return this.mapUser(this.db.prepare(`
      SELECT u.*, r.name AS role_name
      FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.id = ?
      LIMIT 1
    `).get(id));
  }

  mapUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      organizationId: row.organization_id,
      roleId: row.role_id,
      teacherId: row.teacher_id,
      name: row.name,
      email: row.email,
      passwordHash: row.password_hash,
      passwordSalt: row.password_salt,
      active: Boolean(row.active),
      onboardingCompleted: Boolean(row.onboarding_completed),
      roleName: row.role_name,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  publicUser(user) {
    if (!user) return null;
    const { passwordHash, passwordSalt, ...safe } = user;
    return safe;
  }

  getPermissionsForRole(roleId) {
    return this.db.prepare(`SELECT permission_code AS code FROM role_permissions WHERE role_id = ? ORDER BY permission_code`)
      .all(roleId).map(row => row.code);
  }

  getPermissionsForUser(userId) {
    return this.db.prepare(`
      SELECT rp.permission_code AS code
      FROM users u JOIN role_permissions rp ON rp.role_id = u.role_id
      WHERE u.id = ? AND u.active = 1
      ORDER BY rp.permission_code
    `).all(userId).map(row => row.code);
  }

  hasPermission(userId, permission) {
    return Boolean(this.db.prepare(`
      SELECT 1 AS value
      FROM users u JOIN role_permissions rp ON rp.role_id = u.role_id
      WHERE u.id = ? AND u.active = 1 AND rp.permission_code = ?
      LIMIT 1
    `).get(userId, permission));
  }

  createRefreshToken(userId, tokenHash, expiresAt) {
    const id = newId('rft');
    this.db.prepare(`
      INSERT INTO refresh_tokens(id, user_id, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, userId, tokenHash, expiresAt, nowIso());
    return id;
  }

  getActiveRefreshToken(tokenHash) {
    const row = this.db.prepare(`
      SELECT rt.*, u.active, u.organization_id, u.role_id
      FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id
      WHERE rt.token_hash = ? AND rt.revoked_at IS NULL AND rt.expires_at > ? AND u.active = 1
      LIMIT 1
    `).get(tokenHash, nowIso());
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      organizationId: row.organization_id,
      roleId: row.role_id,
      expiresAt: row.expires_at
    };
  }

  revokeRefreshToken(tokenHash) {
    this.db.prepare(`UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL`).run(nowIso(), tokenHash);
  }

  revokeAllUserTokens(userId) {
    this.db.prepare(`UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).run(nowIso(), userId);
  }

  organization(organizationId) {
    const row = this.db.prepare('SELECT * FROM organizations WHERE id = ?').get(organizationId);
    return row ? {
      id: row.id,
      name: row.name,
      dirty: Boolean(row.dirty),
      publishedAt: row.published_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    } : null;
  }

  updateOrganization(organizationId, name) {
    this.db.prepare('UPDATE organizations SET name = ?, updated_at = ? WHERE id = ?').run(name, nowIso(), organizationId);
  }

  setDirty(organizationId, dirty = true) {
    this.db.prepare('UPDATE organizations SET dirty = ?, updated_at = ? WHERE id = ?').run(dirty ? 1 : 0, nowIso(), organizationId);
  }

  publish(organizationId) {
    const timestamp = nowIso();
    this.transaction(() => {
      this.db.prepare('UPDATE lessons SET changed = 0, updated_at = ? WHERE organization_id = ?').run(timestamp, organizationId);
      this.db.prepare('UPDATE organizations SET dirty = 0, published_at = ?, updated_at = ? WHERE id = ?')
        .run(timestamp, timestamp, organizationId);
    });
    return timestamp;
  }

  listRoles(organizationId) {
    return this.db.prepare(`
      SELECT * FROM roles WHERE organization_id = ? ORDER BY is_system DESC, name
    `).all(organizationId).map(row => ({
      id: row.id,
      systemKey: row.system_key,
      name: row.name,
      description: row.description,
      isSystem: Boolean(row.is_system),
      permissions: this.getPermissionsForRole(row.id),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  }

  createRole(organizationId, { name, description, permissions }) {
    const timestamp = nowIso();
    const roleId = newId('role');
    this.transaction(() => {
      this.db.prepare(`
        INSERT INTO roles(id, organization_id, name, description, is_system, created_at, updated_at)
        VALUES (?, ?, ?, ?, 0, ?, ?)
      `).run(roleId, organizationId, name, description || '', timestamp, timestamp);
      const insert = this.db.prepare('INSERT INTO role_permissions(role_id, permission_code) VALUES (?, ?)');
      for (const code of permissions) insert.run(roleId, code);
    });
    return roleId;
  }

  updateRole(organizationId, roleId, { name, description, permissions }) {
    const role = this.db.prepare('SELECT * FROM roles WHERE id = ? AND organization_id = ?').get(roleId, organizationId);
    if (!role) return false;
    this.transaction(() => {
      this.db.prepare('UPDATE roles SET name = ?, description = ?, updated_at = ? WHERE id = ?')
        .run(name, description || '', nowIso(), roleId);
      this.db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(roleId);
      const insert = this.db.prepare('INSERT INTO role_permissions(role_id, permission_code) VALUES (?, ?)');
      for (const code of permissions) insert.run(roleId, code);
    });
    return true;
  }

  deleteRole(organizationId, roleId) {
    const role = this.db.prepare('SELECT * FROM roles WHERE id = ? AND organization_id = ?').get(roleId, organizationId);
    if (!role || role.is_system) return { ok: false, reason: role?.is_system ? 'system' : 'missing' };
    const inUse = this.db.prepare('SELECT COUNT(*) AS count FROM users WHERE role_id = ?').get(roleId).count;
    if (inUse > 0) return { ok: false, reason: 'in_use' };
    this.db.prepare('DELETE FROM roles WHERE id = ?').run(roleId);
    return { ok: true };
  }

  listUsers(organizationId) {
    return this.db.prepare(`
      SELECT u.*, r.name AS role_name, t.name AS teacher_name
      FROM users u
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN teachers t ON t.id = u.teacher_id
      WHERE u.organization_id = ?
      ORDER BY u.name
    `).all(organizationId).map(row => ({
      id: row.id,
      name: row.name,
      email: row.email,
      roleId: row.role_id,
      roleName: row.role_name,
      teacherId: row.teacher_id,
      teacherName: row.teacher_name,
      active: Boolean(row.active),
      onboardingCompleted: Boolean(row.onboarding_completed),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  }

  createUser(organizationId, { name, email, roleId, teacherId, passwordHash, passwordSalt }) {
    const timestamp = nowIso();
    const id = newId('usr');
    this.db.prepare(`
      INSERT INTO users(id, organization_id, role_id, teacher_id, name, email, password_hash, password_salt, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, organizationId, roleId, teacherId || null, name, email, passwordHash, passwordSalt, timestamp, timestamp);
    return id;
  }

  updateUser(organizationId, userId, { name, email, roleId, teacherId, active }) {
    const result = this.db.prepare(`
      UPDATE users SET name = ?, email = ?, role_id = ?, teacher_id = ?, active = ?, updated_at = ?
      WHERE id = ? AND organization_id = ?
    `).run(name, email, roleId, teacherId || null, active ? 1 : 0, nowIso(), userId, organizationId);
    if (!active) this.revokeAllUserTokens(userId);
    return result.changes > 0;
  }

  resetUserPassword(organizationId, userId, passwordHash, passwordSalt) {
    const result = this.db.prepare(`
      UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ?
      WHERE id = ? AND organization_id = ?
    `).run(passwordHash, passwordSalt, nowIso(), userId, organizationId);
    if (result.changes) this.revokeAllUserTokens(userId);
    return result.changes > 0;
  }

  setOnboardingCompleted(userId, completed) {
    this.db.prepare('UPDATE users SET onboarding_completed = ?, updated_at = ? WHERE id = ?')
      .run(completed ? 1 : 0, nowIso(), userId);
  }

  listPermissions() {
    return this.db.prepare('SELECT * FROM permissions ORDER BY group_name, name').all().map(row => ({
      code: row.code,
      name: row.name,
      description: row.description,
      group: row.group_name
    }));
  }

  listAcademic(organizationId) {
    const teachers = this.db.prepare('SELECT * FROM teachers WHERE organization_id = ? ORDER BY name').all(organizationId).map(row => ({
      id: row.id, name: row.name, email: row.email, subjectIds: JSON.parse(row.subject_ids || '[]')
    }));
    const classes = this.db.prepare('SELECT * FROM classes WHERE organization_id = ? ORDER BY name').all(organizationId).map(row => ({
      id: row.id, name: row.name, size: row.size
    }));
    const subjects = this.db.prepare('SELECT * FROM subjects WHERE organization_id = ? ORDER BY name').all(organizationId).map(row => ({
      id: row.id, name: row.name, requiredRoomType: row.required_room_type
    }));
    const rooms = this.db.prepare('SELECT * FROM rooms WHERE organization_id = ? ORDER BY name').all(organizationId).map(row => ({
      id: row.id, name: row.name, type: row.type, capacity: row.capacity, resources: JSON.parse(row.resources || '[]')
    }));
    const lessons = this.db.prepare('SELECT * FROM lessons WHERE organization_id = ? ORDER BY day, period').all(organizationId).map(row => ({
      id: row.id, subjectId: row.subject_id, classId: row.class_id, teacherId: row.teacher_id, roomId: row.room_id,
      day: row.day, period: row.period, locked: Boolean(row.locked), changed: Boolean(row.changed)
    }));
    const unavailability = this.db.prepare('SELECT * FROM unavailability WHERE organization_id = ? ORDER BY created_at DESC').all(organizationId).map(row => ({
      id: row.id, type: row.type, resourceId: row.resource_id, day: row.day, startPeriod: row.start_period,
      endPeriod: row.end_period, reason: row.reason, active: Boolean(row.active), createdAt: row.created_at
    }));
    return { teachers, classes, subjects, rooms, lessons, unavailability };
  }

  listAudit(organizationId, limit = 30) {
    return this.db.prepare(`
      SELECT a.*, u.name AS user_name
      FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.organization_id = ?
      ORDER BY a.created_at DESC LIMIT ?
    `).all(organizationId, limit).map(row => ({
      id: row.id,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      detail: row.detail,
      userName: row.user_name,
      createdAt: row.created_at
    }));
  }

  createAcademicEntity(type, organizationId, payload) {
    const timestamp = nowIso();
    const id = newId(type.slice(0, 3));
    switch (type) {
      case 'teachers':
        this.db.prepare(`INSERT INTO teachers(id, organization_id, name, email, subject_ids, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(id, organizationId, payload.name, payload.email || '', JSON.stringify(payload.subjectIds || []), timestamp, timestamp);
        break;
      case 'classes':
        this.db.prepare(`INSERT INTO classes(id, organization_id, name, size, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
          .run(id, organizationId, payload.name, payload.size, timestamp, timestamp);
        break;
      case 'subjects':
        this.db.prepare(`INSERT INTO subjects(id, organization_id, name, required_room_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
          .run(id, organizationId, payload.name, payload.requiredRoomType || null, timestamp, timestamp);
        break;
      case 'rooms':
        this.db.prepare(`INSERT INTO rooms(id, organization_id, name, type, capacity, resources, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(id, organizationId, payload.name, payload.type, payload.capacity, JSON.stringify(payload.resources || []), timestamp, timestamp);
        break;
      case 'lessons':
        this.db.prepare(`
          INSERT INTO lessons(id, organization_id, subject_id, class_id, teacher_id, room_id, day, period, locked, changed, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        `).run(id, organizationId, payload.subjectId, payload.classId, payload.teacherId, payload.roomId, payload.day, payload.period, payload.locked ? 1 : 0, timestamp, timestamp);
        break;
      case 'unavailability':
        this.db.prepare(`
          INSERT INTO unavailability(id, organization_id, type, resource_id, day, start_period, end_period, reason, active, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        `).run(id, organizationId, payload.type, payload.resourceId, payload.day, payload.startPeriod, payload.endPeriod, payload.reason, timestamp);
        break;
      default:
        throw new Error('Tipo de entidade inválido.');
    }
    this.setDirty(organizationId, true);
    return id;
  }

  updateAcademicEntity(type, organizationId, id, payload) {
    const timestamp = nowIso();
    let result;
    switch (type) {
      case 'teachers':
        result = this.db.prepare(`UPDATE teachers SET name = ?, email = ?, subject_ids = ?, updated_at = ? WHERE id = ? AND organization_id = ?`)
          .run(payload.name, payload.email || '', JSON.stringify(payload.subjectIds || []), timestamp, id, organizationId);
        break;
      case 'classes':
        result = this.db.prepare(`UPDATE classes SET name = ?, size = ?, updated_at = ? WHERE id = ? AND organization_id = ?`)
          .run(payload.name, payload.size, timestamp, id, organizationId);
        break;
      case 'subjects':
        result = this.db.prepare(`UPDATE subjects SET name = ?, required_room_type = ?, updated_at = ? WHERE id = ? AND organization_id = ?`)
          .run(payload.name, payload.requiredRoomType || null, timestamp, id, organizationId);
        break;
      case 'rooms':
        result = this.db.prepare(`UPDATE rooms SET name = ?, type = ?, capacity = ?, resources = ?, updated_at = ? WHERE id = ? AND organization_id = ?`)
          .run(payload.name, payload.type, payload.capacity, JSON.stringify(payload.resources || []), timestamp, id, organizationId);
        break;
      case 'lessons':
        result = this.db.prepare(`
          UPDATE lessons SET subject_id = ?, class_id = ?, teacher_id = ?, room_id = ?, day = ?, period = ?, locked = ?, changed = 1, updated_at = ?
          WHERE id = ? AND organization_id = ?
        `).run(payload.subjectId, payload.classId, payload.teacherId, payload.roomId, payload.day, payload.period, payload.locked ? 1 : 0, timestamp, id, organizationId);
        break;
      case 'unavailability':
        result = this.db.prepare(`
          UPDATE unavailability SET type = ?, resource_id = ?, day = ?, start_period = ?, end_period = ?, reason = ?, active = ?
          WHERE id = ? AND organization_id = ?
        `).run(payload.type, payload.resourceId, payload.day, payload.startPeriod, payload.endPeriod, payload.reason, payload.active ? 1 : 0, id, organizationId);
        break;
      default:
        throw new Error('Tipo de entidade inválido.');
    }
    if (result.changes) this.setDirty(organizationId, true);
    return result.changes > 0;
  }

  deleteAcademicEntity(type, organizationId, id) {
    const table = {
      teachers: 'teachers', classes: 'classes', subjects: 'subjects', rooms: 'rooms', lessons: 'lessons', unavailability: 'unavailability'
    }[type];
    if (!table) throw new Error('Tipo de entidade inválido.');
    const result = this.db.prepare(`DELETE FROM ${table} WHERE id = ? AND organization_id = ?`).run(id, organizationId);
    if (result.changes) this.setDirty(organizationId, true);
    return result.changes > 0;
  }

  clearAcademic(organizationId) {
    this.transaction(() => {
      this.db.prepare('UPDATE users SET teacher_id = NULL WHERE organization_id = ?').run(organizationId);
      for (const table of ['lessons', 'unavailability', 'teachers', 'classes', 'subjects', 'rooms']) {
        this.db.prepare(`DELETE FROM ${table} WHERE organization_id = ?`).run(organizationId);
      }
      this.db.prepare('UPDATE organizations SET dirty = 0, published_at = NULL, updated_at = ? WHERE id = ?').run(nowIso(), organizationId);
    });
  }

  loadDemo(organizationId) {
    const counts = this.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM teachers WHERE organization_id = ?) +
        (SELECT COUNT(*) FROM classes WHERE organization_id = ?) +
        (SELECT COUNT(*) FROM subjects WHERE organization_id = ?) +
        (SELECT COUNT(*) FROM rooms WHERE organization_id = ?) +
        (SELECT COUNT(*) FROM lessons WHERE organization_id = ?) AS count
    `).get(organizationId, organizationId, organizationId, organizationId, organizationId).count;
    if (counts > 0) throw new Error('O ambiente já possui dados acadêmicos. Limpe-o antes de carregar a demonstração.');

    const demo = demoAcademicData();
    this.transaction(() => {
      const timestamp = nowIso();
      for (const item of demo.subjects) this.db.prepare(`INSERT INTO subjects(id, organization_id, name, required_room_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(item.id, organizationId, item.name, item.requiredRoomType, timestamp, timestamp);
      for (const item of demo.teachers) this.db.prepare(`INSERT INTO teachers(id, organization_id, name, email, subject_ids, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(item.id, organizationId, item.name, item.email, JSON.stringify(item.subjectIds), timestamp, timestamp);
      for (const item of demo.classes) this.db.prepare(`INSERT INTO classes(id, organization_id, name, size, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(item.id, organizationId, item.name, item.size, timestamp, timestamp);
      for (const item of demo.rooms) this.db.prepare(`INSERT INTO rooms(id, organization_id, name, type, capacity, resources, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(item.id, organizationId, item.name, item.type, item.capacity, JSON.stringify(item.resources), timestamp, timestamp);
      for (const item of demo.lessons) this.db.prepare(`
        INSERT INTO lessons(id, organization_id, subject_id, class_id, teacher_id, room_id, day, period, locked, changed, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `).run(item.id, organizationId, item.subjectId, item.classId, item.teacherId, item.roomId, item.day, item.period, item.locked ? 1 : 0, timestamp, timestamp);
      for (const item of demo.unavailability) this.db.prepare(`
        INSERT INTO unavailability(id, organization_id, type, resource_id, day, start_period, end_period, reason, active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(item.id, organizationId, item.type, item.resourceId, item.day, item.startPeriod, item.endPeriod, item.reason, timestamp);
      this.db.prepare('UPDATE organizations SET dirty = 1, updated_at = ? WHERE id = ?').run(timestamp, organizationId);
    });
  }

  applyScenario(organizationId, changes) {
    this.transaction(() => {
      const update = this.db.prepare(`
        UPDATE lessons SET day = ?, period = ?, room_id = ?, teacher_id = ?, changed = 1, updated_at = ?
        WHERE id = ? AND organization_id = ? AND locked = 0
      `);
      for (const change of changes) {
        update.run(change.to.day, change.to.period, change.to.roomId, change.to.teacherId, nowIso(), change.lessonId, organizationId);
      }
      this.setDirty(organizationId, true);
    });
  }

  close() {
    this.db.close();
  }
}

function demoAcademicData() {
  const subjects = [
    { id: 'demo_subject_math', name: 'Matemática', requiredRoomType: null },
    { id: 'demo_subject_history', name: 'História', requiredRoomType: null },
    { id: 'demo_subject_science', name: 'Ciências', requiredRoomType: 'science' },
    { id: 'demo_subject_portuguese', name: 'Português', requiredRoomType: null },
    { id: 'demo_subject_robotics', name: 'Robótica', requiredRoomType: 'multimedia' },
    { id: 'demo_subject_geography', name: 'Geografia', requiredRoomType: null },
    { id: 'demo_subject_sports', name: 'Educação Física', requiredRoomType: 'sports' },
    { id: 'demo_subject_art', name: 'Artes', requiredRoomType: null }
  ];
  const teachers = [
    { id: 'demo_teacher_ana', name: 'Ana Souza', email: 'ana@escola.demo', subjectIds: ['demo_subject_math'] },
    { id: 'demo_teacher_bruno', name: 'Bruno Lima', email: 'bruno@escola.demo', subjectIds: ['demo_subject_history'] },
    { id: 'demo_teacher_carlos', name: 'Carlos Mendes', email: 'carlos@escola.demo', subjectIds: ['demo_subject_science'] },
    { id: 'demo_teacher_marina', name: 'Marina Costa', email: 'marina@escola.demo', subjectIds: ['demo_subject_portuguese'] },
    { id: 'demo_teacher_daniel', name: 'Daniel Rocha', email: 'daniel@escola.demo', subjectIds: ['demo_subject_robotics'] },
    { id: 'demo_teacher_paula', name: 'Paula Nunes', email: 'paula@escola.demo', subjectIds: ['demo_subject_geography'] },
    { id: 'demo_teacher_joao', name: 'João Alves', email: 'joao@escola.demo', subjectIds: ['demo_subject_sports'] },
    { id: 'demo_teacher_lia', name: 'Lia Martins', email: 'lia@escola.demo', subjectIds: ['demo_subject_art'] }
  ];
  const classes = [
    { id: 'demo_class_6a', name: '6º A', size: 28 },
    { id: 'demo_class_6c', name: '6º C', size: 30 },
    { id: 'demo_class_7a', name: '7º A', size: 31 },
    { id: 'demo_class_7b', name: '7º B', size: 29 },
    { id: 'demo_class_8a', name: '8º A', size: 32 },
    { id: 'demo_class_8b', name: '8º B', size: 30 },
    { id: 'demo_class_8c', name: '8º C', size: 27 },
    { id: 'demo_class_9a', name: '9º A', size: 26 },
    { id: 'demo_class_9b', name: '9º B', size: 29 }
  ];
  const rooms = [
    { id: 'demo_room_1', name: 'Sala 01', type: 'common', capacity: 32, resources: ['Projetor'] },
    { id: 'demo_room_2', name: 'Sala 02', type: 'common', capacity: 30, resources: ['TV'] },
    { id: 'demo_room_3', name: 'Sala 03', type: 'common', capacity: 35, resources: ['Projetor', 'Acessibilidade'] },
    { id: 'demo_room_4', name: 'Sala 04', type: 'common', capacity: 32, resources: ['Projetor'] },
    { id: 'demo_room_5', name: 'Sala 05', type: 'common', capacity: 30, resources: [] },
    { id: 'demo_room_6', name: 'Sala 06', type: 'common', capacity: 30, resources: ['TV'] },
    { id: 'demo_room_7', name: 'Sala 07', type: 'common', capacity: 32, resources: ['Projetor'] },
    { id: 'demo_room_8', name: 'Sala 08', type: 'common', capacity: 35, resources: ['Acessibilidade'] },
    { id: 'demo_room_science_1', name: 'Lab. Ciências 01', type: 'science', capacity: 34, resources: ['Bancadas', 'Projetor'] },
    { id: 'demo_room_science_2', name: 'Lab. Ciências 02', type: 'science', capacity: 34, resources: ['Bancadas', 'TV'] },
    { id: 'demo_room_media', name: 'Sala Multimídia', type: 'multimedia', capacity: 32, resources: ['Computadores', 'Projetor'] },
    { id: 'demo_room_sports', name: 'Quadra', type: 'sports', capacity: 80, resources: ['Materiais esportivos'] }
  ];
  const lesson = (id, subjectId, classId, teacherId, roomId, day, period, locked = false) => ({
    id, subjectId, classId, teacherId, roomId, day, period, locked
  });
  const lessons = [
    lesson('demo_l1','demo_subject_math','demo_class_7a','demo_teacher_ana','demo_room_3',0,0,true),
    lesson('demo_l2','demo_subject_portuguese','demo_class_7a','demo_teacher_marina','demo_room_3',0,1),
    lesson('demo_l3','demo_subject_sports','demo_class_6c','demo_teacher_joao','demo_room_sports',0,2),
    lesson('demo_l4','demo_subject_history','demo_class_8b','demo_teacher_bruno','demo_room_4',1,0),
    lesson('demo_l5','demo_subject_geography','demo_class_9b','demo_teacher_paula','demo_room_5',1,1),
    lesson('demo_l6','demo_subject_math','demo_class_8c','demo_teacher_ana','demo_room_6',1,2),
    lesson('demo_l7','demo_subject_science','demo_class_8a','demo_teacher_carlos','demo_room_science_1',2,0),
    lesson('demo_l8','demo_subject_science','demo_class_8a','demo_teacher_carlos','demo_room_science_1',2,1),
    lesson('demo_l9','demo_subject_robotics','demo_class_9a','demo_teacher_daniel','demo_room_science_1',2,2),
    lesson('demo_l10','demo_subject_portuguese','demo_class_9a','demo_teacher_marina','demo_room_8',3,0),
    lesson('demo_l11','demo_subject_art','demo_class_6a','demo_teacher_lia','demo_room_2',3,1),
    lesson('demo_l12','demo_subject_science','demo_class_7b','demo_teacher_carlos','demo_room_science_2',3,2),
    lesson('demo_l13','demo_subject_math','demo_class_7a','demo_teacher_ana','demo_room_3',4,0),
    lesson('demo_l14','demo_subject_history','demo_class_8b','demo_teacher_bruno','demo_room_4',4,1),
    lesson('demo_l15','demo_subject_geography','demo_class_8a','demo_teacher_paula','demo_room_4',4,2)
  ];
  return {
    subjects, teachers, classes, rooms, lessons,
    unavailability: [{
      id: 'demo_unavailability_1', type: 'room', resourceId: 'demo_room_science_1', day: 2,
      startPeriod: 0, endPeriod: 2, reason: 'Manutenção elétrica programada'
    }]
  };
}
