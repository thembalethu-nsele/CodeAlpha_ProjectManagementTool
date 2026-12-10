const mongoose = require('mongoose');
const ProjectMember = require('../models/ProjectMember');

async function getMembership(projectId, userId) {
  if (!mongoose.isValidObjectId(projectId)) return null;
  return ProjectMember.findOne({ project: projectId, user: userId });
}

module.exports = { getMembership };
