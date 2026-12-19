(() => {
  'use strict';

  const USERS_KEY = 'word-cards-users-v1';
  const SESSION_KEY = 'word-cards-session-v1';
  const MIGRATION_KEY = 'word-cards-migration-v1';
  const REGISTRATION_KEY = 'word-cards-registration-v1';
  const LEGACY_KEY = 'word-cards-app-v1';
  const USER_STATE_PREFIX = 'word-cards-user-state-v1:';
  const USER_BACKUP_PREFIX = 'word-cards-user-state-backup-v1:';

  const PBKDF2_ITERATIONS = 600000;
  const PBKDF2_HASH = 'SHA-256';
  const PBKDF2_ALGO = 'PBKDF2-HMAC-SHA-256';
  const SALT_BYTES = 16;
  const KEY_LENGTH_BITS = 256;

  let appStarted = false;
  let activeUserId = null;

  function nowISO() {
    return new Date().toISOString();
  }

  function getApp() {
    return window.WordCardsApp || null;
  }

  function requireApp() {
    const app = getApp();
    if (!app) {
      const error = new Error('WordCardsApp API недоступен');
      error.code = 'app_unavailable';
      throw error;
    }
    return app;
  }

  function uid(prefix) {
    const id = (window.crypto && typeof window.crypto.randomUUID === 'function')
      ? window.crypto.randomUUID()
      : `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    return `${prefix}_${id}`;
  }

  function normalizeLogin(value) {
    return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  function displayLogin(value) {
    return String(value || '').trim().replace(/\s+/g, ' ');
  }

  function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function cloneJSON(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function storageReadRaw(key) {
    try {
      return { ok: true, value: localStorage.getItem(key) };
    } catch (error) {
      return { ok: false, code: 'read_failed', error };
    }
  }

  function storageWriteRaw(key, value) {
    try {
      localStorage.setItem(key, value);
      const back = localStorage.getItem(key);
      if (back !== value) {
        return { ok: false, code: 'verify_failed', error: new Error('Проверка записи не пройдена') };
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, code: 'write_failed', error };
    }
  }

  function storageRemove(key) {
    try {
      localStorage.removeItem(key);
      const back = localStorage.getItem(key);
      if (back !== null) {
        return { ok: false, code: 'remove_verify_failed', error: new Error('Ключ не был удалён') };
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, code: 'remove_failed', error };
    }
  }

  function readJSON(key) {
    const raw = storageReadRaw(key);
    if (!raw.ok) return raw;
    if (raw.value == null) return { ok: true, value: null, exists: false };
    try {
      return { ok: true, value: JSON.parse(raw.value), exists: true };
    } catch (error) {
      return { ok: false, code: 'json_invalid', error, exists: true };
    }
  }

  function writeJSON(key, value) {
    let raw;
    try {
      raw = JSON.stringify(value);
    } catch (error) {
      return { ok: false, code: 'json_serialize_failed', error };
    }
    return storageWriteRaw(key, raw);
  }

  function bytesToHex(bytes) {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  function hexToBytes(hex) {
    const normalized = String(hex || '').trim().toLowerCase();
    if (!normalized || normalized.length % 2 !== 0 || !/^[0-9a-f]+$/.test(normalized)) {
      throw new Error('Некорректный hex');
    }
    const bytes = new Uint8Array(normalized.length / 2);
    for (let i = 0; i < normalized.length; i += 2) {
      bytes[i / 2] = parseInt(normalized.slice(i, i + 2), 16);
    }
    return bytes;
  }

  function constantTimeEqualHex(a, b) {
    const aa = String(a || '').toLowerCase();
    const bb = String(b || '').toLowerCase();
    const max = Math.max(aa.length, bb.length);
    let diff = aa.length === bb.length ? 0 : 1;
    for (let i = 0; i < max; i += 1) {
      const ca = i < aa.length ? aa.charCodeAt(i) : 0;
      const cb = i < bb.length ? bb.charCodeAt(i) : 0;
      diff |= ca ^ cb;
    }
    return diff === 0;
  }

  function hasWebCrypto() {
    return Boolean(
      window.isSecureContext &&
      window.crypto &&
      window.crypto.subtle &&
      typeof window.crypto.subtle.importKey === 'function' &&
      typeof window.crypto.subtle.deriveBits === 'function' &&
      typeof window.crypto.getRandomValues === 'function'
    );
  }

  function ensureWebCrypto() {
    if (hasWebCrypto()) return { ok: true };
    return {
      ok: false,
      code: 'webcrypto_unavailable',
      message: 'Для входа нужен безопасный контекст: http://localhost, http://127.0.0.1 или HTTPS. Откройте приложение через локальный сервер.'
    };
  }

  async function derivePasswordHash(password, saltBytes, iterations, keyLengthBits) {
    const encoder = new TextEncoder();
    const keyMaterial = await window.crypto.subtle.importKey(
      'raw',
      encoder.encode(String(password)),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const bits = await window.crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations,
        hash: PBKDF2_HASH
      },
      keyMaterial,
      keyLengthBits
    );
    return new Uint8Array(bits);
  }

  async function createPasswordRecord(password) {
    const cryptoCheck = ensureWebCrypto();
    if (!cryptoCheck.ok) return cryptoCheck;

    const salt = new Uint8Array(SALT_BYTES);
    window.crypto.getRandomValues(salt);
    const hash = await derivePasswordHash(password, salt, PBKDF2_ITERATIONS, KEY_LENGTH_BITS);

    return {
      ok: true,
      value: {
        version: 1,
        algo: PBKDF2_ALGO,
        iterations: PBKDF2_ITERATIONS,
        salt: bytesToHex(salt),
        hash: bytesToHex(hash),
        keyLength: KEY_LENGTH_BITS
      }
    };
  }

  async function verifyPassword(password, record) {
    const cryptoCheck = ensureWebCrypto();
    if (!cryptoCheck.ok) return cryptoCheck;

    if (!isPlainObject(record) || record.algo !== PBKDF2_ALGO) {
      return { ok: false, code: 'unsupported_password_algo', message: 'Неподдерживаемый формат пароля.' };
    }

    let salt;
    try {
      salt = hexToBytes(record.salt);
    } catch (error) {
      return { ok: false, code: 'invalid_password_record', error, message: 'Повреждена запись пароля.' };
    }

    const iterations = Number(record.iterations) || PBKDF2_ITERATIONS;
    const keyLength = Number(record.keyLength) || KEY_LENGTH_BITS;
    const hash = await derivePasswordHash(password, salt, iterations, keyLength);
    const matches = constantTimeEqualHex(bytesToHex(hash), record.hash);
    return { ok: matches, code: matches ? 'ok' : 'invalid_password' };
  }

  function makeError(code, message, extra = {}) {
    return { ok: false, code, message, ...extra };
  }

  function makeOk(extra = {}) {
    return { ok: true, ...extra };
  }

  function validateRegistrationInput({ login, password, displayName }) {
    const normalizedLogin = normalizeLogin(login);
    const cleanDisplayName = String(displayName || login || '').trim().replace(/\s+/g, ' ');

    if (!normalizedLogin) {
      return makeError('login_required', 'Введите логин.');
    }
    if (normalizedLogin.length < 3) {
      return makeError('login_too_short', 'Логин должен содержать не меньше 3 символов.');
    }
    if (normalizedLogin.length > 40) {
      return makeError('login_too_long', 'Логин слишком длинный.');
    }
    if (!/^[a-z0-9._\-а-яё ]+$/i.test(displayLogin(login))) {
      return makeError('login_invalid', 'Логин содержит недопустимые символы.');
    }

    const rawPassword = String(password || '');
    if (!rawPassword) {
      return makeError('password_required', 'Введите пароль.');
    }
    if (rawPassword.length < 6) {
      return makeError('password_too_short', 'Пароль должен содержать не меньше 6 символов.');
    }
    if (rawPassword.length > 128) {
      return makeError('password_too_long', 'Пароль слишком длинный.');
    }

    return makeOk({
      value: {
        login: normalizedLogin,
        displayName: cleanDisplayName || displayLogin(login),
        password: rawPassword
      }
    });
  }
  function emptyUsersRegistry() {
    return { version: 1, users: [] };
  }

  function normalizeUsersRegistry(raw) {
    const base = isPlainObject(raw) ? raw : {};
    const users = Array.isArray(base.users) ? base.users.filter(isPlainObject) : [];
    return {
      version: 1,
      users: users.map((user) => ({
        id: String(user.id || ''),
        login: normalizeLogin(user.login),
        displayName: String(user.displayName || user.login || '').trim(),
        password: isPlainObject(user.password) ? { ...user.password } : null,
        initialSource: typeof user.initialSource === 'string' ? user.initialSource : 'empty',
        createdAt: String(user.createdAt || '')
      })).filter((user) => user.id && user.login)
    };
  }

  function loadUsersRegistry() {
    const read = readJSON(USERS_KEY);
    if (!read.ok) {
      if (read.code === 'json_invalid') {
        return makeError('users_registry_corrupt', 'Реестр пользователей повреждён.', { cause: read.error });
      }
      return makeError('users_registry_read_failed', 'Не удалось прочитать реестр пользователей.', { cause: read.error });
    }
    return makeOk({ registry: normalizeUsersRegistry(read.value || emptyUsersRegistry()) });
  }

  function saveUsersRegistry(registry) {
    const normalized = normalizeUsersRegistry(registry);
    const write = writeJSON(USERS_KEY, normalized);
    if (!write.ok) {
      return makeError('users_registry_write_failed', 'Не удалось сохранить реестр пользователей.', { cause: write.error });
    }
    const check = loadUsersRegistry();
    if (!check.ok) return check;
    return makeOk({ registry: check.registry });
  }

  function findUserByLogin(registry, login) {
    const normalized = normalizeLogin(login);
    return registry.users.find((user) => normalizeLogin(user.login) === normalized) || null;
  }

  function findUserById(registry, userId) {
    return registry.users.find((user) => user.id === userId) || null;
  }

  function getUserStateKey(userId) {
    return `${USER_STATE_PREFIX}${userId}`;
  }

  function getUserBackupKey(userId) {
    return `${USER_BACKUP_PREFIX}${userId}`;
  }

  function loadSession() {
    const read = readJSON(SESSION_KEY);
    if (!read.ok) {
      if (read.code === 'json_invalid') return makeError('session_corrupt', 'Сессия повреждена.', { cause: read.error });
      return makeError('session_read_failed', 'Не удалось прочитать сессию.', { cause: read.error });
    }
    const value = isPlainObject(read.value) ? read.value : null;
    if (!value || !value.userId) return makeOk({ session: null });
    return makeOk({ session: { userId: String(value.userId), createdAt: String(value.createdAt || '') } });
  }

  function saveSession(session) {
    const write = writeJSON(SESSION_KEY, session);
    if (!write.ok) return makeError('session_write_failed', 'Не удалось сохранить сессию.', { cause: write.error });
    const check = loadSession();
    if (!check.ok) return check;
    if (!check.session || check.session.userId !== session.userId) {
      return makeError('session_verify_failed', 'Не удалось подтвердить сохранение сессии.');
    }
    return makeOk({ session: check.session });
  }

  function clearSession() {
    const removed = storageRemove(SESSION_KEY);
    if (!removed.ok) return makeError('session_remove_failed', 'Не удалось удалить сессию.', { cause: removed.error });
    return makeOk();
  }

  function loadMigrationStatus() {
    const read = readJSON(MIGRATION_KEY);
    if (!read.ok) {
      if (read.code === 'json_invalid') return makeError('migration_corrupt', 'Статус миграции повреждён.', { cause: read.error });
      return makeError('migration_read_failed', 'Не удалось прочитать статус миграции.', { cause: read.error });
    }
    const value = isPlainObject(read.value) ? read.value : null;
    if (!value || typeof value.status !== 'string') return makeOk({ migration: null });
    return makeOk({
      migration: {
        status: value.status,
        updatedAt: String(value.updatedAt || ''),
        error: value.error ? String(value.error) : null
      }
    });
  }

  function saveMigrationStatus(status, errorMessage = null) {
    const next = {
      status,
      updatedAt: nowISO(),
      error: errorMessage ? String(errorMessage) : null
    };
    const write = writeJSON(MIGRATION_KEY, next);
    if (!write.ok) return makeError('migration_write_failed', 'Не удалось сохранить статус миграции.', { cause: write.error });
    const check = loadMigrationStatus();
    if (!check.ok) return check;
    if (!check.migration || check.migration.status !== status) {
      return makeError('migration_verify_failed', 'Не удалось подтвердить статус миграции.');
    }
    return makeOk({ migration: check.migration });
  }

  function loadRegistrationJournal() {
    const read = readJSON(REGISTRATION_KEY);
    if (!read.ok) {
      if (read.code === 'json_invalid') return makeError('registration_journal_corrupt', 'Журнал регистрации повреждён.', { cause: read.error });
      return makeError('registration_journal_read_failed', 'Не удалось прочитать журнал регистрации.', { cause: read.error });
    }
    return makeOk({ journal: isPlainObject(read.value) ? read.value : null });
  }

  function saveRegistrationJournal(journal) {
    const write = writeJSON(REGISTRATION_KEY, journal);
    if (!write.ok) return makeError('registration_journal_write_failed', 'Не удалось сохранить журнал регистрации.', { cause: write.error });
    const check = loadRegistrationJournal();
    if (!check.ok) return check;
    if (!check.journal || check.journal.attemptId !== journal.attemptId) {
      return makeError('registration_journal_verify_failed', 'Не удалось подтвердить журнал регистрации.');
    }
    return makeOk({ journal: check.journal });
  }

  function clearRegistrationJournal() {
    const removed = storageRemove(REGISTRATION_KEY);
    if (!removed.ok) return makeError('registration_journal_remove_failed', 'Не удалось удалить журнал регистрации.', { cause: removed.error });
    return makeOk();
  }
  function readLegacyRaw() {
    return storageReadRaw(LEGACY_KEY);
  }

  function detectLegacyPresence() {
    const raw = readLegacyRaw();
    if (!raw.ok) return makeError('legacy_read_failed', 'Не удалось прочитать старый ключ данных.', { cause: raw.error });
    return makeOk({ exists: raw.value != null, raw: raw.value });
  }

  function validateLegacyPayload(rawValue) {
    const app = requireApp();
    if (rawValue == null) return makeError('legacy_missing', 'Старый ключ данных не найден.');
    let parsed;
    try {
      parsed = JSON.parse(rawValue);
    } catch (error) {
      return makeError('legacy_invalid_json', 'Старый ключ данных повреждён: не удалось разобрать JSON.', { cause: error });
    }

    const source = isPlainObject(parsed) ? parsed : null;
    const payload = source && isPlainObject(source.data) ? source.data : source;
    if (!payload || !Array.isArray(payload.folders)) {
      return makeError('legacy_invalid_shape', 'Старый ключ данных повреждён: ожидается объект с полем folders.');
    }

    try {
      const normalized = app.sanitizeState(parsed);
      return makeOk({ state: normalized, rawParsed: parsed });
    } catch (error) {
      return makeError('legacy_invalid_data', 'Старый ключ данных повреждён и не может быть перенесён.', { cause: error });
    }
  }

  function ensureMigrationStatus() {
    const current = loadMigrationStatus();
    if (!current.ok) return current;
    if (current.migration) return current;

    const legacy = detectLegacyPresence();
    if (!legacy.ok) return legacy;

    const status = legacy.exists ? 'pending' : 'not_required';
    return saveMigrationStatus(status, null);
  }

  function canStartLegacyMigration() {
    const statusResult = ensureMigrationStatus();
    if (!statusResult.ok) return statusResult;
    const status = statusResult.migration.status;
    if (status === 'completed' || status === 'not_required') {
      return makeOk({ allowed: false, reason: status, migration: statusResult.migration });
    }
    if (status === 'pending' || status === 'failed') {
      const legacy = detectLegacyPresence();
      if (!legacy.ok) return legacy;
      if (!legacy.exists) {
        const saved = saveMigrationStatus('not_required', null);
        if (!saved.ok) return saved;
        return makeOk({ allowed: false, reason: 'not_required', migration: saved.migration });
      }
      const validated = validateLegacyPayload(legacy.raw);
      if (!validated.ok) {
        const saved = saveMigrationStatus('failed', validated.message);
        if (!saved.ok) return saved;
        return makeOk({ allowed: false, reason: 'legacy_invalid', migration: saved.migration, error: validated });
      }
      return makeOk({ allowed: true, reason: status, migration: statusResult.migration, legacyState: validated.state });
    }
    return makeError('migration_status_unknown', 'Неизвестный статус миграции.');
  }

  function buildInitialState(source, legacyState) {
    const app = requireApp();
    if (source === 'legacy-migration') {
      if (!legacyState) throw new Error('legacyState is required for legacy migration');
      return app.sanitizeState(legacyState);
    }
    if (source === 'demo-first-user') {
      return app.createDemoState();
    }
    if (source === 'empty') {
      return app.createEmptyState();
    }
    throw new Error(`Unknown initial source: ${source}`);
  }

  function readUserState(userId) {
    const read = readJSON(getUserStateKey(userId));
    if (!read.ok) {
      if (read.code === 'json_invalid') return makeError('user_state_corrupt', 'Персональные данные повреждены.', { cause: read.error, exists: true });
      return makeError('user_state_read_failed', 'Не удалось прочитать персональные данные.', { cause: read.error });
    }
    return makeOk({ exists: read.exists, state: read.value });
  }

  function writeUserState(userId, state, meta = {}) {
    const app = requireApp();
    let normalized;
    try {
      normalized = app.sanitizeState(state);
    } catch (error) {
      return makeError('user_state_invalid', 'Не удалось подготовить персональные данные.', { cause: error });
    }

    const payload = {
      app: 'word-cards',
      version: 1,
      ownerId: userId,
      data: normalized.data,
      ui: normalized.ui,
      updatedAt: nowISO(),
      ...meta
    };

    const write = writeJSON(getUserStateKey(userId), payload);
    if (!write.ok) return makeError('user_state_write_failed', 'Не удалось сохранить персональные данные.', { cause: write.error });

    const check = readUserState(userId);
    if (!check.ok) return check;
    if (!check.exists || !isPlainObject(check.state) || check.state.ownerId !== userId) {
      return makeError('user_state_verify_failed', 'Не удалось подтвердить сохранение персональных данных.');
    }

    // Дополнительная проверка структуры после записи.
    try {
      app.sanitizeState(check.state);
    } catch (error) {
      return makeError('user_state_verify_invalid', 'Сохранённые персональные данные повреждены.', { cause: error });
    }

    return makeOk({ state: check.state });
  }

  function userStateLooksValidForOwner(userId) {
    const app = requireApp();
    const check = readUserState(userId);
    if (!check.ok) return check;
    if (!check.exists) return makeOk({ exists: false, valid: false });
    if (!isPlainObject(check.state) || check.state.ownerId !== userId) {
      return makeError('user_state_owner_mismatch', 'Персональные данные принадлежат другому пользователю или повреждены.');
    }
    try {
      app.sanitizeState(check.state);
      return makeOk({ exists: true, valid: true, state: check.state });
    } catch (error) {
      return makeError('user_state_corrupt', 'Персональные данные повреждены.', { cause: error, exists: true });
    }
  }
  function buildUserRecord({ userId, login, displayName, passwordRecord, initialSource }) {
    return {
      id: userId,
      login: normalizeLogin(login),
      displayName: String(displayName || '').trim() || displayLogin(login),
      password: cloneJSON(passwordRecord),
      initialSource,
      createdAt: nowISO()
    };
  }

  function publicUser(user) {
    if (!user) return null;
    return {
      id: user.id,
      login: user.login,
      displayName: user.displayName,
      initialSource: user.initialSource,
      createdAt: user.createdAt
    };
  }

  async function getCurrentUser() {
    const sessionResult = loadSession();
    if (!sessionResult.ok) return sessionResult;
    if (!sessionResult.session) return makeOk({ user: null, session: null });

    const usersResult = loadUsersRegistry();
    if (!usersResult.ok) return usersResult;

    const user = findUserById(usersResult.registry, sessionResult.session.userId);
    if (!user) {
      // Сессия ссылается на несуществующего пользователя — очищаем.
      const cleared = clearSession();
      if (!cleared.ok) return cleared;
      return makeOk({ user: null, session: null, clearedInvalidSession: true });
    }

    return makeOk({ user: publicUser(user), session: sessionResult.session });
  }

  async function determineRegistrationSource() {
    const usersResult = loadUsersRegistry();
    if (!usersResult.ok) return usersResult;

    const migrationResult = ensureMigrationStatus();
    if (!migrationResult.ok) return migrationResult;

    const registry = usersResult.registry;
    const migration = migrationResult.migration;

    if (registry.users.length > 0) {
      // Для последующих пользователей миграция не запускается.
      // Если старого ключа нет и статус ещё не зафиксирован корректно, ensureMigrationStatus() уже нормализовал его.
      return makeOk({ source: 'empty', migration, isFirstUser: false, legacyState: null });
    }

    // Первый пользователь.
    if (migration.status === 'not_required') {
      return makeOk({ source: 'demo-first-user', migration, isFirstUser: true, legacyState: null });
    }

    if (migration.status === 'completed') {
      // Редкий случай: данных пользователей нет, но статус completed.
      // Не переносим повторно и не подменяем демо автоматически.
      return makeOk({ source: 'demo-first-user', migration, isFirstUser: true, legacyState: null, warning: 'migration_completed_but_no_users' });
    }

    if (migration.status === 'pending' || migration.status === 'failed') {
      const legacy = detectLegacyPresence();
      if (!legacy.ok) return legacy;
      if (!legacy.exists) {
        const saved = saveMigrationStatus('not_required', null);
        if (!saved.ok) return saved;
        return makeOk({ source: 'demo-first-user', migration: saved.migration, isFirstUser: true, legacyState: null });
      }

      const validated = validateLegacyPayload(legacy.raw);
      if (!validated.ok) {
        // Старый ключ есть, но повреждён. Миграция failed, автоматический перенос не выполняем.
        const saved = saveMigrationStatus('failed', validated.message);
        if (!saved.ok) return saved;
        return makeError(
          'legacy_invalid',
          'Старый ключ данных повреждён. Автоматический перенос невозможен. Можно создать пустую библиотеку или импортировать резервную копию позже.',
          { migration: saved.migration, canCreateEmptyExplicitly: true }
        );
      }

      // Статус pending/failed, но данные валидны — можно безопасно попытаться перенести.
      if (migration.status !== 'pending') {
        const pending = saveMigrationStatus('pending', null);
        if (!pending.ok) return pending;
        return makeOk({ source: 'legacy-migration', migration: pending.migration, isFirstUser: true, legacyState: validated.state });
      }
      return makeOk({ source: 'legacy-migration', migration, isFirstUser: true, legacyState: validated.state });
    }

    return makeError('migration_status_unknown', 'Неизвестный статус миграции.', { migration });
  }

  async function register({ login, password, displayName, explicitEmptyOnLegacyFailure = false }) {
    const cryptoCheck = ensureWebCrypto();
    if (!cryptoCheck.ok) return cryptoCheck;

    const validation = validateRegistrationInput({ login, password, displayName });
    if (!validation.ok) return validation;

    const journalResult = loadRegistrationJournal();
    if (!journalResult.ok) return journalResult;
    if (journalResult.journal) {
      return makeError(
        'registration_in_progress',
        'Есть незавершённая регистрация. Завершите её или войдите в уже созданный аккаунт.',
        { journal: { attemptId: journalResult.journal.attemptId, login: journalResult.journal.login, userId: journalResult.journal.userId } }
      );
    }

    const usersResult = loadUsersRegistry();
    if (!usersResult.ok) return usersResult;
    const existing = findUserByLogin(usersResult.registry, validation.value.login);
    if (existing) {
      return makeError('login_taken', 'Аккаунт с таким логином уже существует. Войдите.');
    }

    let sourceResult = await determineRegistrationSource();
    if (!sourceResult.ok) {
      // Разрешаем явный пустой старт только для первого пользователя при повреждённом legacy-ключе.
      if (explicitEmptyOnLegacyFailure && sourceResult.code === 'legacy_invalid') {
        const usersAfter = loadUsersRegistry();
        if (!usersAfter.ok) return usersAfter;
        if (usersAfter.registry.users.length !== 0) {
          return makeError('explicit_empty_not_allowed', 'Пустой старт вместо миграции доступен только при первой регистрации.');
        }
        sourceResult = makeOk({
          source: 'empty',
          migration: sourceResult.migration || null,
          isFirstUser: true,
          legacyState: null,
          keepMigrationFailed: true
        });
      } else {
        return sourceResult;
      }
    }

    const passwordResult = await createPasswordRecord(validation.value.password);
    if (!passwordResult.ok) return passwordResult;

    const attempt = {
      version: 1,
      attemptId: uid('reg'),
      userId: uid('usr'),
      login: displayLogin(login),
      loginNormalized: validation.value.login,
      displayName: validation.value.displayName,
      password: passwordResult.value,
      source: sourceResult.source,
      keepMigrationFailed: Boolean(sourceResult.keepMigrationFailed),
      createdAt: nowISO()
    };

    const journalWrite = saveRegistrationJournal(attempt);
    if (!journalWrite.ok) return journalWrite;

    return finalizeRegistrationAttempt(attempt, { password: validation.value.password, fromRecovery: false });
  }
  function isSafeToAdoptExistingUserState(userId, source) {
    // Персональный ключ можно использовать без перезаписи только если это валидное состояние того же userId.
    const stateCheck = userStateLooksValidForOwner(userId);
    if (!stateCheck.ok) return stateCheck;
    if (!stateCheck.exists) return makeOk({ exists: false, safe: false });
    // Состояние существует и принадлежит этому userId. Не перезаписываем.
    // Для source=legacy-migration это означает, что перенос уже мог быть выполнен частично/полностью ранее.
    return makeOk({ exists: true, safe: true, state: stateCheck.state, source });
  }

  function migrationStatusAllowsFinalize(source, migration) {
    if (source === 'legacy-migration') {
      if (!migration) return makeError('migration_missing', 'Статус миграции отсутствует.');
      if (migration.status === 'pending' || migration.status === 'failed' || migration.status === 'completed') {
        return makeOk();
      }
      return makeError('migration_status_invalid', 'Недопустимый статус миграции для завершения переноса.');
    }
    return makeOk();
  }

  async function finalizeRegistrationAttempt(attempt, options = {}) {
    const { password = null, fromRecovery = false } = options;
    const app = requireApp();

    const journalCheck = loadRegistrationJournal();
    if (!journalCheck.ok) return journalCheck;
    if (!journalCheck.journal || journalCheck.journal.attemptId !== attempt.attemptId) {
      // Возможно, уже завершено.
      const currentUser = await getCurrentUser();
      if (currentUser.ok && currentUser.user) {
        return makeOk({ recovered: true, user: currentUser.user, alreadyFinished: true });
      }
      return makeError('registration_journal_missing', 'Журнал регистрации не найден. Повторите регистрацию.');
    }

    const sessionResult = loadSession();
    if (!sessionResult.ok) return sessionResult;
    const session = sessionResult.session;
    const sessionMatchesAttempt = Boolean(session && session.userId === attempt.userId);
    const sessionBelongsToOtherUser = Boolean(session && session.userId && session.userId !== attempt.userId);

    // Чужая активная сессия: восстановление/финализация журнала запрещены полностью.
    if (sessionBelongsToOtherUser) {
      return makeError(
        'foreign_session_active',
        'В системе активна сессия другого пользователя. Выйдите из текущего аккаунта, затем завершите регистрацию или восстановление.',
        { activeUserId: session.userId, attemptUserId: attempt.userId }
      );
    }

    const usersResult = loadUsersRegistry();
    if (!usersResult.ok) return usersResult;
    const registry = usersResult.registry;
    const existingById = findUserById(registry, attempt.userId);
    const existingByLogin = findUserByLogin(registry, attempt.loginNormalized || attempt.login);

    // Если подтверждённой сессии этого пользователя нет, требуется пароль.
    if (!sessionMatchesAttempt) {
      if (password == null) {
        return makeError(
          'password_required_for_recovery',
          'Для завершения регистрации введите пароль.',
          { requiresPassword: true }
        );
      }
      const passwordCheck = await verifyPassword(password, attempt.password);
      if (!passwordCheck.ok) {
        if (passwordCheck.code === 'webcrypto_unavailable') return passwordCheck;
        return makeError('invalid_password', 'Неверный пароль.');
      }
    }

    // Повторная проверка логина перед записью реестра.
    if (existingByLogin && existingByLogin.id !== attempt.userId) {
      return makeError(
        'login_conflict',
        'Логин уже занят другим аккаунтом. Войдите в существующий аккаунт.',
        { conflictUserId: existingByLogin.id }
      );
    }

    // Шаг 2: персональное состояние.
    const existingState = isSafeToAdoptExistingUserState(attempt.userId, attempt.source);
    if (!existingState.ok) return existingState;

    if (!existingState.exists) {
      let legacyState = null;
      if (attempt.source === 'legacy-migration') {
        const legacy = detectLegacyPresence();
        if (!legacy.ok) return legacy;
        if (!legacy.exists) {
          // Старый ключ исчез после начала попытки. Нельзя угадывать.
          const failed = saveMigrationStatus('failed', 'Старый ключ данных не найден во время переноса.');
          if (!failed.ok) return failed;
          return makeError('legacy_missing_during_migration', 'Старый ключ данных не найден. Перенос не выполнен.', { migration: failed.migration });
        }
        const validated = validateLegacyPayload(legacy.raw);
        if (!validated.ok) {
          const failed = saveMigrationStatus('failed', validated.message);
          if (!failed.ok) return failed;
          return makeError('legacy_invalid', validated.message, { migration: failed.migration, cause: validated.cause });
        }
        legacyState = validated.state;
      }

      let initialState;
      try {
        initialState = buildInitialState(attempt.source, legacyState);
      } catch (error) {
        return makeError('initial_state_build_failed', 'Не удалось подготовить начальное состояние.', { cause: error });
      }

      const written = writeUserState(attempt.userId, initialState, { source: attempt.source, attemptId: attempt.attemptId });
      if (!written.ok) return written;
    } else {
      // Существующее валидное состояние того же пользователя не перезаписываем.
      // Но если это попытка legacy-migration и state уже есть, считаем, что данные уже находятся в персональном ключе.
    }

    // Шаг 4: upsert пользователя в реестр (повторная проверка логина уже сделана выше).
    let nextRegistry = normalizeUsersRegistry(registry);
    const byIdAfter = findUserById(nextRegistry, attempt.userId);
    const byLoginAfter = findUserByLogin(nextRegistry, attempt.loginNormalized || attempt.login);

    if (byLoginAfter && byLoginAfter.id !== attempt.userId) {
      return makeError('login_conflict', 'Логин уже занят другим аккаунтом. Войдите в существующий аккаунт.', { conflictUserId: byLoginAfter.id });
    }

    if (!byIdAfter) {
      nextRegistry = {
        version: 1,
        users: [
          ...nextRegistry.users,
          buildUserRecord({
            userId: attempt.userId,
            login: attempt.loginNormalized || attempt.login,
            displayName: attempt.displayName,
            passwordRecord: attempt.password,
            initialSource: attempt.source
          })
        ]
      };
      const savedRegistry = saveUsersRegistry(nextRegistry);
      if (!savedRegistry.ok) return savedRegistry;
      nextRegistry = savedRegistry.registry;
    } else {
      // Пользователь уже есть (idempotent). Ничего не меняем, но убеждаемся, что логин совпадает.
      if (normalizeLogin(byIdAfter.login) !== normalizeLogin(attempt.loginNormalized || attempt.login)) {
        return makeError('registry_conflict', 'Найден конфликт существующего аккаунта. Данные не изменены.');
      }
    }

    // Шаг 5: статус миграции.
    const migrationResult = loadMigrationStatus();
    if (!migrationResult.ok) return migrationResult;
    const migration = migrationResult.migration;

    if (attempt.source === 'legacy-migration') {
      const allowed = migrationStatusAllowsFinalize(attempt.source, migration);
      if (!allowed.ok) return allowed;
      if (!migration || migration.status !== 'completed') {
        // completed ставим только после успешной записи/проверки персонального состояния и наличия пользователя в реестре.
        const completed = saveMigrationStatus('completed', null);
        if (!completed.ok) return completed;
      }
    } else {
      // Для не-migration попыток не откатываем failed/pending/completed.
      if (!migration) {
        const legacy = detectLegacyPresence();
        if (!legacy.ok) return legacy;
        const saved = saveMigrationStatus(legacy.exists ? 'pending' : 'not_required', null);
        if (!saved.ok) return saved;
      } else if (migration.status === null || migration.status === undefined) {
        const legacy = detectLegacyPresence();
        if (!legacy.ok) return legacy;
        const saved = saveMigrationStatus(legacy.exists ? 'pending' : 'not_required', null);
        if (!saved.ok) return saved;
      } else if (attempt.keepMigrationFailed && migration.status === 'failed') {
        // Явный выбор "создать пустую библиотеку" при повреждённом legacy: оставляем failed.
      } else if (!attempt.keepMigrationFailed && migration.status !== 'failed' && migration.status !== 'completed' && migration.status !== 'pending' && migration.status !== 'not_required') {
        const legacy = detectLegacyPresence();
        if (!legacy.ok) return legacy;
        const saved = saveMigrationStatus(legacy.exists ? 'pending' : 'not_required', null);
        if (!saved.ok) return saved;
      } else if (!attempt.keepMigrationFailed && migration.status === 'pending') {
        // pending оставляем как есть (старый ключ ещё может быть перенесён будущей явной процедурой/первым пользователем по правилам продукта).
      } else if (!attempt.keepMigrationFailed && migration.status === 'not_required') {
        // ok
      } else if (!attempt.keepMigrationFailed && migration.status === 'completed') {
        // ok
      }
    }

    // Шаг 6: сессия.
    if (!sessionMatchesAttempt) {
      const sessionWrite = saveSession({ userId: attempt.userId, createdAt: nowISO() });
      if (!sessionWrite.ok) {
        // Пользователь и данные уже есть. Не удаляем их.
        return makeError(
          'session_write_failed_after_user_created',
          'Аккаунт создан, но не удалось открыть сессию. Войдите вручную.',
          { cause: sessionWrite.cause, userId: attempt.userId, recoverable: true }
        );
      }
    }

    // Шаг 8: удалить журнал последним.
    const clearedJournal = clearRegistrationJournal();
    if (!clearedJournal.ok) {
      // Не критично: при следующей загрузке проверим, что всё уже завершено.
      return makeOk({
        user: publicUser(findUserById((loadUsersRegistry().ok ? loadUsersRegistry().registry : nextRegistry), attempt.userId) || { id: attempt.userId, login: attempt.loginNormalized, displayName: attempt.displayName, initialSource: attempt.source, createdAt: attempt.createdAt }),
        recovered: fromRecovery,
        journalCleanupWarning: clearedJournal.message
      });
    }

    const finalUsers = loadUsersRegistry();
    const finalUser = finalUsers.ok ? findUserById(finalUsers.registry, attempt.userId) : null;
    return makeOk({ user: publicUser(finalUser || { id: attempt.userId, login: attempt.loginNormalized, displayName: attempt.displayName, initialSource: attempt.source, createdAt: attempt.createdAt }), recovered: fromRecovery });
  }
  async function login({ login, password }) {
    const cryptoCheck = ensureWebCrypto();
    if (!cryptoCheck.ok) return cryptoCheck;

    const normalizedLogin = normalizeLogin(login);
    const rawPassword = String(password || '');
    if (!normalizedLogin) return makeError('login_required', 'Введите логин.');
    if (!rawPassword) return makeError('password_required', 'Введите пароль.');

    const usersResult = loadUsersRegistry();
    if (!usersResult.ok) return usersResult;

    const user = findUserByLogin(usersResult.registry, normalizedLogin);
    if (!user) {
      return makeError('invalid_credentials', 'Неверный логин или пароль.');
    }

    const passwordCheck = await verifyPassword(rawPassword, user.password);
    if (!passwordCheck.ok) {
      if (passwordCheck.code === 'webcrypto_unavailable') return passwordCheck;
      return makeError('invalid_credentials', 'Неверный логин или пароль.');
    }

    const sessionWrite = saveSession({ userId: user.id, createdAt: nowISO() });
    if (!sessionWrite.ok) return sessionWrite;

    // Если есть незавершённый журнал этого же пользователя, попробуем безопасно завершить его.
    const journalResult = loadRegistrationJournal();
    if (journalResult.ok && journalResult.journal && journalResult.journal.userId === user.id) {
      const finalized = await finalizeRegistrationAttempt(journalResult.journal, { password: rawPassword, fromRecovery: true });
      if (!finalized.ok) {
        // Сессия уже создана, аккаунт существует. Возвращаем успех входа, но с предупреждением.
        return makeOk({ user: publicUser(user), warning: finalized.message, warningCode: finalized.code });
      }
    }

    return makeOk({ user: publicUser(user) });
  }

  async function logout() {
    const app = getApp();
    if (app && typeof app.flush === 'function' && appStarted) {
      const flushed = app.flush();
      if (!flushed || flushed.ok !== true || flushed.skipped === true) {
        return makeError(
          'flush_failed',
          'Не удалось сохранить данные перед выходом. Выход отменён.',
          { flush: flushed || null }
        );
      }
    }

    const cleared = clearSession();
    if (!cleared.ok) return cleared;

    // Переключение аккаунтов происходит через перезагрузку страницы.
    try {
      window.location.reload();
    } catch (error) {
      // Даже если reload не удался, сессия уже очищена.
      return makeOk({ reloaded: false });
    }
    return makeOk({ reloaded: true });
  }

  function getStorageContextForUser(user) {
    return {
      mode: 'authenticated',
      user: publicUser(user),
      storageKey: getUserStateKey(user.id),
      onMissingState() {
        // Важно: для существующего аккаунта НЕ загружаем демо.
        return {
          state: requireApp().createEmptyState(),
          notice: 'Личная библиотека не найдена. Показана пустая библиотека. Данные можно импортировать из файла.',
          persist: false
        };
      },
      onCorruptState() {
        // Повреждённое состояние не перезаписываем автоматически.
        return {
          state: requireApp().createEmptyState(),
          notice: 'Данные библиотеки повреждены. Показана пустая библиотека. Существующие данные не были перезаписаны автоматически.',
          persist: false,
          blockingError: true
        };
      },
      async logout() {
        return logout();
      },
      onReady() {
        appStarted = true;
        activeUserId = user.id;
      }
    };
  }

  async function checkExistingSession() {
    const current = await getCurrentUser();
    if (!current.ok) return current;
    return makeOk({ authenticated: Boolean(current.user), user: current.user, session: current.session });
  }

  async function getRegistrationRecoveryState() {
    const journalResult = loadRegistrationJournal();
    if (!journalResult.ok) return journalResult;
    const journal = journalResult.journal;
    if (!journal) return makeOk({ needed: false });

    const usersResult = loadUsersRegistry();
    if (!usersResult.ok) return usersResult;
    const sessionResult = loadSession();
    if (!sessionResult.ok) return sessionResult;
    const migrationResult = loadMigrationStatus();
    if (!migrationResult.ok) return migrationResult;

    const registry = usersResult.registry;
    const session = sessionResult.session;
    const migration = migrationResult.migration;
    const user = findUserById(registry, journal.userId);
    const stateCheck = userStateLooksValidForOwner(journal.userId);

    const hasState = stateCheck.ok ? Boolean(stateCheck.exists) : Boolean(stateCheck.exists);
    const hasValidState = Boolean(stateCheck.ok && stateCheck.exists && stateCheck.valid);
    const stateCorruptOrConflict = (!stateCheck.ok && Boolean(stateCheck.exists))
      || (stateCheck.ok === false && stateCheck.code === 'user_state_read_failed')
      || (!stateCheck.ok && !Object.prototype.hasOwnProperty.call(stateCheck, 'exists'));
    const sessionMatches = Boolean(session && session.userId === journal.userId);
    const sessionOther = Boolean(session && session.userId && session.userId !== journal.userId);

    let state = 'unknown';
    if (stateCorruptOrConflict) {
      state = 'state_corrupt_or_conflict';
    } else if (user && hasValidState && sessionMatches) {
      state = 'already_finished';
    } else if (user && hasValidState) {
      state = 'account_created_finalize_needed';
    } else if (!user && hasValidState) {
      state = 'state_written_registry_missing';
    } else if (!user && !hasState && stateCheck.ok) {
      state = 'draft_without_data';
    } else {
      state = 'state_corrupt_or_conflict';
    }

    return makeOk({
      needed: true,
      state,
      journal: {
        attemptId: journal.attemptId,
        userId: journal.userId,
        login: journal.login || journal.loginNormalized,
        loginNormalized: journal.loginNormalized,
        source: journal.source,
        createdAt: journal.createdAt
      },
      hasUser: Boolean(user),
      hasValidState,
      hasState,
      stateError: stateCheck.ok ? null : { code: stateCheck.code, message: stateCheck.message },
      sessionMatches,
      sessionOtherUserId: sessionOther ? session.userId : null,
      migration,
      canCancelDraft: state === 'draft_without_data'
    });
  }

  async function recoverRegistration({ password = null, cancelDraft = false } = {}) {
    const recovery = await getRegistrationRecoveryState();
    if (!recovery.ok) return recovery;
    if (!recovery.needed) return makeOk({ recovered: false, nothingToDo: true });

    const journalResult = loadRegistrationJournal();
    if (!journalResult.ok) return journalResult;
    const journal = journalResult.journal;
    if (!journal) return makeOk({ recovered: false, nothingToDo: true });

    if (cancelDraft) {
      if (recovery.state !== 'draft_without_data') {
        return makeError('cancel_not_allowed', 'Черновик регистрации нельзя отменить в этом состоянии.');
      }
      const cleared = clearRegistrationJournal();
      if (!cleared.ok) return cleared;
      return makeOk({ canceled: true });
    }

    // Чужая активная сессия: ничего не меняем и не удаляем.
    if (recovery.sessionOtherUserId) {
      return makeError(
        'foreign_session_active',
        'В системе активна сессия другого пользователя. Выйдите из текущего аккаунта, затем завершите регистрацию или восстановление.',
        { activeUserId: recovery.sessionOtherUserId, attemptUserId: journal.userId }
      );
    }

    // Повреждённое/конфликтное состояние: не удаляем и не перезаписываем автоматически.
    if (recovery.state === 'state_corrupt_or_conflict') {
      return makeError(
        'registration_state_conflict',
        'Персональные данные регистрации повреждены или конфликтуют. Автоматическое восстановление невозможно без отдельной проверки.',
        { state: recovery.state, stateError: recovery.stateError || null }
      );
    }

    // Если уже всё завершено, просто чистим журнал.
    if (recovery.state === 'already_finished') {
      const cleared = clearRegistrationJournal();
      if (!cleared.ok) return cleared;
      return makeOk({ recovered: true, alreadyFinished: true });
    }

    // Если сессия совпадает с журналом и аккаунт уже создан, можно завершить без повторного пароля.
    if (recovery.state === 'account_created_finalize_needed' && recovery.sessionMatches) {
      return finalizeRegistrationAttempt(journal, { password: null, fromRecovery: true });
    }

    // Во всех остальных случаях, где нужен доступ, требуем пароль.
    return finalizeRegistrationAttempt(journal, { password, fromRecovery: true });
  }
  async function startAuthenticatedApp(user) {
    const app = requireApp();
    if (appStarted) return makeOk({ started: true, user: publicUser(user) });
    const context = getStorageContextForUser(user);
    const result = app.start(context);
    if (!result || result.ok !== true) {
      return makeError('app_start_failed', 'Не удалось запустить приложение.', { cause: result });
    }
    appStarted = true;
    activeUserId = user.id;
    return makeOk({ started: true, user: publicUser(user) });
  }

  async function resumeSessionAndStart() {
    const recovery = await getRegistrationRecoveryState();
    if (!recovery.ok) return recovery;
    if (recovery.needed) {
      // Незавершённая регистрация требует явного действия в UI (следующий этап).
      // Не запускаем приложение автоматически.
      return makeOk({ started: false, needsRecovery: true, recovery });
    }

    const current = await getCurrentUser();
    if (!current.ok) return current;
    if (!current.user) {
      return makeOk({ started: false, authenticated: false });
    }

    const started = await startAuthenticatedApp(current.user);
    if (!started.ok) return started;
    return makeOk({ started: true, authenticated: true, user: current.user });
  }

  async function registerAndStart(input) {
    const result = await register(input);
    if (!result.ok) return result;
    const current = await getCurrentUser();
    if (!current.ok) return current;
    if (!current.user) {
      return makeError('session_missing_after_registration', 'Регистрация завершена, но сессия не найдена. Войдите вручную.');
    }
    const started = await startAuthenticatedApp(current.user);
    if (!started.ok) return started;
    return makeOk({ user: current.user, started: true });
  }

  async function loginAndStart(input) {
    const result = await login(input);
    if (!result.ok) return result;
    const current = await getCurrentUser();
    if (!current.ok) return current;
    if (!current.user) {
      return makeError('session_missing_after_login', 'Вход выполнен, но сессия не найдена.');
    }
    const started = await startAuthenticatedApp(current.user);
    if (!started.ok) return started;
    return makeOk({ user: current.user, started: true, warning: result.warning, warningCode: result.warningCode });
  }

  function getPublicState() {
    return {
      appStarted,
      activeUserId,
      hasWebCrypto: hasWebCrypto()
    };
  }

  window.WordCardsAuth = {
    version: 1,
    keys: {
      USERS_KEY,
      SESSION_KEY,
      MIGRATION_KEY,
      REGISTRATION_KEY,
      LEGACY_KEY,
      USER_STATE_PREFIX,
      USER_BACKUP_PREFIX
    },
    constants: {
      PBKDF2_ALGO,
      PBKDF2_ITERATIONS,
      PBKDF2_HASH,
      SALT_BYTES,
      KEY_LENGTH_BITS
    },
    hasWebCrypto,
    ensureWebCrypto,
    normalizeLogin,
    register,
    login,
    logout,
    getCurrentUser,
    checkExistingSession,
    getRegistrationRecoveryState,
    recoverRegistration,
    registerAndStart,
    loginAndStart,
    resumeSessionAndStart,
    startAuthenticatedApp,
    getPublicState
  };
})();
