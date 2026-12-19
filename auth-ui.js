(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const authView = $('authView');
  const appShell = $('appShell');
  const loginForm = $('loginForm');
  const registerForm = $('registerForm');
  const recoveryForm = $('recoveryForm');
  const authMessage = $('authMessage');
  const authTitle = $('authTitle');
  const authSubtitle = $('authSubtitle');
  const tabs = $('authTabs');
  const userBadge = $('userBadge');
  const currentUserName = $('currentUserName');
  const logoutBtn = $('logoutBtn');
  const exportBtn = $('exportBtn');
  const importLabel = $('importLabel');

  const state = {
    mode: 'login',
    busy: false,
    recovery: null
  };

  function showAuth() {
    authView.hidden = false;
    appShell.hidden = true;
    logoutBtn.hidden = true;
    userBadge.hidden = true;
    exportBtn.hidden = true;
    importLabel.hidden = true;
  }

  function showApp(user) {
    authView.hidden = true;
    appShell.hidden = false;
    logoutBtn.hidden = false;
    userBadge.hidden = false;
    exportBtn.hidden = false;
    importLabel.hidden = false;
    currentUserName.textContent = (user && (user.displayName || user.login)) || '';
  }

  function setBusy(busy) {
    state.busy = Boolean(busy);
    const controls = document.querySelectorAll('#authView input, #authView button');
    controls.forEach((el) => { el.disabled = state.busy; });
    logoutBtn.disabled = state.busy;
  }

  function clearMessage() {
    authMessage.hidden = true;
    authMessage.textContent = '';
    authMessage.className = 'alert alert-warning auth-message';
  }

  function showMessage(text, kind = 'warning') {
    authMessage.hidden = !text;
    authMessage.textContent = text || '';
    authMessage.className = `alert ${kind === 'danger' ? 'alert-danger' : kind === 'success' ? 'alert-success' : 'alert-warning'} auth-message`;
  }

  function setMode(mode) {
    state.mode = mode;
    clearMessage();
    loginForm.hidden = mode !== 'login';
    registerForm.hidden = mode !== 'register';
    recoveryForm.hidden = mode !== 'recovery';
    tabs.hidden = mode === 'recovery';

    document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
      const active = btn.dataset.authTab === mode;
      btn.classList.toggle('active', active);
      btn.classList.toggle('btn-secondary', active);
      btn.classList.toggle('btn-outline-secondary', !active);
      btn.setAttribute('aria-selected', String(active));
    });

    if (mode === 'login') {
      authTitle.textContent = 'Вход в библиотеку';
      authSubtitle.textContent = 'Войдите, чтобы открыть свои папки, карточки и прогресс тренировки.';
      $('loginUsername').focus();
    } else if (mode === 'register') {
      authTitle.textContent = 'Регистрация';
      authSubtitle.textContent = 'Создайте локальный аккаунт для своей библиотеки карточек.';
      $('registerUsername').focus();
    } else {
      authTitle.textContent = 'Завершение регистрации';
      authSubtitle.textContent = 'Обнаружена незавершённая регистрация. Подтвердите действие, чтобы продолжить.';
      $('recoveryPassword').focus();
    }
  }

  function humanError(result, fallback) {
    if (!result) return fallback;
    return result.message || fallback;
  }

  function getRecoveryHint(recovery) {
    if (!recovery || !recovery.journal) return 'Введите пароль, чтобы завершить незавершённую регистрацию.';
    const login = recovery.journal.login || recovery.journal.loginNormalized || 'аккаунта';
    if (recovery.state === 'state_corrupt_or_conflict') {
      return `Для аккаунта «${login}» обнаружена проблема с локальными данными. Автоматическое восстановление недоступно.`;
    }
    if (recovery.sessionOtherUserId) {
      return `Незавершённая регистрация аккаунта «${login}» не может быть продолжена, пока активна другая сессия. Выйдите из текущего аккаунта.`;
    }
    if (recovery.state === 'account_created_finalize_needed' && recovery.sessionMatches) {
      return `Аккаунт «${login}» уже создан. Можно безопасно завершить регистрацию.`;
    }
    return `Введите пароль аккаунта «${login}», чтобы завершить незавершённую регистрацию.`;
  }

  async function handleRecoveryState(recoveryPayload) {
    const recovery = recoveryPayload && recoveryPayload.recovery ? recoveryPayload.recovery : recoveryPayload;
    if (!recovery || !recovery.needed) {
      state.recovery = null;
      return false;
    }
    state.recovery = recovery;
    setMode('recovery');
    $('recoveryHint').textContent = getRecoveryHint(recovery);

    const passwordField = $('recoveryPassword');
    const submitBtn = $('recoverySubmitBtn');
    const canCancel = recovery.state === 'draft_without_data';

    // Для конфликтов/чужой сессии/повреждения просто показываем сообщение и не даём делать опасные действия.
    if (recovery.sessionOtherUserId || recovery.state === 'state_corrupt_or_conflict') {
      passwordField.hidden = true;
      passwordField.required = false;
      submitBtn.hidden = true;
      showMessage(recovery.state === 'state_corrupt_or_conflict'
        ? 'Локальные данные этой регистрации повреждены или конфликтуют. Автоматическое восстановление отключено, чтобы не потерять данные.'
        : 'Обнаружена незавершённая регистрация другого аккаунта. Сначала выйдите из текущей сессии, затем завершите регистрацию.', 'warning');
      // Кнопка "Ко входу" оставляем. При чужой активной сессии показываем выход.
      if (recovery.sessionOtherUserId) {
        const current = await WordCardsAuth.getCurrentUser();
        if (current.ok && current.user) {
          userBadge.hidden = false;
          currentUserName.textContent = (current.user.displayName || current.user.login) + ' (активная сессия)';
          logoutBtn.hidden = false;
        } else {
          logoutBtn.hidden = false;
        }
      }
      return true;
    }

    const needsPassword = !(recovery.state === 'account_created_finalize_needed' && recovery.sessionMatches);
    passwordField.hidden = !needsPassword;
    passwordField.required = needsPassword;
    $('recoveryHint').textContent = needsPassword
      ? getRecoveryHint(recovery)
      : `Аккаунт «${(recovery.journal && (recovery.journal.login || recovery.journal.loginNormalized)) || ''}» уже создан. Нажмите кнопку, чтобы завершить регистрацию.`;
    submitBtn.hidden = false;
    submitBtn.textContent = needsPassword ? 'Продолжить' : 'Завершить регистрацию';

    if (canCancel) {
      // reuse hint area only by message; no extra destructive button in UI
      showMessage('Найдена незавершённая регистрация без созданных данных. Можно завершить её или вернуться ко входу.', 'warning');
    } else {
      showMessage('Найдена незавершённая регистрация. Для безопасности требуется подтверждение.', 'warning');
    }
    return true;
  }

  async function boot() {
    showAuth();
    setMode('login');
    clearMessage();

    if (!window.WordCardsAuth || !window.WordCardsApp) {
      showMessage('Не удалось загрузить модули приложения. Обновите страницу.', 'danger');
      return;
    }

    const cryptoCheck = WordCardsAuth.ensureWebCrypto();
    if (!cryptoCheck.ok) {
      showMessage(cryptoCheck.message, 'danger');
    }

    const resume = await WordCardsAuth.resumeSessionAndStart();
    if (!resume.ok) {
      showMessage(humanError(resume, 'Не удалось проверить сессию.'), 'danger');
      return;
    }

    if (resume.needsRecovery) {
      await handleRecoveryState(resume.recovery);
      return;
    }

    if (resume.started && resume.user) {
      showApp(resume.user);
      return;
    }

    showAuth();
    setMode('login');
  }

  async function onLoginSubmit(event) {
    event.preventDefault();
    if (state.busy) return;
    clearMessage();

    const login = $('loginUsername').value.trim();
    const password = $('loginPassword').value;
    if (!login || !password) {
      showMessage('Введите логин и пароль.', 'warning');
      return;
    }

    setBusy(true);
    try {
      const result = await WordCardsAuth.loginAndStart({ login, password });
      if (!result.ok) {
        showMessage(humanError(result, 'Не удалось войти.'), 'danger');
        return;
      }
      $('loginPassword').value = '';
      if (result.user) showApp(result.user);
      else {
        const current = await WordCardsAuth.getCurrentUser();
        if (current.ok && current.user) showApp(current.user);
      }
    } finally {
      setBusy(false);
    }
  }

  async function onRegisterSubmit(event) {
    event.preventDefault();
    if (state.busy) return;
    clearMessage();

    const login = $('registerUsername').value.trim();
    const displayName = $('registerDisplayName').value.trim();
    const password = $('registerPassword').value;
    const passwordConfirm = $('registerPasswordConfirm').value;

    if (!login || !password || !passwordConfirm) {
      showMessage('Заполните логин, пароль и подтверждение пароля.', 'warning');
      return;
    }
    if (password !== passwordConfirm) {
      showMessage('Пароли не совпадают.', 'warning');
      return;
    }

    setBusy(true);
    try {
      const result = await WordCardsAuth.registerAndStart({ login, password, displayName });
      if (!result.ok) {
        if (result.code === 'registration_in_progress') {
          const recovery = await WordCardsAuth.getRegistrationRecoveryState();
          if (recovery.ok && recovery.needed) {
            await handleRecoveryState(recovery);
            return;
          }
        }
        showMessage(humanError(result, 'Не удалось зарегистрироваться.'), 'danger');
        return;
      }
      $('registerPassword').value = '';
      $('registerPasswordConfirm').value = '';
      if (result.user) showApp(result.user);
      else {
        const current = await WordCardsAuth.getCurrentUser();
        if (current.ok && current.user) showApp(current.user);
      }
    } finally {
      setBusy(false);
    }
  }

  async function onRecoverySubmit(event) {
    event.preventDefault();
    if (state.busy || !state.recovery) return;
    clearMessage();

    const needsPassword = !(state.recovery.state === 'account_created_finalize_needed' && state.recovery.sessionMatches);
    const password = $('recoveryPassword').value;
    if (needsPassword && !password) {
      showMessage('Введите пароль для завершения регистрации.', 'warning');
      return;
    }

    setBusy(true);
    try {
      const result = await WordCardsAuth.recoverRegistration({ password: needsPassword ? password : null });
      if (!result.ok) {
        showMessage(humanError(result, 'Не удалось завершить восстановление.'), result.code === 'foreign_session_active' ? 'warning' : 'danger');
        return;
      }
      $('recoveryPassword').value = '';
      const current = await WordCardsAuth.getCurrentUser();
      if (current.ok && current.user) {
        const started = await WordCardsAuth.startAuthenticatedApp(current.user);
        if (!started.ok) {
          showMessage(humanError(started, 'Аккаунт восстановлен, но не удалось открыть приложение.'), 'danger');
          return;
        }
        showApp(current.user);
        return;
      }
      showMessage('Регистрация завершена. Теперь можно войти.', 'success');
      setMode('login');
    } finally {
      setBusy(false);
    }
  }

  async function onLogoutClick() {
    if (state.busy) return;
    clearMessage();
    setBusy(true);
    try {
      const result = await WordCardsAuth.logout();
      if (!result.ok) {
        // Если logout не удался (например flush error), остаёмся в приложении и показываем toast через app, если он уже есть.
        if (window.WordCardsApp && typeof window.WordCardsApp.flush === 'function') {
          // app уже показывает toast при ошибке сохранения; дополнительно покажем alert в authView не нужно.
        }
        alert(humanError(result, 'Не удалось выйти из аккаунта.'));
        return;
      }
      // logout() сам делает reload при успехе; эта ветка на случай отсутствия reload.
      showAuth();
      setMode('login');
    } finally {
      setBusy(false);
    }
  }

  function bind() {
    tabs.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-auth-tab]');
      if (!btn || state.busy) return;
      setMode(btn.dataset.authTab);
    });

    loginForm.addEventListener('submit', onLoginSubmit);
    registerForm.addEventListener('submit', onRegisterSubmit);
    recoveryForm.addEventListener('submit', onRecoverySubmit);
    $('recoveryBackBtn').addEventListener('click', () => {
      if (state.busy) return;
      state.recovery = null;
      $('recoveryPassword').value = '';
      setMode('login');
    });
    logoutBtn.addEventListener('click', onLogoutClick);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { bind(); boot(); });
  } else {
    bind();
    boot();
  }
})();
