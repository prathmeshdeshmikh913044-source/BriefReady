const crypto = require('node:crypto');
function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}
function str(value, max, label = 'Text') {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    fail(400, label + ' is empty or too long.');
  return value;
}
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');
const id = () => crypto.randomUUID();
module.exports = { fail, str, hash, token, id };
