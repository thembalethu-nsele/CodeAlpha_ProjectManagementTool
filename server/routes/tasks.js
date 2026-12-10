const express = require('express');
const mongoose = require('mongoose');
const Task = require('../models/Task');
const Column = require('../models/Column');
const Comment = require('../models/Comment');
const Project = require('../models/Project');
const ProjectMember = require('../models/ProjectMember');
const { protect } = require('../middleware/auth');
const { getMembership } = require('../utils/access');
const notify = require('../utils/notify');

const router = express.Router();
const priorities = ['low', 'medium', 'high'];

// Finds a task and checks that the current user belongs to its project
async function loadTask(req, res) {
  const id = req.params.id;
  if (!mongoose.isValidObjectId(id)) {
    res.status(404).json({ message: 'Task not found' });
    return null;
  }
  const task = await Task.findById(id);
  if (!task) {
    res.status(404).json({ message: 'Task not found' });
    return null;
  }
  const membership = await getMembership(task.project, req.user._id);
  if (!membership) {
    res.status(404).json({ message: 'Task not found' });
    return null;
  }
  return { task, membership };
}

// Returns a Date, null (no date) or undefined (invalid date)
function parseDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d) ? undefined : d;
}

async function isProjectMember(projectId, userId) {
  return (
    mongoose.isValidObjectId(userId) &&
    !!(await ProjectMember.exists({ project: projectId, user: userId }))
  );
}

async function renumberColumnTasks(columnId) {
  const list = await Task.find({ column: columnId }).sort({ position: 1 });
  await Promise.all(list.map((t, i) => { t.position = i; return t.save(); }));
}

