const projectId = new URLSearchParams(window.location.search).get('id');
let board = null;          // everything about this project, from the server
let membersOpen = false;
let dragged = null;        // id of the task being dragged
let editing = null;        // { id, columnId } of the task in the popup (id is null for a new task)

const isOwner = () => board && board.role === 'owner';
const dateText = (d) =>
  new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

function findTask(id) {
  for (const c of board.columns) {
    const t = c.tasks.find((x) => String(x._id) === String(id));
    if (t) return { task: t, column: c };
  }
  return null;
}

// ---------- Load and draw ----------
async function loadBoard() {
  if (!projectId) {
    document.getElementById('board-area').innerHTML =
      '<div class="card empty">No project selected. <a href="index.html">Back to projects</a></div>';
    return;
  }
  const { ok, data } = await apiFetch('/projects/' + projectId + '/board');
  if (!ok) {
    document.getElementById('board-area').innerHTML =
      `<div class="card empty">${esc(data.message || 'Project not found')}. <a href="index.html">Back to projects</a></div>`;
    return;
  }
  board = data;
  render();
}

function render() {
  const p = board.project;
  document.getElementById('project-head').innerHTML = `
    <div class="card project-top">
      <div>
        <h2>${esc(p.name)}</h2>
        <p class="muted">${esc(p.description || 'No description')}</p>
      </div>
      <div class="top-actions">
        <button class="btn btn-outline btn-sm" onclick="toggleMembers()">Members (${board.members.length})</button>
        ${isOwner() ? '<button class="btn btn-danger btn-sm" onclick="deleteProject()">Delete project</button>' : ''}
      </div>
    </div>`;
  renderMembers();
  renderColumns();
}

function taskHtml(t) {
  const today = new Date().toISOString().slice(0, 10);
  const overdue = t.dueDate && t.dueDate.slice(0, 10) < today;
  return `
    <div class="task prio-${t.priority}" draggable="true" data-id="${t._id}"
         ondragstart="onDragStart(event, '${t._id}')" ondragend="onDragEnd(event)"
         onclick="openTask('${t._id}')">
      <p class="task-title">${esc(t.title)}</p>
      <div class="task-meta">
        <span class="badge prio-tag-${t.priority}">${esc(t.priority)}</span>
        ${t.dueDate ? `<span class="due ${overdue ? 'overdue' : ''}">${dateText(t.dueDate)}</span>` : ''}
      </div>
      <div class="task-foot">
        ${t.assignee ? avatar(t.assignee.name, 'avatar-sm') + '<span>' + esc(t.assignee.name) + '</span>' : '<span class="muted">Unassigned</span>'}
        <span class="spacer"></span>
        <span class="muted">&#128172; ${t.commentCount}</span>
      </div>
    </div>`;
}

