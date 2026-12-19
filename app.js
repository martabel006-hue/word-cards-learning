(() => {
  'use strict';

  const LEGACY_STORAGE_KEY = 'word-cards-app-v1';
  const $ = (selector) => document.querySelector(selector);

  let storageContext = null;
  let state = null;
  let started = false;
  let pendingNotice = null;

  function getStorageKey() {
    return (storageContext && storageContext.storageKey) || LEGACY_STORAGE_KEY;
  }

  function isAuthenticatedMode() {
    return Boolean(storageContext && storageContext.mode === 'authenticated');
  }

  function uid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function nowISO() {
    return new Date().toISOString();
  }

  function asString(value) {
    return String(value ?? '');
  }

  function esc(value) {
    return asString(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function display(value) {
    const text = asString(value).trim();
    return text ? esc(text) : '<span class="muted">—</span>';
  }

  function plural(count, forms) {
    const mod10 = count % 10;
    const mod100 = count % 100;
    if (mod10 === 1 && mod100 !== 11) return forms[0];
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
    return forms[2];
  }

  function normalizeData(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.folders)) {
      throw new Error('Ожидается объект с полем folders');
    }

    const usedIds = new Set();
    const uniqueId = (value) => {
      let id = asString(value).trim() || uid();
      while (usedIds.has(id)) id = uid();
      usedIds.add(id);
      return id;
    };

    return {
      version: 1,
      folders: raw.folders.map((folder) => ({
        id: uniqueId(folder && folder.id),
        name: asString(folder && folder.name).trim() || 'Папка без названия',
        description: asString(folder && folder.description).trim(),
        subgroups: (Array.isArray(folder && folder.subgroups) ? folder.subgroups : []).map((subgroup) => ({
          id: uniqueId(subgroup && subgroup.id),
          name: asString(subgroup && subgroup.name).trim() || 'Подгруппа без названия',
          cards: (Array.isArray(subgroup && subgroup.cards) ? subgroup.cards : []).map((card) => ({
            id: uniqueId(card && card.id),
            front: asString(card && card.front).trim(),
            back: asString(card && card.back).trim(),
            note: asString(card && card.note).trim(),
            createdAt: asString(card && card.createdAt) || nowISO()
          }))
        }))
      }))
    };
  }

  function createDemoData() {
    return normalizeData({
      folders: [
        {
          name: 'Английский',
          description: 'Путешествия и повседневные фразы',
          subgroups: [
            {
              name: 'Аэропорт',
              cards: [
                { front: 'boarding pass', back: 'посадочный талон', note: 'piece of paper before the flight' },
                { front: 'luggage', back: 'багаж' },
                { front: 'delayed flight', back: 'рейс задержан' },
                { front: 'gate', back: 'выход на посадку' }
              ]
            },
            {
              name: 'В кафе',
              cards: [
                { front: 'to order', back: 'заказать' },
                { front: 'the bill, please', back: 'счёт, пожалуйста' },
                { front: 'still or sparkling?', back: 'обычная или газированная?' }
              ]
            }
          ]
        },
        {
          name: 'Испанский',
          description: 'Базовые слова и приветствия',
          subgroups: [
            {
              name: 'Приветствия',
              cards: [
                { front: 'hola', back: 'привет' },
                { front: 'buenos días', back: 'доброе утро' },
                { front: '¿Cómo estás?', back: 'Как дела?' }
              ]
            }
          ]
        }
      ]
    });
  }

  function defaultUi() {
    return {
      mode: 'library',
      folderId: null,
      subgroupId: null,
      expandedFolders: [],
      study: null
    };
  }

  function createDefaultUi() {
    return defaultUi();
  }

  function createEmptyData() {
    return { version: 1, folders: [] };
  }

  function createEmptyState() {
    return {
      data: normalizeData(createEmptyData()),
      ui: createDefaultUi()
    };
  }

  function createDemoState() {
    const data = createDemoData();
    const ui = createDefaultUi();
    ui.folderId = data.folders[0]?.id || null;
    ui.expandedFolders = ui.folderId ? [ui.folderId] : [];
    return { data, ui };
  }

  function getFolderFrom(data, id) {
    return data.folders.find((folder) => folder.id === id) || null;
  }

  function getSubgroupFrom(folder, id) {
    if (!folder || !id) return null;
    return folder.subgroups.find((subgroup) => subgroup.id === id) || null;
  }

  function getScopedSubgroupsFrom(data, folderId, subgroupId) {
    const folder = getFolderFrom(data, folderId);
    if (!folder) return [];
    if (subgroupId) {
      const subgroup = getSubgroupFrom(folder, subgroupId);
      return subgroup ? [subgroup] : [];
    }
    return folder.subgroups;
  }

  function getScopedCardsFrom(data, folderId, subgroupId) {
    return getScopedSubgroupsFrom(data, folderId, subgroupId).flatMap((subgroup) =>
      subgroup.cards.map((card) => ({
        ...card,
        subgroupId: subgroup.id,
        subgroupName: subgroup.name
      }))
    );
  }

  function uniqueValidIds(list, valid) {
    const seen = new Set();
    return (Array.isArray(list) ? list : []).filter((id) => {
      if (!valid.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }

  function sanitizeStudy(study, data) {
    if (!study || typeof study !== 'object' || !study.scope) return null;

    const folder = getFolderFrom(data, study.scope.folderId);
    if (!folder) return null;

    const subgroupId = getSubgroupFrom(folder, study.scope.subgroupId) ? study.scope.subgroupId : null;
    const cards = getScopedCardsFrom(data, folder.id, subgroupId);
    const valid = new Set(cards.map((card) => card.id));
    if (!valid.size) return null;

    const currentId = valid.has(study.currentId) ? study.currentId : null;
    const queue = uniqueValidIds(study.queue, valid).filter((id) => id !== currentId);
    const deferred = uniqueValidIds(study.deferred, valid).filter((id) => id !== currentId);
    const remaining = queue.length + deferred.length + (currentId ? 1 : 0);
    const learned = Math.max(0, Number(study.learned) || 0);
    if (!remaining && study.status !== 'finished' && !learned) return null;

    return {
      scope: { folderId: folder.id, subgroupId },
      queue,
      deferred,
      currentId,
      round: Math.max(1, Number(study.round) || 1),
      learned,
      deferredTotal: Math.max(0, Number(study.deferredTotal) || 0),
      total: Math.max(remaining, Number(study.total) || 0),
      status: study.status === 'finished' || !remaining ? 'finished' : 'active',
      flipped: Boolean(study.flipped) && Boolean(currentId),
      notice: asString(study.notice),
      startedAt: asString(study.startedAt) || nowISO(),
      finishedAt: asString(study.finishedAt) || (study.status === 'finished' || !remaining ? nowISO() : null)
    };
  }

  function sanitizeState(rawState) {
    const source = rawState && typeof rawState === 'object' ? rawState : {};
    const data = normalizeData(source.data || source);
    const savedUi = source.ui && typeof source.ui === 'object' ? source.ui : {};
    const ui = defaultUi();

    const folderExists = getFolderFrom(data, savedUi.folderId);
    ui.folderId = folderExists ? folderExists.id : (data.folders[0]?.id || null);
    const folder = getFolderFrom(data, ui.folderId);
    ui.subgroupId = getSubgroupFrom(folder, savedUi.subgroupId) ? savedUi.subgroupId : null;

    const savedExpanded = Array.isArray(savedUi.expandedFolders)
      ? savedUi.expandedFolders.filter((id) => getFolderFrom(data, id))
      : [];
    ui.expandedFolders = savedExpanded;
    if (ui.folderId && !ui.expandedFolders.includes(ui.folderId)) {
      ui.expandedFolders.push(ui.folderId);
    }

    ui.study = sanitizeStudy(savedUi.study, data);
    ui.mode = savedUi.mode === 'study' && ui.study ? 'study' : 'library';
    return { data, ui };
  }

  function storageReadResult(key) {
    try {
      return { ok: true, value: localStorage.getItem(key) };
    } catch (error) {
      return { ok: false, error, code: 'read_failed' };
    }
  }

  function storageWriteResult(key, value) {
    try {
      localStorage.setItem(key, value);
      return { ok: true };
    } catch (error) {
      return { ok: false, error, code: 'write_failed' };
    }
  }

  function handleMissingState() {
    if (isAuthenticatedMode()) {
      if (storageContext && typeof storageContext.onMissingState === 'function') {
        const result = storageContext.onMissingState() || {};
        const nextState = result.state ? sanitizeState(result.state) : createEmptyState();
        pendingNotice = result.notice || null;
        return { state: nextState, persist: Boolean(result.persist) };
      }
      pendingNotice = 'Личная библиотека не найдена. Показана пустая библиотека.';
      return { state: createEmptyState(), persist: false };
    }

    const demo = createDemoState();
    return { state: demo, persist: false };
  }

  function handleCorruptState(error) {
    console.warn('Не удалось загрузить сохранённое состояние:', error);
    if (storageContext && typeof storageContext.onCorruptState === 'function') {
      const result = storageContext.onCorruptState(error) || {};
      const nextState = result.state ? sanitizeState(result.state) : (isAuthenticatedMode() ? createEmptyState() : createDemoState());
      pendingNotice = result.notice || 'Данные библиотеки повреждены.';
      return { state: nextState, persist: Boolean(result.persist) };
    }

    if (isAuthenticatedMode()) {
      pendingNotice = 'Данные библиотеки повреждены. Показана пустая библиотека. Импортируйте резервную копию.';
      return { state: createEmptyState(), persist: false };
    }

    return { state: createDemoState(), persist: false };
  }

  function loadState() {
    const key = getStorageKey();
    const read = storageReadResult(key);
    if (!read.ok) {
      return handleCorruptState(read.error);
    }

    if (!read.value) {
      return handleMissingState();
    }

    try {
      const parsed = JSON.parse(read.value);
      return { state: sanitizeState(parsed), persist: false };
    } catch (error) {
      return handleCorruptState(error);
    }
  }

  function saveState() {
    if (!state) return { ok: false, error: new Error('State is not initialized'), code: 'no_state' };
    const result = storageWriteResult(getStorageKey(), JSON.stringify(state));
    if (!result.ok) {
      console.warn('Не удалось сохранить состояние:', result.error);
      toast('Не удалось сохранить данные в браузере');
    }
    return result;
  }

  function commit() {
    sanitizeCurrentSession();
    saveState();
    render();
  }

  function flush() {
    if (!state) return { ok: true, skipped: true };
    sanitizeCurrentSession();
    return saveState();
  }

  function getFolder(id) {
    return getFolderFrom(state.data, id || state.ui.folderId);
  }

  function getSubgroup(folder, id) {
    return getSubgroupFrom(folder, id);
  }

  function getScopedCards(folderId, subgroupId) {
    return getScopedCardsFrom(state.data, folderId, subgroupId);
  }

  function findCard(cardId) {
    for (const folder of state.data.folders) {
      for (const subgroup of folder.subgroups) {
        const card = subgroup.cards.find((item) => item.id === cardId);
        if (card) return { card, folder, subgroup };
      }
    }
    return null;
  }

  function sanitizeCurrentSession() {
    if (!state.ui.study) return;
    state.ui.study = sanitizeStudy(state.ui.study, state.data);
    if (state.ui.mode === 'study' && !state.ui.study) {
      state.ui.mode = 'library';
    }
  }

  function toast(message) {
    const el = $('#toast');
    el.querySelector('.toast-body').textContent = message;
    bootstrap.Toast.getOrCreateInstance(el, { delay: 2600, autohide: true }).show();
  }

  function openModal({ title, description = '', fields = [], submitText = 'Сохранить', danger = false, onSubmit, onClose }) {
    const root = $('#modalRoot');
    root.innerHTML = `
      <div class="modal fade" id="appModal" tabindex="-1" aria-labelledby="appModalTitle" aria-modal="true" aria-hidden="true" ${description ? 'aria-describedby="appModalDescription"' : ''}>
        <div class="modal-dialog modal-dialog-centered">
          <form class="modal-content" novalidate>
            <div class="modal-header">
              <div class="modal-heading">
                <h3 class="modal-title" id="appModalTitle">${esc(title)}</h3>
                ${description ? `<p class="modal-description" id="appModalDescription">${esc(description)}</p>` : ''}
              </div>
              <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Закрыть"></button>
            </div>
            <div class="modal-body"></div>
            <div class="modal-footer">
              <button type="button" class="btn btn-outline-secondary ghost" data-bs-dismiss="modal">Отмена</button>
              <button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}">${esc(submitText)}</button>
            </div>
          </form>
        </div>
      </div>`;

    const body = root.querySelector('.modal-body');
    fields.forEach((field) => {
      const wrap = document.createElement('div');
      wrap.className = 'field';

      const label = document.createElement('label');
      label.className = 'form-label';
      label.textContent = field.label;
      if (field.required) label.textContent += ' *';

      let control;
      if (field.type === 'textarea') {
        control = document.createElement('textarea');
        control.rows = field.rows || 3;
        control.value = asString(field.value);
      } else if (field.type === 'select') {
        control = document.createElement('select');
        (field.options || []).forEach((option) => {
          const node = document.createElement('option');
          node.value = option.value;
          node.textContent = option.label;
          control.appendChild(node);
        });
        control.value = asString(field.value || (field.options && field.options[0]?.value));
      } else {
        control = document.createElement('input');
        control.type = field.type || 'text';
        control.value = asString(field.value);
      }

      control.className = field.type === 'select' ? 'form-select' : 'form-control';
      control.name = field.name;
      if (field.placeholder) control.placeholder = field.placeholder;
      if (field.required) control.required = true;

      wrap.append(label, control);

      if (field.required) {
        const feedback = document.createElement('div');
        feedback.className = 'invalid-feedback';
        feedback.id = `${field.name}-feedback`;
        feedback.textContent = `Заполните поле «${field.label}»`;
        control.setAttribute('aria-describedby', feedback.id);
        wrap.appendChild(feedback);
      }

      body.appendChild(wrap);
    });

    const form = root.querySelector('form');
    const modalEl = root.querySelector('#appModal');
    const modal = new bootstrap.Modal(modalEl, { backdrop: true, keyboard: true, focus: true });
    let closed = false;
    let submitted = false;
    let ready = false;

    function close() {
      modal.hide();
    }

    function finish() {
      if (closed) return;
      closed = true;
      root.innerHTML = '';
      if (typeof onClose === 'function') onClose();
    }

    modalEl.addEventListener('hidden.bs.modal', finish, { once: true });
    modalEl.addEventListener('shown.bs.modal', () => {
      ready = true;
      if (closed) return;
      body.querySelector('input, textarea, select')?.focus();
    }, { once: true });

    function clearInvalid(control) {
      control?.classList.remove('is-invalid');
      control?.removeAttribute('aria-invalid');
    }

    form.addEventListener('input', (event) => clearInvalid(event.target));
    form.addEventListener('change', (event) => clearInvalid(event.target));

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (submitted) return;
      const values = {};
      fields.forEach((field) => {
        const control = form.elements[field.name];
        const value = control ? control.value : '';
        values[field.name] = typeof value === 'string' ? value.trim() : value;
      });

      fields.forEach((field) => clearInvalid(form.elements[field.name]));
      const invalid = fields.find((field) => field.required && !values[field.name]);
      if (invalid) {
        const control = form.elements[invalid.name];
        if (control) {
          control.classList.add('is-invalid');
          control.setAttribute('aria-invalid', 'true');
        }
        toast(`Заполните поле «${invalid.label}»`);
        control?.focus();
        return;
      }

      const result = onSubmit(values);
      if (result !== false) {
        submitted = true;
        if (ready) {
          modal.hide();
        } else {
          // Если форму отправили во время анимации открытия, Bootstrap игнорирует hide().
          modalEl.addEventListener('shown.bs.modal', () => modal.hide(), { once: true });
        }
      }
    });

    modal.show();
    return close;
  }

  function confirmAction(title, message, confirmText = 'Удалить') {
    return new Promise((resolve) => {
      let settled = false;
      openModal({
        title,
        description: message,
        submitText: confirmText,
        danger: true,
        onSubmit: () => {
          settled = true;
          resolve(true);
        },
        onClose: () => {
          if (!settled) resolve(false);
        }
      });
    });
  }

  function render() {
    renderSidebar();
    renderStats();

    const studying = state.ui.mode === 'study' && Boolean(state.ui.study);
    $('#libraryView').hidden = studying;
    $('#studyView').hidden = !studying;

    if (studying) renderStudy();
    else renderLibrary();
  }

  function renderSidebar() {
    const tree = $('#tree');
    if (!state.data.folders.length) {
      tree.innerHTML = '<div class="tree-empty">Папок пока нет. Нажмите «+», чтобы создать первую.</div>';
      return;
    }

    tree.innerHTML = state.data.folders.map((folder) => {
      const expanded = state.ui.expandedFolders.includes(folder.id);
      const folderActive = state.ui.folderId === folder.id && !state.ui.subgroupId;
      const cardCount = folder.subgroups.reduce((sum, subgroup) => sum + subgroup.cards.length, 0);

      const subgroupRows = folder.subgroups.map((subgroup) => {
        const active = state.ui.folderId === folder.id && state.ui.subgroupId === subgroup.id;
        return `
          <div class="subtree-row">
            <button class="tree-main ${active ? 'active' : ''}" data-action="select-subgroup" data-id="${esc(subgroup.id)}" data-folder-id="${esc(folder.id)}">
              <span class="tree-icon">▸</span>
              <span class="tree-label">${esc(subgroup.name)}</span>
              <span class="tree-count badge rounded-pill">${subgroup.cards.length}</span>
            </button>
          </div>`;
      }).join('');

      return `
        <div class="tree-item">
          <div class="tree-row">
            <button class="chevron ${expanded ? '' : 'collapsed'}" data-action="toggle-folder" data-id="${esc(folder.id)}" aria-label="Свернуть или развернуть папку">▾</button>
            <button class="tree-main ${folderActive ? 'active' : ''}" data-action="select-folder" data-id="${esc(folder.id)}">
              <span class="tree-icon">📁</span>
              <span class="tree-label">${esc(folder.name)}</span>
              <span class="tree-count badge rounded-pill">${cardCount}</span>
            </button>
          </div>
          <div class="tree-children ${expanded ? '' : 'collapsed'}">
            <div class="subtree-row">
              <button class="tree-main ${folderActive ? 'active' : ''}" data-action="select-folder" data-id="${esc(folder.id)}">
                <span class="tree-icon">≡</span>
                <span class="tree-label">Все карточки</span>
                <span class="tree-count badge rounded-pill">${cardCount}</span>
              </button>
            </div>
            ${subgroupRows}
            <button class="tree-add" data-action="add-subgroup" data-id="${esc(folder.id)}">+ подгруппа</button>
          </div>
        </div>`;
    }).join('');
  }

  function renderStats() {
    const folders = state.data.folders.length;
    const subgroups = state.data.folders.reduce((sum, folder) => sum + folder.subgroups.length, 0);
    const cards = state.data.folders.reduce(
      (sum, folder) => sum + folder.subgroups.reduce((inner, subgroup) => inner + subgroup.cards.length, 0),
      0
    );

    $('#libraryStats').innerHTML = `
      <span><strong>${folders}</strong> ${plural(folders, ['папка', 'папки', 'папок'])}</span>
      <span><strong>${subgroups}</strong> ${plural(subgroups, ['подгруппа', 'подгруппы', 'подгрупп'])}</span>
      <span><strong>${cards}</strong> ${plural(cards, ['карточка', 'карточки', 'карточек'])}</span>`;
  }

  function renderLibrary() {
    const view = $('#libraryView');
    const folder = getFolder(state.ui.folderId);

    if (!folder) {
      view.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📁</div>
          <h3>Начните с первой папки</h3>
          <p>Создайте папку для языка или темы, затем добавьте подгруппы и карточки.</p>
          <button class="btn btn-primary" data-action="add-folder">Создать папку</button>
        </div>`;
      return;
    }

    const subgroup = getSubgroup(folder, state.ui.subgroupId);
    const cards = getScopedCards(folder.id, subgroup ? subgroup.id : null);
    const session = state.ui.study;
    const matchingSession = session && session.scope.folderId === folder.id && session.scope.subgroupId === (subgroup ? subgroup.id : null);
    const resumeLabel = session?.status === 'finished' ? 'Продолжить цикл' : 'Вернуться к циклу';

    const chips = `
      <button class="btn btn-outline-secondary btn-sm chip ${subgroup ? '' : 'active'}" data-action="select-subgroup" data-id="">
        Все карточки <span class="chip-count">${folder.subgroups.reduce((sum, item) => sum + item.cards.length, 0)}</span>
      </button>
      ${folder.subgroups.map((item) => `
        <button class="btn btn-outline-secondary btn-sm chip ${subgroup && subgroup.id === item.id ? 'active' : ''}" data-action="select-subgroup" data-id="${esc(item.id)}">
          ${esc(item.name)} <span class="chip-count">${item.cards.length}</span>
        </button>`).join('')}`;

    const cardItems = cards.length
      ? cards.map((card) => `
          <article class="word-card">
            <div class="card-top">
              <span class="badge text-bg-light rounded-pill">${esc(card.subgroupName)}</span>
              <div class="card-actions">
                <button class="btn btn-outline-secondary icon-btn" data-action="edit-card" data-id="${esc(card.id)}" title="Редактировать карточку">✎</button>
                <button class="btn btn-danger icon-btn danger-icon" data-action="delete-card" data-id="${esc(card.id)}" title="Удалить карточку">⌫</button>
              </div>
            </div>
            <div class="side">
              <strong>${display(card.front)}</strong>
            </div>
            <div class="side back">
              <strong>${display(card.back)}</strong>
            </div>
            ${card.note ? `<p class="card-note">${esc(card.note)}</p>` : ''}
          </article>`).join('')
      : `
        <div class="empty-state">
          <div class="empty-icon">🗂️</div>
          <h3>Карточек пока нет</h3>
          <p>Добавьте первую карточку с лицевой и обратной стороной.</p>
          <button class="btn btn-primary" data-action="add-card">Добавить карточку</button>
        </div>`;

    view.innerHTML = `
      <div class="view-head">
        <div>
          <span class="eyebrow">${esc(folder.name)}</span>
          <h2>${subgroup ? esc(subgroup.name) : 'Все карточки'}</h2>
          <p>${subgroup ? `Подгруппа в папке «${esc(folder.name)}»` : esc(folder.description || 'Карточки из всех подгрупп')}</p>
        </div>
        <div class="head-actions">
          <button class="btn btn-outline-secondary icon-btn" data-action="edit-folder" title="Редактировать папку">✎</button>
          <button class="btn btn-danger icon-btn danger-icon" data-action="delete-folder" title="Удалить папку">⌫</button>
        </div>
      </div>

      <div class="toolbar">
        <button class="btn btn-outline-secondary" data-action="add-subgroup">+ Подгруппа</button>
        <button class="btn btn-outline-secondary" data-action="add-card">+ Карточка</button>
        <span class="vr"></span>
        ${matchingSession ? `<button class="btn btn-secondary" data-action="resume-study">${resumeLabel}</button>` : ''}
        <button class="btn btn-primary" data-action="start-study">Начать повторение</button>
        ${subgroup ? `
          <button class="btn btn-outline-secondary ghost" data-action="edit-subgroup">Переименовать</button>
          <button class="btn btn-outline-secondary ghost" data-action="delete-subgroup">Удалить подгруппу</button>` : ''}
      </div>

      <div class="chips">${chips}</div>
      <div class="scope-note">
        <span>📚</span>
        <span>${cards.length} ${plural(cards, ['карточка', 'карточки', 'карточек'])} · ${folder.subgroups.length} ${plural(folder.subgroups.length, ['подгруппа', 'подгруппы', 'подгрупп'])} в папке</span>
      </div>

      <div class="card-grid">${cardItems}</div>`;
  }

  function ensureCurrentCard() {
    const session = state.ui.study;
    if (!session || session.status !== 'active' || session.currentId) return;

    if (!session.queue.length && session.deferred.length) {
      session.queue = session.deferred.slice();
      session.deferred = [];
      session.round += 1;
      session.notice = `Круг ${session.round}: отложенные карточки вернулись в цикл`;
    }

    if (!session.queue.length) {
      session.status = 'finished';
      session.finishedAt = nowISO();
      session.notice = '';
      return;
    }

    session.currentId = session.queue.shift();
    session.flipped = false;
  }

  function renderStudy() {
    const session = state.ui.study;
    if (session.status === 'active' && !session.currentId) {
      ensureCurrentCard();
      saveState();
    }

    const folder = getFolder(session.scope.folderId);
    const subgroup = getSubgroup(folder, session.scope.subgroupId);
    const cards = getScopedCards(folder.id, subgroup ? subgroup.id : null);
    const current = cards.find((card) => card.id === session.currentId) || null;
    const learned = Math.min(session.learned, session.total);
    const percent = session.total ? Math.round((learned / session.total) * 100) : 0;
    const remaining = session.queue.length + session.deferred.length + (session.currentId ? 1 : 0);

    const top = `
      <div class="study-top">
        <button class="btn btn-outline-secondary btn-sm ghost" data-action="library-from-study">← Библиотека</button>
        <div class="study-scope">
          <span>Повторение</span>
          <strong>${esc(folder.name)} / ${subgroup ? esc(subgroup.name) : 'Все карточки'}</strong>
        </div>
        <button class="btn btn-outline-secondary btn-sm ghost" data-action="end-cycle">Завершить цикл</button>
      </div>`;

    const progress = `
      <div class="progress-wrap">
        <div class="progress-meta">
          <span>Круг <strong>${session.round}</strong> · выучено <strong>${learned}</strong> из ${session.total}</span>
          <span>В очереди <strong>${session.queue.length}</strong> · отложено <strong>${session.deferred.length}</strong></span>
        </div>
        <div class="progress progress-track" role="progressbar" aria-label="Прогресс тренировки" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100">
          <div class="progress-bar progress-fill" style="width: ${percent}%"></div>
        </div>
      </div>`;

    if (session.status === 'finished' || !current) {
      $('#studyView').innerHTML = `
        ${top}
        ${progress}
        <div class="summary">
          <div class="summary-icon">✓</div>
          <h2>Цикл завершён</h2>
          <p>${remaining ? 'Не все карточки выучены — можно продолжить цикл.' : 'Все карточки в этой области выучены.'}</p>
          <div class="summary-stats">
            <div class="summary-stat">Выучено<strong>${learned}</strong></div>
            <div class="summary-stat">Отложено раз<strong>${session.deferredTotal}</strong></div>
            <div class="summary-stat">Кругов<strong>${session.round}</strong></div>
          </div>
          ${remaining ? `<p class="alert alert-warning summary-warning">Осталось карточек: ${remaining}. Они сохранились для продолжения.</p>` : ''}
          <div class="summary-actions">
            ${remaining ? '<button class="btn btn-primary" data-action="resume-study">Продолжить цикл</button>' : ''}
            <button class="btn btn-secondary" data-action="restart-study">Начать заново</button>
            <button class="btn btn-outline-secondary ghost" data-action="library-from-study">В библиотеку</button>
          </div>
        </div>`;
      return;
    }

    $('#studyView').innerHTML = `
      ${top}
      ${progress}
      ${session.notice ? `<div class="alert alert-warning notice">${esc(session.notice)}</div>` : ''}
      <div class="study-card ${session.flipped ? 'is-flipped' : ''}">
        <div class="study-card-inner">
          <div class="study-face front">
            <span class="study-subgroup badge rounded-pill">${esc(current.subgroupName)}</span>
            <strong>${display(current.front)}</strong>
          </div>
          <div class="study-face back">
            <span class="study-subgroup badge rounded-pill">${esc(current.subgroupName)}</span>
            <strong>${display(current.back)}</strong>
            ${current.note ? `<p class="study-note">${esc(current.note)}</p>` : ''}
          </div>
        </div>
      </div>
      <div class="study-actions">
        ${session.flipped
          ? '<button class="btn btn-success" data-action="mark-learned">Выучил</button>'
          : '<button class="btn btn-primary" data-action="flip">Показать ответ</button>'}
        <button class="btn btn-secondary" data-action="defer">Отложить</button>
      </div>
      <p class="study-hint">Пробел — показать ответ · Enter — выучил · D — отложить</p>`;
  }

  function startStudy() {
    if (!state.ui.folderId) {
      toast('Сначала выберите папку');
      return;
    }

    const cards = getScopedCards(state.ui.folderId, state.ui.subgroupId);
    if (!cards.length) {
      toast('В этой области нет карточек');
      return;
    }

    state.ui.study = {
      scope: { folderId: state.ui.folderId, subgroupId: state.ui.subgroupId },
      queue: cards.map((card) => card.id),
      deferred: [],
      currentId: null,
      round: 1,
      learned: 0,
      deferredTotal: 0,
      total: cards.length,
      status: 'active',
      flipped: false,
      notice: '',
      startedAt: nowISO(),
      finishedAt: null
    };
    state.ui.mode = 'study';
    ensureCurrentCard();
    commit();
  }

  function markCard(learned) {
    const session = state.ui.study;
    if (!session || session.status !== 'active' || !session.currentId) return;

    const id = session.currentId;
    session.currentId = null;
    session.flipped = false;
    session.notice = '';

    if (learned) {
      session.learned += 1;
    } else {
      session.deferred.push(id);
      session.deferredTotal += 1;
    }

    ensureCurrentCard();
    commit();
  }

  function flipCard() {
    const session = state.ui.study;
    if (!session || session.status !== 'active' || !session.currentId) return;
    session.flipped = !session.flipped;
    commit();
  }

  function endCycle() {
    const session = state.ui.study;
    if (!session || session.status !== 'active') return;
    if (session.currentId) {
      session.queue.unshift(session.currentId);
      session.currentId = null;
    }
    session.flipped = false;
    session.notice = '';
    session.status = 'finished';
    session.finishedAt = nowISO();
    commit();
  }

  function resumeStudy() {
    const session = state.ui.study;
    if (!session) return;
    session.status = 'active';
    session.finishedAt = null;
    session.notice = '';
    state.ui.mode = 'study';
    ensureCurrentCard();
    commit();
  }

  function restartStudy() {
    const scope = state.ui.study?.scope;
    if (scope) {
      state.ui.folderId = scope.folderId;
      state.ui.subgroupId = scope.subgroupId;
    }
    startStudy();
  }

  function goToLibrary() {
    state.ui.mode = 'library';
    commit();
  }

  function openFolderForm(folder) {
    openModal({
      title: folder ? 'Редактировать папку' : 'Новая папка',
      description: folder ? 'Измените название или описание папки.' : 'Например: английский, испанский или «Путешествия».',
      fields: [
        { name: 'name', label: 'Название папки', value: folder?.name || '', placeholder: 'Английский', required: true },
        { name: 'description', label: 'Описание', type: 'textarea', rows: 2, value: folder?.description || '', placeholder: 'Коротко о содержимом папки' }
      ],
      onSubmit(values) {
        if (folder) {
          folder.name = values.name;
          folder.description = values.description;
          toast('Папка обновлена');
        } else {
          const created = {
            id: uid(),
            name: values.name,
            description: values.description,
            subgroups: []
          };
          state.data.folders.push(created);
          state.ui.folderId = created.id;
          state.ui.subgroupId = null;
          if (!state.ui.expandedFolders.includes(created.id)) state.ui.expandedFolders.push(created.id);
          toast('Папка добавлена');
        }
        commit();
      }
    });
  }

  function openSubgroupForm(folder, subgroup) {
    if (!folder) return;
    openModal({
      title: subgroup ? 'Переименовать подгруппу' : 'Новая подгруппа',
      description: `Папка: ${folder.name}`,
      fields: [
        { name: 'name', label: 'Название подгруппы', value: subgroup?.name || '', placeholder: 'Аэропорт', required: true }
      ],
      onSubmit(values) {
        if (subgroup) {
          subgroup.name = values.name;
          toast('Подгруппа обновлена');
        } else {
          const created = { id: uid(), name: values.name, cards: [] };
          folder.subgroups.push(created);
          state.ui.folderId = folder.id;
          state.ui.subgroupId = created.id;
          if (!state.ui.expandedFolders.includes(folder.id)) state.ui.expandedFolders.push(folder.id);
          toast('Подгруппа добавлена');
        }
        commit();
      }
    });
  }

  function preferredSubgroupId(folder) {
    if (state.ui.subgroupId && getSubgroup(folder, state.ui.subgroupId)) return state.ui.subgroupId;
    return folder.subgroups[0]?.id || '__new__';
  }

  function openCardForm(cardId) {
    const folder = getFolder(state.ui.folderId);
    if (!folder) {
      toast('Сначала выберите папку');
      return;
    }

    const found = cardId ? findCard(cardId) : null;
    if (cardId && !found) return;

    const selectedSubgroupId = preferredSubgroupId(folder);
    const subgroupOptions = folder.subgroups.length
      ? folder.subgroups.map((subgroup) => ({ value: subgroup.id, label: subgroup.name }))
      : [{ value: '__new__', label: 'Основное (создастся автоматически)' }];

    const fields = [
      { name: 'front', label: 'Лицевая сторона', value: found?.card.front || '', placeholder: 'Слово или фраза', required: true },
      { name: 'back', label: 'Обратная сторона', value: found?.card.back || '', placeholder: 'Перевод или значение', required: true },
      { name: 'note', label: 'Примечание', type: 'textarea', rows: 2, value: found?.card.note || '', placeholder: 'Пример, контекст, подсказка' },
      {
        name: 'subgroupId',
        label: 'Подгруппа',
        type: 'select',
        value: found ? found.subgroup.id : selectedSubgroupId,
        options: subgroupOptions,
        required: true
      }
    ];

    openModal({
      title: found ? 'Редактировать карточку' : 'Новая карточка',
      description: `Папка: ${folder.name}`,
      fields,
      onSubmit(values) {
        let target = getSubgroup(folder, values.subgroupId);
        if (!target && values.subgroupId === '__new__') {
          target = { id: uid(), name: 'Основное', cards: [] };
          folder.subgroups.push(target);
          state.ui.subgroupId = target.id;
          if (!state.ui.expandedFolders.includes(folder.id)) state.ui.expandedFolders.push(folder.id);
          toast('Создана подгруппа «Основное»');
        }
        if (!target) {
          toast('Выберите подгруппу');
          return false;
        }

        if (found) {
          found.card.front = values.front;
          found.card.back = values.back;
          found.card.note = values.note;
          if (found.subgroup.id !== target.id) {
            found.subgroup.cards = found.subgroup.cards.filter((card) => card.id !== found.card.id);
            target.cards.push(found.card);
          }
          toast('Карточка обновлена');
        } else {
          target.cards.push({
            id: uid(),
            front: values.front,
            back: values.back,
            note: values.note,
            createdAt: nowISO()
          });
          toast('Карточка добавлена');
        }
        commit();
      }
    });
  }

  async function deleteFolder() {
    const folder = getFolder(state.ui.folderId);
    if (!folder) return;

    const ok = await confirmAction('Удалить папку?', `Папка «${folder.name}» и все её подгруппы и карточки будут удалены.`);
    if (!ok) return;

    state.data.folders = state.data.folders.filter((item) => item.id !== folder.id);
    state.ui.expandedFolders = state.ui.expandedFolders.filter((id) => id !== folder.id);
    if (state.ui.folderId === folder.id) {
      state.ui.folderId = state.data.folders[0]?.id || null;
      state.ui.subgroupId = null;
    }
    commit();
    toast('Папка удалена');
  }

  async function deleteSubgroup() {
    const folder = getFolder(state.ui.folderId);
    const subgroup = getSubgroup(folder, state.ui.subgroupId);
    if (!folder || !subgroup) return;

    const ok = await confirmAction('Удалить подгруппу?', `Подгруппа «${subgroup.name}» и ${subgroup.cards.length} ${plural(subgroup.cards.length, ['карточка', 'карточки', 'карточек'])} будут удалены.`);
    if (!ok) return;

    folder.subgroups = folder.subgroups.filter((item) => item.id !== subgroup.id);
    if (state.ui.subgroupId === subgroup.id) state.ui.subgroupId = null;
    commit();
    toast('Подгруппа удалена');
  }

  async function deleteCard(cardId) {
    const found = findCard(cardId);
    if (!found) return;

    const ok = await confirmAction('Удалить карточку?', `Карточка «${found.card.front || 'без лицевой стороны'}» будет удалена.`);
    if (!ok) return;

    found.subgroup.cards = found.subgroup.cards.filter((card) => card.id !== cardId);
    commit();
    toast('Карточка удалена');
  }

  function exportData() {
    const payload = JSON.stringify({
      app: 'word-cards',
      version: 1,
      exportedAt: nowISO(),
      data: state.data
    }, null, 2);

    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `word-cards-${nowISO().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast('Библиотека экспортирована');
  }

  async function importFile(file) {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const nextData = normalizeData(parsed.data || parsed);
      const ok = await confirmAction('Заменить библиотеку?', 'Текущие папки и карточки будут заменены данными из файла.', 'Заменить');
      if (!ok) return;

      state.data = nextData;
      state.ui = defaultUi();
      state.ui.folderId = state.data.folders[0]?.id || null;
      state.ui.expandedFolders = state.ui.folderId ? [state.ui.folderId] : [];
      commit();
      toast('Библиотека импортирована');
    } catch (error) {
      console.error(error);
      toast('Не удалось прочитать файл');
    }
  }

  async function loadDemo() {
    const ok = await confirmAction('Загрузить пример?', 'Текущая библиотека будет заменена демонстрационной.', 'Загрузить');
    if (!ok) return;

    state.data = createDemoData();
    state.ui = defaultUi();
    state.ui.folderId = state.data.folders[0].id;
    state.ui.expandedFolders = [state.ui.folderId];
    commit();
    toast('Пример загружен');
  }

  function attachEvents() {
    if (attachEvents.done) return;
    attachEvents.done = true;

    $('#addFolderBtn').addEventListener('click', () => openFolderForm());
    $('#exportBtn').addEventListener('click', exportData);
    $('#resetDemoBtn').addEventListener('click', loadDemo);
    $('#importInput').addEventListener('change', (event) => {
      importFile(event.target.files?.[0]);
      event.target.value = '';
    });

    $('#tree').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      const action = button.dataset.action;
      const id = button.dataset.id;

      if (action === 'toggle-folder') {
        state.ui.expandedFolders = state.ui.expandedFolders.includes(id)
          ? state.ui.expandedFolders.filter((item) => item !== id)
          : [...state.ui.expandedFolders, id];
        commit();
      } else if (action === 'select-folder') {
        state.ui.folderId = id;
        state.ui.subgroupId = null;
        if (!state.ui.expandedFolders.includes(id)) state.ui.expandedFolders.push(id);
        commit();
      } else if (action === 'select-subgroup') {
        state.ui.folderId = button.dataset.folderId || state.ui.folderId;
        state.ui.subgroupId = id || null;
        if (!state.ui.expandedFolders.includes(state.ui.folderId)) state.ui.expandedFolders.push(state.ui.folderId);
        commit();
      } else if (action === 'add-subgroup') {
        openSubgroupForm(getFolder(id));
      }
    });

    $('#libraryView').addEventListener('click', async (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      const action = button.dataset.action;

      switch (action) {
        case 'add-folder': openFolderForm(); break;
        case 'edit-folder': openFolderForm(getFolder(state.ui.folderId)); break;
        case 'delete-folder': await deleteFolder(); break;
        case 'add-subgroup': openSubgroupForm(getFolder(button.dataset.id || state.ui.folderId)); break;
        case 'edit-subgroup': openSubgroupForm(getFolder(state.ui.folderId), getSubgroup(getFolder(state.ui.folderId), state.ui.subgroupId)); break;
        case 'delete-subgroup': await deleteSubgroup(); break;
        case 'add-card': openCardForm(); break;
        case 'edit-card': openCardForm(button.dataset.id); break;
        case 'delete-card': await deleteCard(button.dataset.id); break;
        case 'select-subgroup':
          state.ui.subgroupId = button.dataset.id || null;
          commit();
          break;
        case 'start-study': startStudy(); break;
        case 'resume-study': resumeStudy(); break;
        default: break;
      }
    });

    $('#studyView').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;

      switch (button.dataset.action) {
        case 'library-from-study': goToLibrary(); break;
        case 'end-cycle': endCycle(); break;
        case 'flip': flipCard(); break;
        case 'mark-learned': markCard(true); break;
        case 'defer': markCard(false); break;
        case 'resume-study': resumeStudy(); break;
        case 'restart-study': restartStudy(); break;
        default: break;
      }
    });

    document.addEventListener('keydown', (event) => {
      if (state.ui.mode !== 'study' || !state.ui.study || state.ui.study.status !== 'active') return;
      if ($('#modalRoot').firstElementChild) return;

      const tag = event.target && event.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (event.code === 'Space') {
        event.preventDefault();
        flipCard();
      } else if (event.key === 'Enter') {
        if (state.ui.study.flipped) {
          event.preventDefault();
          markCard(true);
        }
      } else if (event.key && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        markCard(false);
      }
    });
  }

  function init() {
    attachEvents();
    ensureCurrentCard();
    render();
    if (pendingNotice) {
      toast(pendingNotice);
      pendingNotice = null;
    }
  }

  function start(context = {}) {
    if (started) {
      return { ok: false, error: new Error('Already started'), code: 'already_started' };
    }
    started = true;
    storageContext = context && typeof context === 'object' ? context : {};
    const loaded = loadState();
    state = loaded.state;
    if (loaded.persist) {
      const saved = saveState();
      if (!saved.ok && isAuthenticatedMode()) {
        // не блокируем показ, но сообщаем об ошибке сохранения
        pendingNotice = pendingNotice || 'Не удалось сохранить данные в браузере';
      }
    }
    init();
    if (storageContext && typeof storageContext.onReady === 'function') {
      try { storageContext.onReady({ user: storageContext.user || null }); } catch (error) { console.warn(error); }
    }
    return { ok: true };
  }

  window.WordCardsApp = {
    version: 1,
    createDefaultUi,
    createEmptyData,
    createDemoData,
    createEmptyState,
    createDemoState,
    normalizeData,
    sanitizeState,
    start,
    flush
  };

  // Автозапуск для текущего режима без auth.js (обратная совместимость).
  // Когда auth.js будет внедрён, он должен вызвать start() сам и выставить window.__WORD_CARDS_MANUAL_START__ = true до загрузки app.js.
  if (!window.__WORD_CARDS_MANUAL_START__) {
    start({ mode: 'legacy', storageKey: LEGACY_STORAGE_KEY });
  }
})();
