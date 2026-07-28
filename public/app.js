(() => {
  'use strict';

  const DAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta'];
  const PERIODS = ['07:00–07:50', '07:50–08:40', '08:40–09:30', '09:50–10:40', '10:40–11:30'];
  const ROOM_TYPES = [
    ['common', 'Sala comum'], ['science', 'Laboratório de Ciências'], ['computer', 'Laboratório de Informática'],
    ['multimedia', 'Sala multimídia'], ['sports', 'Quadra']
  ];
  const NAV_ITEMS = [
    { section: 'Planejamento' },
    { id: 'dashboard', label: 'Visão geral', icon: '⌂', permission: 'dashboard.view', title: 'Visão geral', subtitle: 'Acompanhe a organização da escola e os pontos que precisam de atenção.' },
    { id: 'schedule', label: 'Grade semanal', icon: '▦', permission: 'schedule.view', title: 'Grade semanal', subtitle: 'Edite horários, professores, turmas e salas com validação no servidor.' },
    { id: 'scenarios', label: 'Cenários', icon: '◇', permission: 'scenarios.view', title: 'Cenários de reorganização', subtitle: 'Compare alternativas e aplique somente a opção escolhida.' },
    { id: 'validation', label: 'Validação', icon: '✓', permission: 'validation.view', title: 'Validação da grade', subtitle: 'Revise conflitos bloqueantes e alertas antes da publicação.' },
    { section: 'Estrutura escolar' },
    { id: 'records', label: 'Cadastros', icon: '◫', permission: 'records.view', title: 'Cadastros acadêmicos', subtitle: 'Cadastre professores, turmas e disciplinas usados na organização.' },
    { id: 'rooms', label: 'Salas e recursos', icon: '⌑', permission: 'rooms.view', title: 'Salas e recursos', subtitle: 'Gerencie capacidade, tipo e recursos de cada ambiente.' },
    { id: 'unavailability', label: 'Indisponibilidades', icon: '◷', permission: 'unavailability.view', title: 'Indisponibilidades', subtitle: 'Registre ausências e manutenções e analise o impacto.' },
    { section: 'Administração', admin: true },
    { id: 'users', label: 'Usuários', icon: '♙', permission: 'users.manage', title: 'Usuários', subtitle: 'Gerencie acessos, vínculos, status e redefinições de senha.' },
    { id: 'roles', label: 'Perfis e permissões', icon: '⚿', permission: 'roles.manage', title: 'Perfis e permissões', subtitle: 'Controle o que cada tipo de usuário pode visualizar e alterar.' },
    { id: 'settings', label: 'Configurações', icon: '⚙', permission: 'settings.manage', title: 'Configurações', subtitle: 'Gerencie a escola, onboarding e dados demonstrativos.' }
  ];
  const ONBOARDING = [
    {
      title: 'Bem-vindo ao Grade Viva', icon: '◉',
      text: 'O ambiente começa vazio. Você decide se cadastra dados reais ou carrega uma demonstração temporária.',
      checklist: ['Nenhum usuário padrão é criado', 'Nenhuma senha é exposta', 'Dados de exemplo exigem confirmação explícita']
    },
    {
      title: '1. Configure usuários e perfis', icon: '♙',
      text: 'Crie os acessos da coordenação, secretaria e professores. Cada ação é autorizada novamente pela API.',
      checklist: ['Administrador gerencia usuários e perfis', 'Professor pode ficar somente com consulta', 'Perfis personalizados são suportados']
    },
    {
      title: '2. Cadastre a estrutura escolar', icon: '◫',
      text: 'Cadastre disciplinas, professores, turmas e salas antes de montar a grade.',
      checklist: ['Disciplinas podem exigir um tipo de sala', 'Salas possuem capacidade e recursos', 'Professor do sistema pode ser vinculado ao cadastro acadêmico']
    },
    {
      title: '3. Monte e valide a grade', icon: '▦',
      text: 'Adicione aulas, registre indisponibilidades e gere cenários. A publicação só é permitida sem conflitos bloqueantes.',
      checklist: ['Arraste aulas para alterar horários', 'Bloqueie decisões que o otimizador deve preservar', 'Revise as sugestões antes de publicar']
    },
    {
      title: 'Tudo pronto para começar', icon: '✓',
      text: 'Você pode iniciar com dados reais ou usar a demonstração para conhecer o fluxo completo.',
      checklist: ['Cadastros reais: abra Cadastros', 'Demonstração: abra Configurações', 'Ajuda: este guia pode ser reaberto no topo']
    }
  ];

  const state = {
    accessToken: sessionStorage.getItem('gv_access_token'),
    bootstrap: null,
    currentPage: 'dashboard',
    recordsTab: 'teachers',
    selectedRoleId: null,
    scenarios: [],
    validation: null,
    onboardingStep: 0,
    dialogSubmit: null,
    draggedLessonId: null
  };

  const authScreen = document.getElementById('auth-screen');
  const appShell = document.getElementById('app-shell');
  const content = document.getElementById('page-content');
  const dialog = document.getElementById('app-dialog');
  const dialogForm = document.getElementById('dialog-form');

  function escapeHtml(value) {
    return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
  }

  function initials(value) {
    return String(value || 'U').trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase()).join('');
  }

  function can(permission) {
    return Boolean(state.bootstrap?.permissions?.includes(permission));
  }

  function byId(collection, id) {
    return collection.find(item => item.id === id);
  }

  function academic() {
    return state.bootstrap?.academic || { teachers: [], classes: [], subjects: [], rooms: [], lessons: [], unavailability: [] };
  }

  function formatDate(value) {
    if (!value) return 'Ainda não publicada';
    return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
  }

  function showToast(message, type = '') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    document.getElementById('toast-region').appendChild(toast);
    setTimeout(() => toast.remove(), 4200);
  }

  function setLoading(loading) {
    let overlay = document.getElementById('loading-overlay');
    if (loading && !overlay) {
      overlay = document.createElement('div');
      overlay.id = 'loading-overlay';
      overlay.className = 'loading-overlay';
      overlay.innerHTML = '<div class="loader" aria-label="Carregando"></div>';
      document.body.appendChild(overlay);
    } else if (!loading && overlay) overlay.remove();
  }

  async function api(path, options = {}, retry = true) {
    const headers = new Headers(options.headers || {});
    if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
    if (state.accessToken) headers.set('Authorization', `Bearer ${state.accessToken}`);
    const response = await fetch(path, { ...options, headers, credentials: 'same-origin' });
    if (response.status === 401 && retry && !path.includes('/auth/')) {
      const refreshed = await refreshSession();
      if (refreshed) return api(path, options, false);
    }
    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json') ? await response.json() : await response.text();
    if (!response.ok) {
      const error = new Error(payload?.error?.message || 'Não foi possível concluir a operação.');
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    return payload;
  }

  async function refreshSession() {
    try {
      const response = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' });
      if (!response.ok) return false;
      const payload = await response.json();
      state.accessToken = payload.accessToken;
      sessionStorage.setItem('gv_access_token', state.accessToken);
      return true;
    } catch {
      return false;
    }
  }

  async function loadBootstrap(showLoader = true) {
    if (showLoader) setLoading(true);
    try {
      state.bootstrap = await api('/api/bootstrap');
      if (!state.selectedRoleId) state.selectedRoleId = state.bootstrap.roles?.[0]?.id || null;
      showApplication();
    } finally {
      if (showLoader) setLoading(false);
    }
  }

  function showAuth(mode) {
    authScreen.classList.remove('hidden');
    appShell.classList.add('hidden');
    document.getElementById('setup-form').classList.toggle('hidden', mode !== 'setup');
    document.getElementById('login-form').classList.toggle('hidden', mode !== 'login');
  }

  function showApplication() {
    authScreen.classList.add('hidden');
    appShell.classList.remove('hidden');
    renderIdentity();
    renderNavigation();
    const current = NAV_ITEMS.find(item => item.id === state.currentPage && can(item.permission));
    if (!current) state.currentPage = NAV_ITEMS.find(item => item.id && can(item.permission))?.id || 'dashboard';
    renderPage();
    if (!state.bootstrap.currentUser.onboardingCompleted) setTimeout(openOnboarding, 200);
  }

  function renderIdentity() {
    const { organization, currentUser } = state.bootstrap;
    document.getElementById('sidebar-school').textContent = organization.name;
    document.getElementById('user-name').textContent = currentUser.name;
    document.getElementById('user-role').textContent = currentUser.roleName;
    document.getElementById('user-avatar').textContent = initials(currentUser.name);
    const data = academic();
    const hasData = data.teachers.length + data.classes.length + data.subjects.length + data.rooms.length + data.lessons.length > 0;
    const dot = document.getElementById('status-dot');
    if (!hasData) {
      document.getElementById('sidebar-status').textContent = 'Ambiente vazio';
      document.getElementById('sidebar-updated').textContent = 'Cadastre a estrutura da escola';
      dot.style.background = '#67b7f7';
    } else if (organization.dirty) {
      document.getElementById('sidebar-status').textContent = 'Alterações em rascunho';
      document.getElementById('sidebar-updated').textContent = 'Nada é publicado automaticamente';
      dot.style.background = '#f4c95d';
    } else {
      document.getElementById('sidebar-status').textContent = organization.publishedAt ? 'Grade publicada' : 'Dados cadastrados';
      document.getElementById('sidebar-updated').textContent = organization.publishedAt ? formatDate(organization.publishedAt) : 'Aguardando primeira publicação';
      dot.style.background = '#45b69c';
    }
  }

  function renderNavigation() {
    const nav = document.getElementById('main-nav');
    nav.innerHTML = NAV_ITEMS.map(item => {
      if (item.section) {
        const hasFollowing = NAV_ITEMS.slice(NAV_ITEMS.indexOf(item) + 1).some(next => next.id && can(next.permission));
        if (item.admin && !NAV_ITEMS.some(next => ['users', 'roles', 'settings'].includes(next.id) && can(next.permission))) return '';
        return hasFollowing ? `<div class="nav-section-label">${item.section}</div>` : '';
      }
      if (!can(item.permission)) return '';
      return `<button class="nav-item ${state.currentPage === item.id ? 'active' : ''}" data-page="${item.id}"><span>${item.icon}</span>${item.label}</button>`;
    }).join('');
    nav.querySelectorAll('[data-page]').forEach(button => button.addEventListener('click', () => {
      state.currentPage = button.dataset.page;
      renderNavigation();
      renderPage();
    }));
  }

  function renderPage() {
    const item = NAV_ITEMS.find(entry => entry.id === state.currentPage);
    document.getElementById('page-title').textContent = item?.title || 'Grade Viva';
    document.getElementById('page-subtitle').textContent = item?.subtitle || '';
    const renderers = {
      dashboard: renderDashboard,
      schedule: renderSchedule,
      records: renderRecords,
      rooms: renderRooms,
      unavailability: renderUnavailability,
      scenarios: renderScenarios,
      validation: renderValidation,
      users: renderUsers,
      roles: renderRoles,
      settings: renderSettings
    };
    renderers[state.currentPage]?.();
  }

  function emptyWorkspace(title, description, actions = '') {
    return `<article class="surface-card empty-workspace"><div><div class="empty-icon">◫</div><h2>${escapeHtml(title)}</h2><p class="muted">${escapeHtml(description)}</p>${actions ? `<div class="empty-actions">${actions}</div>` : ''}</div></article>`;
  }

  function renderDashboard() {
    const data = academic();
    const validation = state.validation || { conflicts: [] };
    const activeUnavailable = data.unavailability.filter(item => item.active).length;
    const hasData = data.teachers.length + data.classes.length + data.rooms.length + data.lessons.length > 0;
    if (!hasData) {
      content.innerHTML = emptyWorkspace(
        'Sua escola está pronta para ser configurada',
        'Comece cadastrando disciplinas, professores, turmas e salas. Dados de demonstração só serão incluídos quando um administrador solicitar.',
        `${can('records.manage') ? '<button class="button primary" data-go="records">Cadastrar dados reais</button>' : ''}${can('demo.load') ? '<button class="button secondary" data-go="settings">Ver dados demonstrativos</button>' : ''}`
      );
      bindGoButtons();
      return;
    }
    content.innerHTML = `
      <div class="hero-grid">
        <article class="hero-card">
          <div><span class="soft-badge">Semana atual</span><h2>${state.bootstrap.organization.dirty ? 'Sua grade possui alterações em rascunho' : 'Sua escola está em movimento'}</h2><p>Professores, turmas, salas e indisponibilidades são persistidos no banco e validados pela API.</p></div>
          <button class="button primary" data-go="schedule">Abrir grade semanal</button>
        </article>
        <article class="attention-card">
          <span class="section-kicker">Precisa da sua atenção</span>
          <h2>${validation.conflicts?.length || 0} conflitos conhecidos</h2>
          <p class="muted">${activeUnavailable} indisponibilidade(s) ativa(s) e ${state.bootstrap.organization.dirty ? 'alterações ainda não publicadas' : 'nenhuma alteração pendente'}.</p>
          ${can('validation.view') ? '<button class="button secondary" data-go="validation">Revisar validação</button>' : ''}
        </article>
      </div>
      <div class="metric-grid">
        ${metric(data.teachers.length, 'Professores', 'Cadastros ativos')}
        ${metric(data.classes.length, 'Turmas', 'Estrutura acadêmica')}
        ${metric(data.rooms.length, 'Salas', 'Ambientes cadastrados')}
        ${metric(data.lessons.length, 'Aulas', 'Na grade semanal')}
      </div>
      <div class="dashboard-grid">
        <article class="surface-card"><div class="section-heading"><div><span class="section-kicker">Ocupação</span><h2>Próximas aulas</h2></div></div>${renderLessonSummary(data.lessons.slice(0, 6))}</article>
        <article class="surface-card"><div class="section-heading"><div><span class="section-kicker">Auditoria</span><h2>Últimas ações</h2></div></div>${renderActivities()}</article>
      </div>`;
    bindGoButtons();
  }

  function metric(value, label, detail) {
    return `<article class="metric-card"><strong>${value}</strong><span>${label}</span><small>${detail}</small></article>`;
  }

  function renderLessonSummary(lessons) {
    const data = academic();
    if (!lessons.length) return '<p class="muted">Nenhuma aula cadastrada.</p>';
    return `<div class="record-list">${lessons.map(item => `<div class="record-item"><div><strong>${escapeHtml(byId(data.subjects, item.subjectId)?.name)}</strong><span>${DAYS[item.day]} · ${PERIODS[item.period]} · ${escapeHtml(byId(data.classes, item.classId)?.name)}</span></div><span>${escapeHtml(byId(data.rooms, item.roomId)?.name)}</span></div>`).join('')}</div>`;
  }

  function renderActivities() {
    const items = state.bootstrap.activities || [];
    if (!items.length) return '<p class="muted">Nenhuma ação registrada.</p>';
    return `<div class="activity-list">${items.slice(0, 8).map(item => `<div class="activity-item"><span class="activity-icon">•</span><div><strong>${escapeHtml(activityLabel(item.action))}</strong><p>${escapeHtml(item.detail || item.entityType)}</p><small>${formatDate(item.createdAt)}${item.userName ? ` · ${escapeHtml(item.userName)}` : ''}</small></div></div>`).join('')}</div>`;
  }

  function activityLabel(action) {
    const labels = {
      'setup.completed': 'Ambiente criado', 'auth.login': 'Acesso realizado', 'demo.loaded': 'Demonstração carregada',
      'academic.cleared': 'Dados acadêmicos limpos', 'schedule.published': 'Grade publicada', 'scenarios.generated': 'Cenários calculados',
      'scenario.applied': 'Cenário aplicado', 'user.created': 'Usuário criado', 'user.updated': 'Usuário atualizado',
      'role.created': 'Perfil criado', 'role.updated': 'Perfil atualizado'
    };
    return labels[action] || action.replaceAll('.', ' ');
  }

  function bindGoButtons() {
    content.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => {
      state.currentPage = button.dataset.go;
      renderNavigation();
      renderPage();
    }));
  }

  async function refreshValidation(silent = true) {
    if (!can('validation.view')) return null;
    try {
      state.validation = await api('/api/validation');
      return state.validation;
    } catch (error) {
      if (!silent) showToast(error.message, 'error');
      return null;
    }
  }

  async function renderSchedule() {
    const data = academic();
    if (!data.teachers.length || !data.classes.length || !data.subjects.length || !data.rooms.length) {
      content.innerHTML = emptyWorkspace('Complete os cadastros antes da grade', 'É necessário possuir ao menos um professor, uma turma, uma disciplina e uma sala.', can('records.manage') ? '<button class="button primary" data-go="records">Abrir cadastros</button>' : '');
      bindGoButtons();
      return;
    }
    await refreshValidation();
    const conflictIds = new Set((state.validation?.conflicts || []).flatMap(item => item.lessonIds));
    let html = '<div class="page-toolbar"><div><h2>Semana letiva</h2><p class="muted">Arraste uma aula para outro horário ou clique para editar.</p></div><div class="button-row">';
    if (can('schedule.edit')) html += '<button id="new-lesson-button" class="button secondary">Adicionar aula</button>';
    if (can('scenarios.generate')) html += '<button id="schedule-scenarios" class="button primary">Gerar cenários</button>';
    html += '</div></div><article class="schedule-board"><div class="schedule-grid-api"><div class="schedule-head">Horário</div>';
    html += DAYS.map(day => `<div class="schedule-head">${day}</div>`).join('');
    for (let period = 0; period < 5; period += 1) {
      html += `<div class="schedule-time">${PERIODS[period]}</div>`;
      for (let day = 0; day < 5; day += 1) {
        const lessons = data.lessons.filter(item => item.day === day && item.period === period);
        html += `<div class="schedule-cell" data-day="${day}" data-period="${period}">`;
        html += lessons.map(lesson => lessonCard(lesson, conflictIds.has(lesson.id))).join('');
        if (can('schedule.edit')) html += `<button class="lesson-add" data-add-lesson data-day="${day}" data-period="${period}">+ adicionar</button>`;
        html += '</div>';
      }
    }
    html += '</div></article>';
    content.innerHTML = html;
    content.querySelector('#new-lesson-button')?.addEventListener('click', () => openLessonDialog());
    content.querySelector('#schedule-scenarios')?.addEventListener('click', async () => { state.currentPage = 'scenarios'; renderNavigation(); await renderScenarios(true); });
    content.querySelectorAll('[data-add-lesson]').forEach(button => button.addEventListener('click', () => openLessonDialog(null, Number(button.dataset.day), Number(button.dataset.period))));
    content.querySelectorAll('[data-lesson-id]').forEach(card => {
      card.addEventListener('click', () => openLessonDialog(byId(data.lessons, card.dataset.lessonId)));
      if (can('schedule.edit')) {
        card.draggable = true;
        card.addEventListener('dragstart', event => { state.draggedLessonId = card.dataset.lessonId; event.dataTransfer.effectAllowed = 'move'; });
      }
    });
    if (can('schedule.edit')) {
      content.querySelectorAll('.schedule-cell').forEach(cell => {
        cell.addEventListener('dragover', event => { event.preventDefault(); cell.classList.add('drag-over'); });
        cell.addEventListener('dragleave', () => cell.classList.remove('drag-over'));
        cell.addEventListener('drop', async event => {
          event.preventDefault();
          cell.classList.remove('drag-over');
          const lesson = byId(data.lessons, state.draggedLessonId);
          if (!lesson) return;
          try {
            await api(`/api/academic/lessons/${lesson.id}`, { method: 'PATCH', body: JSON.stringify({ ...lesson, day: Number(cell.dataset.day), period: Number(cell.dataset.period) }) });
            await loadBootstrap(false);
            showToast('Aula movida e persistida no banco.', 'success');
          } catch (error) { showToast(error.message, 'error'); }
        });
      });
    }
  }

  function lessonCard(lesson, conflict) {
    const data = academic();
    return `<article class="lesson-card-api ${lesson.changed ? 'changed' : ''} ${lesson.locked ? 'locked' : ''} ${conflict ? 'conflict' : ''}" data-lesson-id="${lesson.id}"><strong>${escapeHtml(byId(data.subjects, lesson.subjectId)?.name || 'Disciplina')}</strong><span>${escapeHtml(byId(data.classes, lesson.classId)?.name || 'Turma')}</span><span>${escapeHtml(byId(data.teachers, lesson.teacherId)?.name || 'Professor')}</span><span>${escapeHtml(byId(data.rooms, lesson.roomId)?.name || 'Sala')}${lesson.locked ? ' · 🔒' : ''}</span></article>`;
  }

  function selectOptions(items, selected, label = item => item.name) {
    return items.map(item => `<option value="${item.id}" ${item.id === selected ? 'selected' : ''}>${escapeHtml(label(item))}</option>`).join('');
  }

  function openLessonDialog(lesson = null, day = 0, period = 0) {
    const data = academic();
    const current = lesson || { subjectId: data.subjects[0]?.id, classId: data.classes[0]?.id, teacherId: data.teachers[0]?.id, roomId: data.rooms[0]?.id, day, period, locked: false };
    openDialog({
      kicker: lesson ? 'Editar aula' : 'Nova aula',
      title: lesson ? byId(data.subjects, lesson.subjectId)?.name || 'Aula' : 'Adicionar aula',
      submitLabel: lesson ? 'Salvar alterações' : 'Adicionar aula',
      body: `<div class="form-grid-2">
        <label>Disciplina<select name="subjectId" required>${selectOptions(data.subjects, current.subjectId)}</select></label>
        <label>Turma<select name="classId" required>${selectOptions(data.classes, current.classId)}</select></label>
        <label>Professor<select name="teacherId" required>${selectOptions(data.teachers, current.teacherId)}</select></label>
        <label>Sala<select name="roomId" required>${selectOptions(data.rooms, current.roomId)}</select></label>
        <label>Dia<select name="day">${DAYS.map((item, index) => `<option value="${index}" ${index === current.day ? 'selected' : ''}>${item}</option>`).join('')}</select></label>
        <label>Horário<select name="period">${PERIODS.map((item, index) => `<option value="${index}" ${index === current.period ? 'selected' : ''}>${item}</option>`).join('')}</select></label>
        <label class="permission-option full-span"><input type="checkbox" name="locked" ${current.locked ? 'checked' : ''}><span><strong>Bloquear durante otimizações</strong><small>O motor preservará esta decisão humana.</small></span></label>
        ${lesson ? '<button type="button" id="delete-lesson" class="button ghost-danger full-span">Excluir aula</button>' : ''}
      </div>`,
      onSubmit: async form => {
        const payload = {
          subjectId: form.subjectId.value, classId: form.classId.value, teacherId: form.teacherId.value,
          roomId: form.roomId.value, day: Number(form.day.value), period: Number(form.period.value), locked: form.locked.checked
        };
        await api(lesson ? `/api/academic/lessons/${lesson.id}` : '/api/academic/lessons', { method: lesson ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
        await loadBootstrap(false);
        showToast('Aula salva no banco.', 'success');
      }
    });
    document.getElementById('delete-lesson')?.addEventListener('click', async () => {
      if (!confirm('Excluir esta aula?')) return;
      try {
        await api(`/api/academic/lessons/${lesson.id}`, { method: 'DELETE' });
        dialog.close();
        await loadBootstrap(false);
        showToast('Aula excluída.', 'success');
      } catch (error) { showToast(error.message, 'error'); }
    });
  }

  function renderRecords() {
    const data = academic();
    const tabs = [['teachers', 'Professores'], ['classes', 'Turmas'], ['subjects', 'Disciplinas']];
    const collection = data[state.recordsTab];
    content.innerHTML = `<div class="page-toolbar"><div class="segmented">${tabs.map(([id, label]) => `<button data-record-tab="${id}" class="${state.recordsTab === id ? 'active' : ''}">${label}</button>`).join('')}</div>${can('records.manage') ? '<button id="add-record" class="button primary">Adicionar registro</button>' : ''}</div>${collection.length ? `<div class="table-wrap"><table class="data-table">${recordTable(state.recordsTab, collection)}</table></div>` : emptyWorkspace(`Nenhum ${tabs.find(item => item[0] === state.recordsTab)[1].toLowerCase()} cadastrado`, 'Cadastre a estrutura real da escola ou carregue a demonstração pela página de configurações.', can('records.manage') ? '<button id="empty-add-record" class="button primary">Adicionar agora</button>' : '')}`;
    content.querySelectorAll('[data-record-tab]').forEach(button => button.addEventListener('click', () => { state.recordsTab = button.dataset.recordTab; renderRecords(); }));
    content.querySelector('#add-record')?.addEventListener('click', () => openRecordDialog(state.recordsTab));
    content.querySelector('#empty-add-record')?.addEventListener('click', () => openRecordDialog(state.recordsTab));
    content.querySelectorAll('[data-edit-record]').forEach(button => button.addEventListener('click', () => openRecordDialog(state.recordsTab, byId(collection, button.dataset.editRecord))));
    content.querySelectorAll('[data-delete-record]').forEach(button => button.addEventListener('click', () => deleteAcademic(state.recordsTab, button.dataset.deleteRecord)));
  }

  function recordTable(type, items) {
    if (type === 'teachers') return `<thead><tr><th>Professor</th><th>E-mail</th><th>Disciplinas vinculadas</th><th>Ações</th></tr></thead><tbody>${items.map(item => `<tr><td><div class="row-title"><span class="avatar">${initials(item.name)}</span><strong>${escapeHtml(item.name)}</strong></div></td><td>${escapeHtml(item.email || '—')}</td><td>${item.subjectIds.map(id => escapeHtml(byId(academic().subjects, id)?.name)).filter(Boolean).join(', ') || 'Não informado'}</td><td>${recordActions(item.id)}</td></tr>`).join('')}</tbody>`;
    if (type === 'classes') return `<thead><tr><th>Turma</th><th>Quantidade de alunos</th><th>Ações</th></tr></thead><tbody>${items.map(item => `<tr><td><strong>${escapeHtml(item.name)}</strong></td><td>${item.size}</td><td>${recordActions(item.id)}</td></tr>`).join('')}</tbody>`;
    return `<thead><tr><th>Disciplina</th><th>Ambiente necessário</th><th>Ações</th></tr></thead><tbody>${items.map(item => `<tr><td><strong>${escapeHtml(item.name)}</strong></td><td>${escapeHtml(ROOM_TYPES.find(type => type[0] === item.requiredRoomType)?.[1] || 'Sem exigência')}</td><td>${recordActions(item.id)}</td></tr>`).join('')}</tbody>`;
  }

  function recordActions(id) {
    return can('records.manage') ? `<div class="inline-actions"><button class="mini-button" data-edit-record="${id}">Editar</button><button class="mini-button danger" data-delete-record="${id}">Excluir</button></div>` : 'Somente leitura';
  }

  function openRecordDialog(type, item = null) {
    const data = academic();
    let body = '';
    if (type === 'teachers') body = `<div class="form-grid-2"><label>Nome<input name="name" required maxlength="100" value="${escapeHtml(item?.name || '')}"></label><label>E-mail<input name="email" type="email" maxlength="160" value="${escapeHtml(item?.email || '')}"></label><label class="full-span">Disciplinas<select name="subjectIds" multiple size="${Math.min(6, Math.max(3, data.subjects.length))}">${data.subjects.map(subject => `<option value="${subject.id}" ${item?.subjectIds?.includes(subject.id) ? 'selected' : ''}>${escapeHtml(subject.name)}</option>`).join('')}</select></label></div>`;
    if (type === 'classes') body = `<div class="form-grid-2"><label>Nome da turma<input name="name" required maxlength="60" value="${escapeHtml(item?.name || '')}"></label><label>Quantidade de alunos<input name="size" type="number" min="1" max="200" required value="${item?.size || 30}"></label></div>`;
    if (type === 'subjects') body = `<div class="form-grid-2"><label>Nome da disciplina<input name="name" required maxlength="80" value="${escapeHtml(item?.name || '')}"></label><label>Ambiente necessário<select name="requiredRoomType"><option value="">Sem exigência</option>${ROOM_TYPES.map(([id, label]) => `<option value="${id}" ${item?.requiredRoomType === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label></div>`;
    openDialog({
      kicker: item ? 'Editar cadastro' : 'Novo cadastro', title: item?.name || { teachers: 'Professor', classes: 'Turma', subjects: 'Disciplina' }[type], body,
      onSubmit: async form => {
        const payload = type === 'teachers'
          ? { name: form.name.value, email: form.email.value, subjectIds: [...form.subjectIds.selectedOptions].map(option => option.value) }
          : type === 'classes'
            ? { name: form.name.value, size: Number(form.size.value) }
            : { name: form.name.value, requiredRoomType: form.requiredRoomType.value || null };
        await api(item ? `/api/academic/${type}/${item.id}` : `/api/academic/${type}`, { method: item ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
        await loadBootstrap(false);
        showToast('Cadastro salvo.', 'success');
      }
    });
  }

  async function deleteAcademic(type, id) {
    if (!confirm('Excluir este registro? Cadastros vinculados não poderão ser removidos.')) return;
    try {
      await api(`/api/academic/${type}/${id}`, { method: 'DELETE' });
      await loadBootstrap(false);
      showToast('Registro excluído.', 'success');
    } catch (error) { showToast(error.message, 'error'); }
  }

  function renderRooms() {
    const rooms = academic().rooms;
    content.innerHTML = `<div class="page-toolbar"><div><h2>${rooms.length} ambiente(s)</h2><p class="muted">Capacidade e tipo são validados pelo motor de conflitos.</p></div>${can('rooms.manage') ? '<button id="add-room" class="button primary">Adicionar sala</button>' : ''}</div>${rooms.length ? `<div class="record-grid-api">${rooms.map(room => `<article class="record-card-api"><span class="soft-badge">${escapeHtml(ROOM_TYPES.find(type => type[0] === room.type)?.[1] || room.type)}</span><h3>${escapeHtml(room.name)}</h3><p>Capacidade: ${room.capacity} alunos</p><p>Recursos: ${room.resources.map(escapeHtml).join(', ') || 'Nenhum informado'}</p>${can('rooms.manage') ? `<div class="inline-actions"><button class="mini-button" data-edit-room="${room.id}">Editar</button><button class="mini-button danger" data-delete-room="${room.id}">Excluir</button></div>` : ''}</article>`).join('')}</div>` : emptyWorkspace('Nenhuma sala cadastrada', 'Cadastre salas comuns, laboratórios, quadras e outros ambientes.', can('rooms.manage') ? '<button id="empty-add-room" class="button primary">Adicionar sala</button>' : '')}`;
    content.querySelector('#add-room')?.addEventListener('click', () => openRoomDialog());
    content.querySelector('#empty-add-room')?.addEventListener('click', () => openRoomDialog());
    content.querySelectorAll('[data-edit-room]').forEach(button => button.addEventListener('click', () => openRoomDialog(byId(rooms, button.dataset.editRoom))));
    content.querySelectorAll('[data-delete-room]').forEach(button => button.addEventListener('click', () => deleteAcademic('rooms', button.dataset.deleteRoom)));
  }

  function openRoomDialog(room = null) {
    openDialog({
      kicker: room ? 'Editar ambiente' : 'Novo ambiente', title: room?.name || 'Adicionar sala',
      body: `<div class="form-grid-2"><label>Nome<input name="name" required maxlength="80" value="${escapeHtml(room?.name || '')}"></label><label>Tipo<select name="type">${ROOM_TYPES.map(([id, label]) => `<option value="${id}" ${room?.type === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label>Capacidade<input name="capacity" type="number" min="1" max="500" required value="${room?.capacity || 30}"></label><label>Recursos separados por vírgula<input name="resources" value="${escapeHtml(room?.resources?.join(', ') || '')}" placeholder="Projetor, acessibilidade"></label></div>`,
      onSubmit: async form => {
        const payload = { name: form.name.value, type: form.type.value, capacity: Number(form.capacity.value), resources: form.resources.value.split(',').map(item => item.trim()).filter(Boolean) };
        await api(room ? `/api/academic/rooms/${room.id}` : '/api/academic/rooms', { method: room ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
        await loadBootstrap(false);
        showToast('Sala salva.', 'success');
      }
    });
  }

  function renderUnavailability() {
    const data = academic();
    if (!data.rooms.length && !data.teachers.length) {
      content.innerHTML = emptyWorkspace('Cadastre salas ou professores primeiro', 'Uma indisponibilidade precisa estar vinculada a um recurso existente.', can('records.manage') ? '<button class="button primary" data-go="records">Abrir cadastros</button>' : '');
      bindGoButtons();
      return;
    }
    content.innerHTML = `<div class="content-split"><article class="surface-card"><div class="section-heading"><div><span class="section-kicker">Novo registro</span><h2>Registrar indisponibilidade</h2></div></div>${can('unavailability.manage') ? `<form id="unavailability-form" class="form-grid-2"><label>Tipo<select name="type"><option value="room">Sala</option><option value="teacher">Professor</option></select></label><label>Recurso<select name="resourceId"></select></label><label>Dia<select name="day">${DAYS.map((day, index) => `<option value="${index}">${day}</option>`).join('')}</select></label><label>Horário inicial<select name="startPeriod">${PERIODS.map((period, index) => `<option value="${index}">${period}</option>`).join('')}</select></label><label>Horário final<select name="endPeriod">${PERIODS.map((period, index) => `<option value="${index}">${period}</option>`).join('')}</select></label><label>Motivo<input name="reason" required maxlength="160" placeholder="Ex.: manutenção elétrica"></label><button class="button primary full-span" type="submit">Registrar no banco</button></form>` : '<p class="muted">Seu perfil possui somente permissão de consulta.</p>'}</article><article class="surface-card"><div class="section-heading"><div><span class="section-kicker">Agenda operacional</span><h2>Registros</h2></div></div>${data.unavailability.length ? `<div class="record-list">${data.unavailability.map(item => `<div class="record-item"><div><strong>${escapeHtml(item.type === 'room' ? byId(data.rooms, item.resourceId)?.name : byId(data.teachers, item.resourceId)?.name)}</strong><span>${DAYS[item.day]} · ${PERIODS[item.startPeriod]} até ${PERIODS[item.endPeriod]} · ${escapeHtml(item.reason)}</span></div>${can('unavailability.manage') ? `<button class="mini-button danger" data-delete-unavailability="${item.id}">Excluir</button>` : ''}</div>`).join('')}</div>` : '<p class="muted">Nenhuma indisponibilidade registrada.</p>'}</article></div>`;
    const form = content.querySelector('#unavailability-form');
    if (form) {
      const updateResources = () => {
        const items = form.type.value === 'room' ? data.rooms : data.teachers;
        form.resourceId.innerHTML = selectOptions(items);
      };
      form.type.addEventListener('change', updateResources);
      updateResources();
      form.addEventListener('submit', async event => {
        event.preventDefault();
        try {
          await api('/api/academic/unavailability', { method: 'POST', body: JSON.stringify({ type: form.type.value, resourceId: form.resourceId.value, day: Number(form.day.value), startPeriod: Number(form.startPeriod.value), endPeriod: Number(form.endPeriod.value), reason: form.reason.value }) });
          await loadBootstrap(false);
          showToast('Indisponibilidade registrada.', 'success');
        } catch (error) { showToast(error.message, 'error'); }
      });
    }
    content.querySelectorAll('[data-delete-unavailability]').forEach(button => button.addEventListener('click', () => deleteAcademic('unavailability', button.dataset.deleteUnavailability)));
  }

  async function renderScenarios(forceGenerate = false) {
    if (forceGenerate) state.scenarios = [];
    content.innerHTML = `<div class="page-toolbar"><div><h2>Alternativas editáveis</h2><p class="muted">O sistema sugere. A coordenação decide e pode alterar depois.</p></div>${can('scenarios.generate') ? '<button id="generate-scenario-button" class="button primary">Gerar alternativas</button>' : ''}</div><div id="scenario-area">${state.scenarios.length ? scenarioCards() : emptyWorkspace('Nenhum cenário calculado', 'Registre uma indisponibilidade ou valide a grade e gere alternativas com critérios diferentes.', can('scenarios.generate') ? '<button id="empty-generate-scenario" class="button primary">Gerar agora</button>' : '')}</div>`;
    const generate = async () => {
      setLoading(true);
      try {
        const result = await api('/api/scenarios/generate', { method: 'POST' });
        state.scenarios = result.items;
        renderScenarios();
        showToast('Alternativas calculadas no servidor.', 'success');
      } catch (error) { showToast(error.message, 'error'); } finally { setLoading(false); }
    };
    content.querySelector('#generate-scenario-button')?.addEventListener('click', generate);
    content.querySelector('#empty-generate-scenario')?.addEventListener('click', generate);
    content.querySelectorAll('[data-apply-scenario]').forEach(button => button.addEventListener('click', async () => {
      const scenario = state.scenarios.find(item => item.id === button.dataset.applyScenario);
      if (!scenario || !confirm(`Aplicar o cenário “${scenario.name}” como rascunho?`)) return;
      try {
        await api('/api/scenarios/apply', { method: 'POST', body: JSON.stringify({ changes: scenario.changes }) });
        state.scenarios = [];
        await loadBootstrap(false);
        state.currentPage = 'schedule';
        renderNavigation();
        renderPage();
        showToast('Cenário aplicado. Você ainda pode editar antes de publicar.', 'success');
      } catch (error) { showToast(error.message, 'error'); }
    }));
  }

  function scenarioCards() {
    return `<div class="scenario-grid-api">${state.scenarios.map(item => `<article class="scenario-card-api"><div class="scenario-score">${item.score}</div><div><h3>${escapeHtml(item.name)}</h3><p class="muted">${escapeHtml(item.description)}</p></div><div class="inline-actions"><span class="status-pill ${item.conflicts.length ? 'conflict' : 'valid'}">${item.conflicts.length} conflitos</span><span class="status-pill warning">${item.changes.length} alterações</span></div><ul class="change-list-api">${(item.descriptions || []).slice(0, 6).map(description => `<li>${escapeHtml(description)}</li>`).join('') || '<li>Nenhuma alteração necessária.</li>'}</ul>${item.unresolved.length ? `<p class="form-error">${item.unresolved.length} aula(s) sem alternativa.</p>` : ''}${can('scenarios.apply') ? `<button class="button primary" data-apply-scenario="${item.id}" ${item.conflicts.length || item.unresolved.length ? 'disabled' : ''}>Aplicar como rascunho</button>` : ''}</article>`).join('')}</div>`;
  }

  async function renderValidation() {
    content.innerHTML = '<article class="surface-card empty-workspace"><div class="loader"></div></article>';
    const validation = await refreshValidation(false);
    if (!validation) return;
    content.innerHTML = `<div class="validation-hero ${validation.valid ? 'success' : 'danger'}"><div><span class="soft-badge">Validação no servidor</span><h2>${validation.valid ? 'A grade pode ser publicada' : 'A grade ainda possui conflitos'}</h2><p>${validation.conflicts.length} conflito(s) bloqueante(s) e ${validation.warnings.length} alerta(s).</p></div>${can('schedule.publish') ? `<button id="publish-button" class="button primary" ${validation.valid ? '' : 'disabled'}>Publicar grade</button>` : ''}</div><div class="validation-columns"><article class="surface-card"><div class="section-heading"><div><span class="section-kicker">Regras obrigatórias</span><h2>Conflitos</h2></div></div>${issueList(validation.conflicts, false)}</article><article class="surface-card"><div class="section-heading"><div><span class="section-kicker">Preferências</span><h2>Alertas</h2></div></div>${issueList(validation.warnings, true)}</article></div>`;
    content.querySelector('#publish-button')?.addEventListener('click', async () => {
      if (!confirm('Publicar a grade atual? Esta ação registra uma nova versão oficial.')) return;
      try {
        const result = await api('/api/publish', { method: 'POST' });
        await loadBootstrap(false);
        showToast(`Grade publicada em ${formatDate(result.publishedAt)}.`, 'success');
      } catch (error) { showToast(error.message, 'error'); }
    });
  }

  function issueList(items, warning) {
    if (!items.length) return `<div class="empty-state compact"><h3>Tudo certo por aqui</h3><p>Nenhum ${warning ? 'alerta' : 'conflito bloqueante'} encontrado.</p></div>`;
    return `<div class="issue-list">${items.map(item => `<div class="issue-item ${warning ? 'warning' : ''}"><strong>${escapeHtml(item.code.replaceAll('_', ' '))}</strong><p>${escapeHtml(item.message)}</p></div>`).join('')}</div>`;
  }

  function renderUsers() {
    const users = state.bootstrap.users || [];
    content.innerHTML = `<div class="page-toolbar"><div><h2>${users.length} usuário(s)</h2><p class="muted">Credenciais nunca são retornadas pela API.</p></div><button id="add-user" class="button primary">Adicionar usuário</button></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Usuário</th><th>Perfil</th><th>Professor vinculado</th><th>Status</th><th>Ações</th></tr></thead><tbody>${users.map(user => `<tr><td><div class="row-title"><span class="avatar">${initials(user.name)}</span><div><strong>${escapeHtml(user.name)}</strong><small>${escapeHtml(user.email)}</small></div></div></td><td>${escapeHtml(user.roleName)}</td><td>${escapeHtml(user.teacherName || 'Sem vínculo')}</td><td><span class="status-pill ${user.active ? 'active' : 'inactive'}">${user.active ? 'Ativo' : 'Desativado'}</span></td><td><div class="inline-actions"><button class="mini-button" data-edit-user="${user.id}">Editar</button><button class="mini-button" data-reset-user="${user.id}">Redefinir senha</button></div></td></tr>`).join('')}</tbody></table></div>`;
    content.querySelector('#add-user').addEventListener('click', () => openUserDialog());
    content.querySelectorAll('[data-edit-user]').forEach(button => button.addEventListener('click', () => openUserDialog(users.find(item => item.id === button.dataset.editUser))));
    content.querySelectorAll('[data-reset-user]').forEach(button => button.addEventListener('click', () => openResetPassword(users.find(item => item.id === button.dataset.resetUser))));
  }

  function openUserDialog(user = null) {
    const roles = state.bootstrap.roles;
    const teachers = academic().teachers;
    openDialog({
      kicker: user ? 'Editar acesso' : 'Novo acesso', title: user?.name || 'Adicionar usuário',
      body: `<div class="form-grid-2"><label>Nome<input name="name" required maxlength="100" value="${escapeHtml(user?.name || '')}"></label><label>E-mail<input name="email" type="email" required maxlength="160" value="${escapeHtml(user?.email || '')}"></label><label>Perfil<select name="roleId">${selectOptions(roles, user?.roleId)}</select></label><label>Professor vinculado<select name="teacherId"><option value="">Sem vínculo</option>${selectOptions(teachers, user?.teacherId)}</select></label>${user ? '<label class="permission-option full-span"><input name="active" type="checkbox" ' + (user.active ? 'checked' : '') + '><span><strong>Usuário ativo</strong><small>Ao desativar, todas as sessões serão revogadas.</small></span></label>' : '<label class="full-span">Senha inicial<input name="password" type="password" required minlength="8"><small>Maiúscula, minúscula e número.</small></label>'}</div>`,
      onSubmit: async form => {
        const payload = { name: form.name.value, email: form.email.value, roleId: form.roleId.value, teacherId: form.teacherId.value || null };
        if (user) payload.active = form.active.checked; else payload.password = form.password.value;
        await api(user ? `/api/users/${user.id}` : '/api/users', { method: user ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
        await loadBootstrap(false);
        showToast(user ? 'Usuário atualizado.' : 'Usuário criado.', 'success');
      }
    });
  }

  function openResetPassword(user) {
    openDialog({
      kicker: 'Segurança', title: `Redefinir senha de ${user.name}`,
      body: '<label>Nova senha<input name="password" type="password" required minlength="8"><small>As sessões existentes serão revogadas.</small></label>',
      onSubmit: async form => {
        await api(`/api/users/${user.id}/password`, { method: 'POST', body: JSON.stringify({ password: form.password.value }) });
        showToast('Senha redefinida e sessões revogadas.', 'success');
      }
    });
  }

  function renderRoles() {
    const roles = state.bootstrap.roles || [];
    if (!roles.some(item => item.id === state.selectedRoleId)) state.selectedRoleId = roles[0]?.id;
    const selected = roles.find(item => item.id === state.selectedRoleId);
    content.innerHTML = `<div class="page-toolbar"><div><h2>Controle de acesso</h2><p class="muted">As permissões são conferidas pela API em cada requisição.</p></div><button id="new-role" class="button primary">Criar perfil</button></div><div class="role-layout"><article class="surface-card"><div class="role-list">${roles.map(role => `<button class="role-item ${role.id === state.selectedRoleId ? 'active' : ''}" data-role-id="${role.id}"><strong>${escapeHtml(role.name)}</strong><span>${role.permissions.length} permissões${role.isSystem ? ' · padrão' : ''}</span></button>`).join('')}</div></article><article class="surface-card">${selected ? roleEditor(selected) : '<p>Nenhum perfil.</p>'}</article></div>`;
    content.querySelectorAll('[data-role-id]').forEach(button => button.addEventListener('click', () => { state.selectedRoleId = button.dataset.roleId; renderRoles(); }));
    content.querySelector('#new-role').addEventListener('click', () => openRoleDialog());
    content.querySelector('#edit-role')?.addEventListener('click', () => openRoleDialog(selected));
    content.querySelector('#delete-role')?.addEventListener('click', async () => {
      if (!confirm('Excluir este perfil?')) return;
      try {
        await api(`/api/roles/${selected.id}`, { method: 'DELETE' });
        state.selectedRoleId = null;
        await loadBootstrap(false);
        showToast('Perfil excluído.', 'success');
      } catch (error) { showToast(error.message, 'error'); }
    });
  }

  function roleEditor(role) {
    const catalog = state.bootstrap.permissionCatalog || [];
    const groups = [...new Set(catalog.map(item => item.group))];
    return `<div class="section-heading"><div><span class="section-kicker">${role.isSystem ? 'Perfil padrão' : 'Perfil personalizado'}</span><h2>${escapeHtml(role.name)}</h2><p class="muted">${escapeHtml(role.description)}</p></div><div class="inline-actions"><button id="edit-role" class="button secondary">Editar</button>${role.isSystem ? '' : '<button id="delete-role" class="button ghost-danger">Excluir</button>'}</div></div><div class="checkbox-grid">${groups.map(group => `<div class="permission-group"><h3>${escapeHtml(group)}</h3>${catalog.filter(item => item.group === group).map(item => `<label class="permission-option"><input type="checkbox" disabled ${role.permissions.includes(item.code) ? 'checked' : ''}><span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.description)}</small></span></label>`).join('')}</div>`).join('')}</div>`;
  }

  function openRoleDialog(role = null) {
    const catalog = state.bootstrap.permissionCatalog || [];
    const groups = [...new Set(catalog.map(item => item.group))];
    openDialog({
      kicker: role ? 'Editar perfil' : 'Novo perfil', title: role?.name || 'Criar perfil',
      body: `<div class="form-grid-2"><label>Nome<input name="name" required maxlength="80" value="${escapeHtml(role?.name || '')}"></label><label>Descrição<input name="description" maxlength="240" value="${escapeHtml(role?.description || '')}"></label><div class="checkbox-grid full-span">${groups.map(group => `<div class="permission-group"><h3>${escapeHtml(group)}</h3>${catalog.filter(item => item.group === group).map(item => `<label class="permission-option"><input type="checkbox" name="permissions" value="${item.code}" ${role?.permissions.includes(item.code) ? 'checked' : ''}><span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.description)}</small></span></label>`).join('')}</div>`).join('')}</div></div>`,
      onSubmit: async form => {
        const payload = { name: form.name.value, description: form.description.value, permissions: [...form.querySelectorAll('[name="permissions"]:checked')].map(item => item.value) };
        const result = await api(role ? `/api/roles/${role.id}` : '/api/roles', { method: role ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
        if (!role) state.selectedRoleId = result.id;
        await loadBootstrap(false);
        showToast('Perfil salvo.', 'success');
      }
    });
  }

  function renderSettings() {
    const org = state.bootstrap.organization;
    const hasData = Object.values(academic()).some(items => Array.isArray(items) && items.length);
    content.innerHTML = `<div class="settings-grid"><article class="surface-card"><div class="section-heading"><div><span class="section-kicker">Identificação</span><h2>Dados da escola</h2></div></div><form id="organization-form" class="form-grid"><label>Nome da escola<input name="name" required maxlength="120" value="${escapeHtml(org.name)}"></label><button class="button primary" type="submit">Salvar alterações</button></form></article><article class="surface-card"><div class="section-heading"><div><span class="section-kicker">Primeiros passos</span><h2>Onboarding</h2></div></div><p class="muted">Reabra o guia para revisar a ordem recomendada dos cadastros.</p><button id="settings-onboarding" class="button secondary">Abrir onboarding</button></article><article class="surface-card"><div class="section-heading"><div><span class="section-kicker">Ambiente controlado</span><h2>Dados demonstrativos</h2></div></div><p class="muted">Os exemplos nunca são carregados automaticamente. A ação abaixo exige confirmação.</p><button id="load-demo" class="button primary" ${hasData ? 'disabled' : ''}>Carregar demonstração</button>${hasData ? '<small>Limpe os dados acadêmicos antes de carregar a demonstração.</small>' : ''}</article><article class="surface-card danger-card"><div class="section-heading"><div><span class="section-kicker">Zona de risco</span><h2>Limpar dados acadêmicos</h2></div></div><p class="muted">Remove professores, turmas, disciplinas, salas, aulas e indisponibilidades. Usuários e perfis são preservados.</p><button id="clear-academic" class="button ghost-danger" ${hasData ? '' : 'disabled'}>Limpar dados acadêmicos</button></article>${can('data.export') ? '<article class="surface-card"><div class="section-heading"><div><span class="section-kicker">Portabilidade</span><h2>Exportar dados</h2></div></div><p class="muted">Gera um JSON sem hashes de senha ou refresh tokens.</p><button id="export-data" class="button secondary">Exportar JSON</button></article>' : ''}</div>`;
    content.querySelector('#organization-form').addEventListener('submit', async event => {
      event.preventDefault();
      try {
        await api('/api/organization', { method: 'PATCH', body: JSON.stringify({ name: event.currentTarget.name.value }) });
        await loadBootstrap(false);
        showToast('Nome da escola atualizado.', 'success');
      } catch (error) { showToast(error.message, 'error'); }
    });
    content.querySelector('#settings-onboarding').addEventListener('click', openOnboarding);
    content.querySelector('#load-demo').addEventListener('click', async () => {
      if (!confirm('Carregar dados fictícios para demonstração? Essa ação só é permitida em um ambiente acadêmico vazio.')) return;
      setLoading(true);
      try {
        await api('/api/demo/load', { method: 'POST' });
        await loadBootstrap(false);
        showToast('Dados demonstrativos carregados por solicitação.', 'success');
      } catch (error) { showToast(error.message, 'error'); } finally { setLoading(false); }
    });
    content.querySelector('#clear-academic').addEventListener('click', async () => {
      if (!confirm('Esta ação removerá todos os dados acadêmicos. Usuários e perfis serão mantidos. Continuar?')) return;
      if (!confirm('Confirma novamente a exclusão dos dados acadêmicos?')) return;
      try {
        await api('/api/demo', { method: 'DELETE' });
        state.scenarios = [];
        state.validation = null;
        await loadBootstrap(false);
        showToast('Dados acadêmicos removidos.', 'success');
      } catch (error) { showToast(error.message, 'error'); }
    });
    content.querySelector('#export-data')?.addEventListener('click', exportData);
  }

  async function exportData() {
    try {
      const response = await fetch('/api/export', { headers: { Authorization: `Bearer ${state.accessToken}` }, credentials: 'same-origin' });
      if (!response.ok) throw new Error('Não foi possível exportar os dados.');
      const blob = await response.blob();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'grade-viva-export.json';
      link.click();
      URL.revokeObjectURL(link.href);
      showToast('Exportação gerada sem credenciais.', 'success');
    } catch (error) { showToast(error.message, 'error'); }
  }

  function openDialog({ kicker = 'Cadastro', title, body, submitLabel = 'Salvar', onSubmit }) {
    document.getElementById('dialog-kicker').textContent = kicker;
    document.getElementById('dialog-title').textContent = title;
    document.getElementById('dialog-body').innerHTML = body;
    document.getElementById('dialog-submit').textContent = submitLabel;
    state.dialogSubmit = onSubmit;
    dialog.showModal();
  }

  dialogForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!state.dialogSubmit) return;
    const submit = document.getElementById('dialog-submit');
    submit.disabled = true;
    try {
      await state.dialogSubmit(event.currentTarget);
      dialog.close();
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      submit.disabled = false;
    }
  });

  function openOnboarding() {
    state.onboardingStep = 0;
    renderOnboarding();
    document.getElementById('onboarding-dialog').showModal();
  }

  function renderOnboarding() {
    const step = ONBOARDING[state.onboardingStep];
    document.getElementById('onboarding-title').textContent = step.title;
    document.getElementById('onboarding-body').innerHTML = `<div class="onboarding-step"><div class="step-icon">${step.icon}</div><h3>${escapeHtml(step.title)}</h3><p>${escapeHtml(step.text)}</p><div class="onboarding-checklist">${step.checklist.map(item => `<div>✓ ${escapeHtml(item)}</div>`).join('')}</div><p class="muted">Etapa ${state.onboardingStep + 1} de ${ONBOARDING.length}</p></div>`;
    document.getElementById('onboarding-previous').disabled = state.onboardingStep === 0;
    document.getElementById('onboarding-next').textContent = state.onboardingStep === ONBOARDING.length - 1 ? 'Concluir' : 'Próximo';
  }

  document.getElementById('onboarding-previous').addEventListener('click', () => { if (state.onboardingStep > 0) { state.onboardingStep -= 1; renderOnboarding(); } });
  document.getElementById('onboarding-next').addEventListener('click', async () => {
    if (state.onboardingStep < ONBOARDING.length - 1) { state.onboardingStep += 1; renderOnboarding(); return; }
    try {
      await api('/api/onboarding', { method: 'PATCH', body: JSON.stringify({ completed: true }) });
      state.bootstrap.currentUser.onboardingCompleted = true;
      document.getElementById('onboarding-dialog').close();
      showToast('Onboarding concluído.', 'success');
    } catch (error) { showToast(error.message, 'error'); }
  });

  document.getElementById('onboarding-button').addEventListener('click', openOnboarding);

  document.getElementById('logout-button').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* sessão local será encerrada */ }
    state.accessToken = null;
    state.bootstrap = null;
    sessionStorage.removeItem('gv_access_token');
    showAuth('login');
  });

  document.getElementById('setup-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const errorElement = document.getElementById('setup-error');
    errorElement.classList.add('hidden');
    try {
      const payload = await api('/api/setup', {
        method: 'POST', body: JSON.stringify({ organizationName: form.organizationName.value, adminName: form.adminName.value, email: form.email.value, password: form.password.value })
      });
      state.accessToken = payload.accessToken;
      sessionStorage.setItem('gv_access_token', state.accessToken);
      await loadBootstrap();
    } catch (error) {
      errorElement.textContent = error.message;
      errorElement.classList.remove('hidden');
    }
  });

  document.getElementById('login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const errorElement = document.getElementById('login-error');
    errorElement.classList.add('hidden');
    try {
      const payload = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: form.email.value, password: form.password.value }) });
      state.accessToken = payload.accessToken;
      sessionStorage.setItem('gv_access_token', state.accessToken);
      form.password.value = '';
      await loadBootstrap();
    } catch (error) {
      errorElement.textContent = error.message;
      errorElement.classList.remove('hidden');
    }
  });

  async function init() {
    setLoading(true);
    try {
      const status = await api('/api/status', {}, false);
      if (!status.initialized) {
        showAuth('setup');
        return;
      }
      if (state.accessToken || await refreshSession()) {
        try {
          await loadBootstrap(false);
          return;
        } catch { /* segue para login */ }
      }
      showAuth('login');
    } catch (error) {
      authScreen.innerHTML = `<section class="auth-panel"><article class="auth-card"><h2>Servidor indisponível</h2><p class="form-error">${escapeHtml(error.message)}</p><p>Inicie o Grade Viva usando o arquivo <strong>iniciar_grade_viva.bat</strong>.</p></article></section>`;
    } finally {
      setLoading(false);
    }
  }

  init();
})();