function renderColumns() {
  const old = document.querySelector('.board');
  const scroll = old ? old.scrollLeft : 0;

  const cols = board.columns.map((c) => `
    <div class="column">
      <div class="col-head">
        <h3>${esc(c.title)}</h3>
        <span class="count">${c.tasks.length}</span>
        ${isOwner() ? `
          <button class="icon-btn" title="Rename" onclick="renameColumn('${c.id}')">&#9998;</button>
          <button class="icon-btn" title="Delete column" onclick="deleteColumn('${c.id}')">&#128465;</button>` : ''}
      </div>
      <div class="tasks" ondragover="onDragOver(event)" ondragleave="onDragLeave(event)" ondrop="onDrop(event, '${c.id}')">
        ${c.tasks.map(taskHtml).join('')}
      </div>
      <button class="add-task" onclick="openTask(null, '${c.id}')">+ Add task</button>
    </div>`).join('');

  const addColumn = isOwner() ? `
    <div class="add-column">
      <input type="text" id="new-col" maxlength="40" placeholder="New column name"
             onkeydown="if (event.key === 'Enter') addColumn()" />
      <button class="btn btn-sm" onclick="addColumn()">+ Add column</button>
    </div>` : '';

  document.getElementById('board-area').innerHTML = `<div class="board">${cols}${addColumn}</div>`;
  document.querySelector('.board').scrollLeft = scroll;
}

// ---------- Drag and drop ----------
function onDragStart(e, id) {
  dragged = id;
  e.dataTransfer.setData('text/plain', id);
  e.dataTransfer.effectAllowed = 'move';
  const el = e.currentTarget;
  setTimeout(() => el.classList.add('dragging'), 0);
}
function onDragEnd(e) {
  e.currentTarget.classList.remove('dragging');
  document.querySelectorAll('.tasks.over').forEach((z) => z.classList.remove('over'));
  dragged = null;
}
function onDragOver(e) {
  e.preventDefault();
  e.currentTarget.classList.add('over');
}
function onDragLeave(e) {
  e.currentTarget.classList.remove('over');
}
async function onDrop(e, columnId) {
  e.preventDefault();
  const zone = e.currentTarget;
  zone.classList.remove('over');
  if (!dragged) return;

  const cards = [...zone.querySelectorAll('.task')].filter((el) => el.dataset.id !== dragged);
  let index = 0;
  for (const el of cards) {
    const r = el.getBoundingClientRect();
    if (e.clientY > r.top + r.height / 2) index++;
  }

  const id = dragged;
  dragged = null;
  const { ok, data } = await apiFetch(`/tasks/${id}/move`, {
    method: 'PUT',
    body: JSON.stringify({ columnId, position: index }),
  });
  if (!ok) showToast(data.message || 'Could not move the task');
  loadBoard();
}

// ---------- Task popup ----------
function openTask(id, columnId) {
  const found = id ? findTask(id) : null;
  editing = found ? { id, columnId: found.column.id } : { id: null, columnId };
  const t = found
    ? found.task
    : { title: '', description: '', priority: 'medium', dueDate: null, assignee: null };

  document.getElementById('m-heading').textContent = found ? 'Edit task' : 'New task';
  document.getElementById('m-msg').textContent = '';
  document.getElementById('m-title').value = t.title;
  document.getElementById('m-desc').value = t.description || '';
  document.getElementById('m-priority').value = t.priority;
  document.getElementById('m-due').value = t.dueDate ? t.dueDate.slice(0, 10) : '';

  document.getElementById('m-assignee').innerHTML =
    '<option value="">Unassigned</option>' +
    board.members.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
  document.getElementById('m-assignee').value = t.assignee ? t.assignee._id : '';

  document.getElementById('m-column').innerHTML =
    board.columns.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join('');
  document.getElementById('m-column').value = editing.columnId;

  document.getElementById('m-delete').classList.toggle('hidden', !found);
  document.getElementById('m-comments').classList.toggle('hidden', !found);
  document.getElementById('modal').classList.remove('hidden');
  document.getElementById('m-title').focus();
  if (found) loadComments();
}

function closeModal() {
  document.getElementById('modal').classList.add('hidden');
  editing = null;
}

async function saveTask() {
  const msg = document.getElementById('m-msg');
  msg.textContent = '';
  const body = {
    title: document.getElementById('m-title').value,
    description: document.getElementById('m-desc').value,
    priority: document.getElementById('m-priority').value,
    dueDate: document.getElementById('m-due').value,
    assignee: document.getElementById('m-assignee').value,
  };
  const columnId = document.getElementById('m-column').value;

  let res;
  if (editing.id) {
    res = await apiFetch('/tasks/' + editing.id, { method: 'PUT', body: JSON.stringify(body) });
    if (res.ok && columnId !== editing.columnId) {
      const target = board.columns.find((c) => c.id === columnId);
      res = await apiFetch(`/tasks/${editing.id}/move`, {
        method: 'PUT',
        body: JSON.stringify({ columnId, position: target.tasks.length }),
      });
    }
  } else {
    res = await apiFetch('/tasks', {
      method: 'POST',
      body: JSON.stringify({ ...body, projectId, columnId }),
    });
  }
  if (!res.ok) { msg.textContent = res.data.message || 'Could not save the task'; return; }

  closeModal();
  showToast('Saved');
  loadBoard();
}

async function deleteTask() {
  if (!confirm('Delete this task?')) return;
  const { ok, data } = await apiFetch('/tasks/' + editing.id, { method: 'DELETE' });
  if (!ok) { document.getElementById('m-msg').textContent = data.message || 'Could not delete'; return; }
  closeModal();
  showToast('Task deleted');
  loadBoard();
}

// ---------- Comments ----------
async function loadComments() {
  const list = document.getElementById('comment-list');
  const { ok, data } = await apiFetch(`/tasks/${editing.id}/comments`);
  if (!ok) { list.innerHTML = `<p class="msg">${esc(data.message)}</p>`; return; }

  const me = getUser();
  list.innerHTML = data.length
    ? data.map((c) => {
        const a = c.author || { name: 'Deleted user', _id: '' };
        const canDelete = String(a._id) === String(me.id) || isOwner();
        return `
          <div class="comment">
            ${avatar(a.name, 'avatar-sm')}
            <div class="comment-body">
              <strong>${esc(a.name)}</strong> <span class="muted">${timeAgo(c.createdAt)}</span>
              <p>${esc(c.text)}</p>
            </div>
            ${canDelete ? `<button class="link-btn" onclick="deleteComment('${c._id}')">Delete</button>` : ''}
          </div>`;
      }).join('')
    : '<p class="muted" style="margin-bottom:10px">No comments yet.</p>';
}

async function addComment() {
  const input = document.getElementById('comment-input');
  const text = input.value.trim();
  if (!text) return;
  const { ok, data } = await apiFetch(`/tasks/${editing.id}/comments`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  });
  if (!ok) { showToast(data.message || 'Could not comment'); return; }
  input.value = '';
  await loadComments();
  loadBoard();
}

async function deleteComment(commentId) {
  if (!confirm('Delete this comment?')) return;
  const { ok, data } = await apiFetch('/tasks/comments/' + commentId, { method: 'DELETE' });
  if (!ok) { showToast(data.message || 'Could not delete'); return; }
  await loadComments();
  loadBoard();
}

// ---------- Columns (owner) ----------
async function addColumn() {
  const input = document.getElementById('new-col');
  const title = input.value.trim();
  if (!title) return;
  const { ok, data } = await apiFetch(`/projects/${projectId}/columns`, {
    method: 'POST',
    body: JSON.stringify({ title }),
  });
  if (!ok) { showToast(data.message || 'Could not add the column'); return; }
  loadBoard();
}

async function renameColumn(id) {
  const col = board.columns.find((c) => c.id === id);
  const title = prompt('Rename column:', col.title);
  if (!title || !title.trim() || title.trim() === col.title) return;
  const { ok, data } = await apiFetch(`/projects/${projectId}/columns/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ title: title.trim() }),
  });
  if (!ok) showToast(data.message || 'Could not rename');
  loadBoard();
}

