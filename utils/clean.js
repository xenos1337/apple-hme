const fs = require('fs');
const path = require('path');

fs.rmSync(path.join(__dirname, '..', 'build'), {
  recursive: true,
  force: true,
  maxRetries: 5,
  retryDelay: 200,
});
