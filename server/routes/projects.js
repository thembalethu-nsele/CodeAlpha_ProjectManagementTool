const express = require('express');
const Project = require('../models/Project');
const ProjectMember = require('../models/ProjectMember');
const Column = require('../models/Column');
const Task = require('../models/Task');
const Comment = require('../models/Comment');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { getMembership } = require('../utils/access');
const notify = require('../utils/notify');

const router = express.Router();

async function requireMember(req, res) {
  const m = await getMembership(req.params.id, req.user._id);
  if (!m) {
    res.status(404).json({ message: 'Project not found' });
    return null;
  }
  return m;
}

async function requireOwner(req, res) {
  const m = await requireMember(req, res);
  if (!m) return null;
  if (m.role !== 'owner') {
    res.status(403).json({ message: 'Only the project owner can do this' });
    return null;
  }
  return m;
}

async function renumberColumns(projectId) {
  const cols = await Column.find({ project: projectId }).sort({ position: 1 });
  await Promise.all(cols.map((c, i) => { c.position = i; return c.save(); }));
}

// GET /api/projects  (my projects, with progress numbers)
router.get('/', protect, async (req, res) => {
  try {
    const memberships = await ProjectMember.find({ user: req.user._id }).populate('project');
    const list = [];
    for (const m of memberships) {
      if (!m.project) continue;
      const [members, tasks, lastColumn] = await Promise.all([
        ProjectMember.countDocuments({ project: m.project._id }),
        Task.countDocuments({ project: m.project._id }),
        Column.findOne({ project: m.project._id }).sort({ position: -1 }),
      ]);
      const done = lastColumn ? await Task.countDocuments({ column: lastColumn._id }) : 0;
      list.push({
        id: m.project._id,
        name: m.project.name,
        description: m.project.description,
        role: m.role,
        members,
        tasks,
        done,
        createdAt: m.project.createdAt,
      });
    }
    list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json(list);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/projects  (create project)
router.post('/', protect, async (req, res) => {
  try {
    const name = (req.body.name || '').trim();
    if (!name) return res.status(400).json({ message: 'Project name is required' });
    if (name.length > 60) return res.status(400).json({ message: 'Project name is too long' });

    const project = await Project.create({
      name,
      description: (req.body.description || '').trim().slice(0, 300),
      owner: req.user._id,
    });
    await ProjectMember.create({ project: project._id, user: req.user._id, role: 'owner' });
    await Column.insertMany(
      ['To Do', 'In Progress', 'Done'].map((title, i) => ({
        project: project._id,
        title,
        position: i,
      }))
    );
    res.status(201).json({ id: project._id, name: project.name });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// GET /api/projects/:id/board  (project, members, columns and tasks in one go)
router.get('/:id/board', protect, async (req, res) => {
  try {
    const membership = await requireMember(req, res);
    if (!membership) return;
    const id = req.params.id;

    const [project, memberDocs, columns, tasks] = await Promise.all([
      Project.findById(id),
      ProjectMember.find({ project: id }).populate('user', 'name email'),
      Column.find({ project: id }).sort({ position: 1 }),
      Task.find({ project: id }).sort({ position: 1 }).populate('assignee', 'name').lean(),
    ]);

    const counts = await Comment.aggregate([
      { $match: { task: { $in: tasks.map((t) => t._id) } } },
      { $group: { _id: '$task', n: { $sum: 1 } } },
    ]);
    const countMap = new Map(counts.map((c) => [String(c._id), c.n]));

    res.json({
      project: {
        id: project._id,
        name: project.name,
        description: project.description,
        owner: project.owner,
      },
      role: membership.role,
      members: memberDocs
        .filter((m) => m.user)
        .map((m) => ({
          id: m.user._id,
          name: m.user.name,
          email: m.user.email,
          role: m.role,
        })),
      columns: columns.map((c) => ({
        id: c._id,
        title: c.title,
        position: c.position,
        tasks: tasks
          .filter((t) => String(t.column) === String(c._id))
          .map((t) => ({ ...t, commentCount: countMap.get(String(t._id)) || 0 })),
      })),
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// DELETE /api/projects/:id  (owner only)
router.delete('/:id', protect, async (req, res) => {
  try {
    if (!(await requireOwner(req, res))) return;
    const id = req.params.id;
    const tasks = await Task.find({ project: id }).select('_id');
    await Comment.deleteMany({ task: { $in: tasks.map((t) => t._id) } });
    await Promise.all([
      Task.deleteMany({ project: id }),
      Column.deleteMany({ project: id }),
      ProjectMember.deleteMany({ project: id }),
      Notification.deleteMany({ project: id }),
      Project.findByIdAndDelete(id),
    ]);
    res.json({ message: 'Project deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/projects/:id/members  (invite by email, owner only)
router.post('/:id/members', protect, async (req, res) => {
  try {
    if (!(await requireOwner(req, res))) return;
    const email = (req.body.email || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ message: 'Enter an email address' });

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({ message: 'No registered user with that email' });
    }
    if (await ProjectMember.exists({ project: req.params.id, user: user._id })) {
      return res.status(400).json({ message: 'That user is already a member' });
    }
    await ProjectMember.create({ project: req.params.id, user: user._id, role: 'member' });

    const project = await Project.findById(req.params.id);
    await notify(user._id, `${req.user.name} added you to the project "${project.name}"`, project._id);
    res.status(201).json({ id: user._id, name: user.name, email: user.email, role: 'member' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// DELETE /api/projects/:id/members/:userId  (remove a member, owner only)
router.delete('/:id/members/:userId', protect, async (req, res) => {
  try {
    if (!(await requireOwner(req, res))) return;
    const member = await ProjectMember.findOne({ project: req.params.id, user: req.params.userId });
    if (!member) return res.status(404).json({ message: 'Member not found' });
    if (member.role === 'owner') {
      return res.status(400).json({ message: 'The owner cannot be removed' });
    }
    await Task.updateMany(
      { project: req.params.id, assignee: member.user },
      { assignee: null }
    );
    await member.deleteOne();

    const project = await Project.findById(req.params.id);
    await notify(member.user, `You were removed from the project "${project.name}"`, project._id);
    res.json({ message: 'Member removed' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/projects/:id/columns  (owner only)
router.post('/:id/columns', protect, async (req, res) => {
  try {
    if (!(await requireOwner(req, res))) return;
    const title = (req.body.title || '').trim();
    if (!title) return res.status(400).json({ message: 'Column title is required' });
    const position = await Column.countDocuments({ project: req.params.id });
    const column = await Column.create({ project: req.params.id, title, position });
    res.status(201).json({ id: column._id, title: column.title, position, tasks: [] });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// PUT /api/projects/:id/columns/:columnId  (rename, owner only)
router.put('/:id/columns/:columnId', protect, async (req, res) => {
  try {
    if (!(await requireOwner(req, res))) return;
    const title = (req.body.title || '').trim();
    if (!title) return res.status(400).json({ message: 'Column title is required' });
    const column = await Column.findOneAndUpdate(
      { _id: req.params.columnId, project: req.params.id },
      { title },
      { new: true, runValidators: true }
    );
    if (!column) return res.status(404).json({ message: 'Column not found' });
    res.json({ id: column._id, title: column.title });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// DELETE /api/projects/:id/columns/:columnId  (owner only, column must be empty)
router.delete('/:id/columns/:columnId', protect, async (req, res) => {
  try {
    if (!(await requireOwner(req, res))) return;
    const column = await Column.findOne({ _id: req.params.columnId, project: req.params.id });
    if (!column) return res.status(404).json({ message: 'Column not found' });
    if (await Task.exists({ column: column._id })) {
      return res.status(400).json({ message: 'Move or delete the tasks in this column first' });
    }
    await column.deleteOne();
    await renumberColumns(req.params.id);
    res.json({ message: 'Column deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
