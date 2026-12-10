const Notification = require('../models/Notification');

module.exports = async function notify(userId, message, projectId, taskId) {
  try {
    await Notification.create({
      user: userId,
      message,
      project: projectId,
      task: taskId || undefined,
    });
  } catch (err) {
    console.error('Notification failed:', err.message);
  }
};
