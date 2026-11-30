function notFound(req, res) {
  res.status(404).json({ error: 'The requested resource was not found.' });
}

function errorHandler(error, req, res, next) { // eslint-disable-line no-unused-vars
  console.error(error);
  if (error.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'File is too large. Maximum allowed size is 5 MB.' });
  }
  if (error.message === 'UNSUPPORTED_FILE_TYPE') {
    return res.status(415).json({ error: 'Unsupported file type. Upload a PDF, JPG, JPEG or PNG file.' });
  }
  const isDevelopment = process.env.NODE_ENV !== 'production';
  res.status(error.status || 500).json({
    error: error.status || isDevelopment ? error.message : 'Something went wrong. Please try again.'
  });
}

module.exports = { notFound, errorHandler };
