let projects = [];
let activeTab = null;

function toggleForm() {
  document.getElementById('new-project').classList.toggle('hidden');
  document.getElementById('msg').textContent = '';
  document.getElementById('p-name').focus();
}

// ---------- Project list ----------
async function loadProjects() {
  const box = document.getElementById('projects');
  const { ok, data } = await apiFetch('/projects');
  if (!ok) { box.innerHTML = `<p class="msg">${esc(data.message)}</p>`; return; }
  projects = data;

  box.innerHTML = projects.length
    ? projects.map((p) => {
        const percent = p.tasks ? Math.round((p.done / p.tasks) * 100) : 0;
        return `
          <a class="card project-card" href="board.html?id=${p.id}">
            <h3>${esc(p.name)}</h3>
            <p class="muted">${esc(p.description || 'No description')}</p>
            <div class="bar"><span style="width:${percent}%"></span></div>
            <div class="project-stats">
              <span class="badge">${p.role === 'owner' ? 'Owner' : 'Member'}</span>
              <span class="muted">${p.members} member${p.members === 1 ? '' : 's'}</span>
              <span class="muted">${p.tasks} task${p.tasks === 1 ? '' : 's'}</span>
              <span class="muted">${percent}% done</span>
            </div>
          </a>`;
      }).join('')
    : '<div class="card empty" style="grid-column:1/-1">No projects yet. Click <strong>+ New project</strong> to create your first one.</div>';
}

async function createProject() {
  const msg = document.getElementById('msg');
  const name = document.getElementById('p-name').value.trim();
  const description = document.getElementById('p-desc').value.trim();
  msg.textContent = '';
  if (!name) { msg.textContent = 'Give your project a name'; return; }

  const { ok, data } = await apiFetch('/projects', {
    method: 'POST',
    body: JSON.stringify({ name, description }),
  });
  if (!ok) { msg.textContent = data.message || 'Could not create the project'; return; }
  window.location.href = 'board.html?id=' + data.id;
}

// ---------- The three tabs ----------
function dueLabel(dateText) {
  const day = dateText.slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const diff = Math.round((new Date(day) - new Date(today)) / 86400000);
  const nice = new Date(day).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  if (diff < 0) return { text: `${nice} (${-diff} day${diff === -1 ? '' : 's'} overdue)`, cls: 'overdue' };
  if (diff === 0) return { text: `${nice} (today)`, cls: 'soon' };
  if (diff <= 3) return { text: `${nice} (in ${diff} day${diff === 1 ? '' : 's'})`, cls: 'soon' };
  return { text: nice, cls: '' };
}

function renderProgress() {
  if (!projects.length) return '<h3>Track progress</h3><p class="muted">Create a project to start tracking progress.</p>';
  const rows = projects.map((p) => {
    const percent = p.tasks ? Math.round((p.done / p.tasks) * 100) : 0;
    return `
      <a class="progress-row" href="board.html?id=${p.id}">
        <div class="progress-top"><strong>${esc(p.name)}</strong><span class="muted">${p.done} of ${p.tasks} tasks done</span></div>
        <div class="bar big"><span style="width:${percent}%"></span></div>
        <span class="muted">${percent}% complete</span>
      </a>`;
  }).join('');
  return `<h3>Track progress</h3><p class="muted" style="margin-bottom:12px">A task counts as done when it is in the last column of the board.</p>${rows}`;
}

async function renderDeadlines() {
  const { ok, data } = await apiFetch('/tasks/mine/due');
  if (!ok) return `<h3>Meet deadlines</h3><p class="msg">${esc(data.message || 'Could not load deadlines')}</p>`;
  if (!data.length) {
    return '<h3>Meet deadlines</h3><p class="muted">No upcoming deadlines. Tasks assigned to you with a due date will show up here.</p>';
  }
  const rows = data.map((t) => {
    const due = dueLabel(t.dueDate);
    return `
      <a class="deadline-row" href="board.html?id=${t.projectId}">
        <div>
          <strong>${esc(t.title)}</strong>
          <span class="muted">${esc(t.projectName)} · ${esc(t.column)}</span>
        </div>
        <span class="badge prio-tag-${t.priority}">${esc(t.priority)}</span>
        <span class="due ${due.cls}">${esc(due.text)}</span>
      </a>`;
  }).join('');
  return `<h3>Meet deadlines</h3><p class="muted" style="margin-bottom:12px">Your open tasks, soonest first.</p>${rows}`;
}

function markActive(tab) {
  ['progress', 'deadlines'].forEach((name) => {
    document.getElementById('tab-' + name).classList.toggle('active', name === tab);
  });
}

async function showPanel(tab) {
  const panel = document.getElementById('panel');

  if (tab === 'projects') {
    activeTab = null;
    panel.classList.add('hidden');
    markActive(null);
    document.getElementById('projects-section').scrollIntoView({ behavior: 'smooth' });
    return;
  }
  if (activeTab === tab) {
    activeTab = null;
    panel.classList.add('hidden');
    markActive(null);
    return;
  }

  activeTab = tab;
  markActive(tab);
  panel.classList.remove('hidden');
  panel.innerHTML = '<p class="muted">Loading...</p>';
  try {
    panel.innerHTML = tab === 'progress' ? renderProgress() : await renderDeadlines();
  } catch (err) {
    panel.innerHTML = '<p class="msg">Something went wrong: ' + esc(err.message) + '</p>';
  }
}

if (requireLogin()) {
  document.getElementById('greeting').textContent = 'Hi, ' + getUser().name + '!';
  loadProjects();
}
