let ioInstance;

function setIO(io) {
  ioInstance = io;
}

function publishApplicationUpdate({ applicationId, studentId, status, message }) {
  if (!ioInstance) return;
  const payload = {
    applicationId: Number(applicationId),
    status,
    message,
    updatedAt: new Date().toISOString()
  };

  ioInstance.to(`user:${studentId}`).emit('application:updated', payload);
  for (const role of ['verifier', 'approver', 'finance', 'admin']) {
    ioInstance.to(`role:${role}`).emit('application:updated', payload);
  }
}

module.exports = { setIO, publishApplicationUpdate };
