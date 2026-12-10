require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const mongoose = require('mongoose');
const connectDB = require('./config/db');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../client')));

const projectsRouter = require('./routes/projects');
const tasksRouter = require('./routes/tasks');

// Used by debug.html to check what the running server contains
app.get('/api/health', (req, res) => {
  const has = (router, p, m) => router.stack.some((l) => l.route && l.route.path === p && l.route.methods[m]);
  res.json({
    ok: true,
    database: mongoose.connection.readyState === 1 ? 'connected' : 'NOT connected',
    serverFolder: __dirname,
    hasDeadlinesRoute: has(tasksRouter, '/mine/due', 'get'),
    hasInviteRoute: has(projectsRouter, '/:id/members', 'post'),
    hasBoardRoute: has(projectsRouter, '/:id/board', 'get'),
  });
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/projects', projectsRouter);
app.use('/api/tasks', tasksRouter);
app.use('/api/notifications', require('./routes/notifications'));

const PORT = process.env.PORT || 5000;
connectDB().then(() => {
  app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
});