async function deleteColumn(id) {
  if (!confirm('Delete this column?')) return;
  const { ok, data } = await apiFetch(`/projects/${projectId}/columns/${id}`, { method: 'DELETE' });
  if (!ok) { showToast(data.message || 'Could not delete the column'); return; }
  showToast('Column deleted');
  loadBoard();
}

// ---------- Members ----------
function toggleMembers() {
  membersOpen = !membersOpen;
  renderMembers();
}

function renderMembers() {
  const box = document.getElementById('members-panel');
  box.classList.toggle('hidden', !membersOpen);
  if (!membersOpen) return;

  const list = board.members.map((m) => `
    <div class="member">
      ${avatar(m.name)}
      <div class="member-info"><strong>${esc(m.name)}</strong><span class="muted">${esc(m.email)}</span></div>
      <span class="badge">${m.role}</span>
      ${isOwner() && m.role !== 'owner' ? `<button class="link-btn" onclick="removeMember('${m.id}')">Remove</button>` : ''}
    </div>`).join('');

  box.innerHTML = `
    <h3 style="margin-bottom:8px">Members</h3>
    ${list}
    ${isOwner() ? `
      <div class="invite">
        <input type="email" id="invite-email" placeholder="Invite by email (they must be registered)"
               onkeydown="if (event.key === 'Enter') inviteMember()" />
        <button class="btn btn-sm" onclick="inviteMember()">Invite</button>
      </div>
      <p class="msg" id="invite-msg" style="margin:8px 0 0"></p>` : ''}`;
}

async function inviteMember() {
  const email = document.getElementById('invite-email').value.trim();
  const msg = document.getElementById('invite-msg');
  msg.textContent = '';
  if (!email) return;
  const { ok, data } = await apiFetch(`/projects/${projectId}/members`, {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
  if (!ok) { msg.textContent = data.message || 'Could not invite'; return; }
  showToast('Member added');
  loadBoard();
}

async function removeMember(userId) {
  if (!confirm('Remove this member from the project?')) return;
  const { ok, data } = await apiFetch(`/projects/${projectId}/members/${userId}`, { method: 'DELETE' });
  if (!ok) { showToast(data.message || 'Could not remove'); return; }
  showToast('Member removed');
  loadBoard();
}

// ---------- Delete project (owner) ----------
async function deleteProject() {
  if (!confirm('Delete this project and all its tasks? This cannot be undone.')) return;
  const { ok, data } = await apiFetch('/projects/' + projectId, { method: 'DELETE' });
  if (!ok) { showToast(data.message || 'Could not delete'); return; }
  window.location.href = 'index.html';
}

// ---------- Start, and refresh the board every 10 seconds ----------
if (requireLogin()) {
  loadBoard();
  setInterval(() => {
    const busy = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement && document.activeElement.tagName);
    const modalOpen = !document.getElementById('modal').classList.contains('hidden');
    if (!document.hidden && !modalOpen && !dragged && !busy) loadBoard();
  }, 10000);
}