// GET /api/tasks/mine/due  (my open tasks that have a due date)
router.get('/mine/due', protect, async (req, res) => {
  try {
    const memberships = await ProjectMember.find({ user: req.user._id }).select('project');
    const projectIds = memberships.map((m) => m.project);

    const columns = await Column.find({ project: { $in: projectIds } }).sort({ position: 1 });
    const lastColumn = new Map();
    columns.forEach((c) => lastColumn.set(String(c.project), String(c._id)));

    const tasks = await Task.find({
      assignee: req.user._id,
      project: { $in: projectIds },
      dueDate: { $ne: null },
    })
      .sort({ dueDate: 1 })
      .populate('project', 'name')
      .populate('column', 'title');

    const open = tasks
      .filter((t) => t.project && t.column && String(t.column._id) !== lastColumn.get(String(t.project._id)))
      .map((t) => ({
        id: t._id,
        title: t.title,
        dueDate: t.dueDate,
        priority: t.priority,
        projectId: t.project._id,
        projectName: t.project.name,
        column: t.column.title,
      }));
    res.json(open);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/tasks  (create a task)
router.post('/', protect, async (req, res) => {
  try {
    const { projectId, columnId } = req.body;
    const membership = await getMembership(projectId, req.user._id);
    if (!membership) return res.status(404).json({ message: 'Project not found' });

    const title = (req.body.title || '').trim();
    if (!title) return res.status(400).json({ message: 'Task title is required' });
    if (!mongoose.isValidObjectId(columnId)) {
      return res.status(400).json({ message: 'Choose a column' });
    }
    const column = await Column.findOne({ _id: columnId, project: projectId });
    if (!column) return res.status(400).json({ message: 'Column not found' });

    const priority = req.body.priority || 'medium';
    if (!priorities.includes(priority)) {
      return res.status(400).json({ message: 'Invalid priority' });
    }
    const dueDate = parseDate(req.body.dueDate);
    if (dueDate === undefined) return res.status(400).json({ message: 'Invalid due date' });

    let assignee = null;
    if (req.body.assignee) {
      if (!(await isProjectMember(projectId, req.body.assignee))) {
        return res.status(400).json({ message: 'You can only assign tasks to project members' });
      }
      assignee = req.body.assignee;
    }

    const position = await Task.countDocuments({ column: columnId });
    const task = await Task.create({
      project: projectId,
      column: columnId,
      title,
      description: (req.body.description || '').trim().slice(0, 1000),
      dueDate,
      priority,
      position,
      assignee,
      createdBy: req.user._id,
    });

    if (assignee && String(assignee) !== String(req.user._id)) {
      const project = await Project.findById(projectId);
      await notify(assignee, `${req.user.name} assigned you "${title}" in ${project.name}`, projectId, task._id);
    }
    await task.populate('assignee', 'name');
    res.status(201).json(task);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// DELETE /api/tasks/comments/:commentId  (comment author or project owner)
router.delete('/comments/:commentId', protect, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.commentId)) {
      return res.status(404).json({ message: 'Comment not found' });
    }
    const comment = await Comment.findById(req.params.commentId);
    if (!comment) return res.status(404).json({ message: 'Comment not found' });

    const task = await Task.findById(comment.task);
    const membership = task && (await getMembership(task.project, req.user._id));
    if (!membership) return res.status(404).json({ message: 'Comment not found' });

    const mine = String(comment.author) === String(req.user._id);
    if (!mine && membership.role !== 'owner') {
      return res.status(403).json({ message: 'You cannot delete this comment' });
    }
    await comment.deleteOne();
    res.json({ message: 'Comment deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PUT /api/tasks/:id  (edit and assign)
router.put('/:id', protect, async (req, res) => {
  try {
    const found = await loadTask(req, res);
    if (!found) return;
    const { task } = found;

    if (req.body.title !== undefined) {
      const title = String(req.body.title).trim();
      if (!title) return res.status(400).json({ message: 'Task title is required' });
      task.title = title;
    }
    if (req.body.description !== undefined) {
      task.description = String(req.body.description).trim().slice(0, 1000);
    }
    if (req.body.priority !== undefined) {
      if (!priorities.includes(req.body.priority)) {
        return res.status(400).json({ message: 'Invalid priority' });
      }
      task.priority = req.body.priority;
    }
    if ('dueDate' in req.body) {
      const dueDate = parseDate(req.body.dueDate);
      if (dueDate === undefined) return res.status(400).json({ message: 'Invalid due date' });
      task.dueDate = dueDate;
    }

    let newAssignee = null;
    if ('assignee' in req.body) {
      const a = req.body.assignee || null;
      if (a && !(await isProjectMember(task.project, a))) {
        return res.status(400).json({ message: 'You can only assign tasks to project members' });
      }
      if (String(a || '') !== String(task.assignee || '')) newAssignee = a;
      task.assignee = a;
    }

    await task.save();

    if (newAssignee && String(newAssignee) !== String(req.user._id)) {
      const project = await Project.findById(task.project);
      await notify(newAssignee, `${req.user.name} assigned you "${task.title}" in ${project.name}`, task.project, task._id);
    }
    await task.populate('assignee', 'name');
    res.json(task);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// PUT /api/tasks/:id/move  (move to a column and a position in it)
router.put('/:id/move', protect, async (req, res) => {
  try {
    const found = await loadTask(req, res);
    if (!found) return;
    const { task } = found;

    if (!mongoose.isValidObjectId(req.body.columnId)) {
      return res.status(400).json({ message: 'Choose a column' });
    }
    const column = await Column.findOne({ _id: req.body.columnId, project: task.project });
    if (!column) return res.status(400).json({ message: 'Column not found' });

    const sourceColumn = String(task.column);
    const others = await Task.find({ column: column._id, _id: { $ne: task._id } }).sort({ position: 1 });
    const index = Math.max(0, Math.min(parseInt(req.body.position, 10) || 0, others.length));

    task.column = column._id;
    others.splice(index, 0, task);
    await Promise.all(others.map((t, i) => { t.position = i; return t.save(); }));

    if (sourceColumn !== String(column._id)) {
      await renumberColumnTasks(sourceColumn);
      if (task.assignee && String(task.assignee) !== String(req.user._id)) {
        await notify(task.assignee, `${req.user.name} moved "${task.title}" to ${column.title}`, task.project, task._id);
      }
    }
    res.json({ message: 'Task moved' });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// DELETE /api/tasks/:id  (task creator or project owner)
router.delete('/:id', protect, async (req, res) => {
  try {
    const found = await loadTask(req, res);
    if (!found) return;
    const { task, membership } = found;

    const creator = String(task.createdBy) === String(req.user._id);
    if (!creator && membership.role !== 'owner') {
      return res.status(403).json({ message: 'Only the task creator or the project owner can delete this task' });
    }
    await Comment.deleteMany({ task: task._id });
    const columnId = task.column;
    await task.deleteOne();
    await renumberColumnTasks(columnId);
    res.json({ message: 'Task deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/tasks/:id/comments
router.get('/:id/comments', protect, async (req, res) => {
  try {
    const found = await loadTask(req, res);
    if (!found) return;
    const comments = await Comment.find({ task: found.task._id })
      .sort({ createdAt: 1 })
      .populate('author', 'name');
    res.json(comments);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/tasks/:id/comments
router.post('/:id/comments', protect, async (req, res) => {
  try {
    const found = await loadTask(req, res);
    if (!found) return;
    const { task } = found;

    const text = (req.body.text || '').trim();
    if (!text) return res.status(400).json({ message: 'Comment cannot be empty' });
    if (text.length > 300) {
      return res.status(400).json({ message: 'Comment is too long (max 300 characters)' });
    }
    const comment = await Comment.create({ task: task._id, author: req.user._id, text });
    await comment.populate('author', 'name');

    const people = new Set([String(task.assignee || ''), String(task.createdBy)]);
    people.delete('');
    people.delete(String(req.user._id));
    for (const userId of people) {
      await notify(userId, `${req.user.name} commented on "${task.title}"`, task.project, task._id);
    }
    res.status(201).json(comment);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

module.exports = router;
