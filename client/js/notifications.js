async function loadNotifications() {
  const box = document.getElementById('list');
  const { ok, data } = await apiFetch('/notifications');
  if (!ok) { box.innerHTML = `<p class="msg">${esc(data.message)}</p>`; return; }

  box.innerHTML = data.items.length
    ? data.items.map((n) => `
        <a class="card notif ${n.isRead ? 'read' : 'unread'}" href="#"
           onclick="openNotification('${n._id}', '${n.project || ''}'); return false;">
          <span class="dot"></span>
          <div>
            <div>${esc(n.message)}</div>
            <span class="muted">${timeAgo(n.createdAt)}</span>
          </div>
        </a>`).join('')
    : '<div class="card empty">No notifications yet. You will see updates here when you are added to projects, assigned tasks, or someone comments.</div>';
}

async function openNotification(id, projectId) {
  await apiFetch(`/notifications/${id}/read`, { method: 'PUT' });
  window.location.href = projectId ? 'board.html?id=' + projectId : 'notifications.html';
}

async function readAll() {
  await apiFetch('/notifications/read-all', { method: 'PUT' });
  loadNotifications();
  loadBadge();
}

if (requireLogin()) loadNotifications();
