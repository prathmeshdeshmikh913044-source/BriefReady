const fs = require('node:fs');
const path = require('node:path');

const envPath = path.join(__dirname, '.env');
let content = fs.existsSync(envPath)
  ? fs.readFileSync(envPath, 'utf8')
  : fs.readFileSync(path.join(__dirname, '.env.example'), 'utf8');

for (const [name, value] of [
  ['GEMINI_MODEL', 'gemini-3.5-flash-lite'],
  ['GEMINI_FALLBACK_MODEL', 'gemini-3.1-flash-lite']
]) {
  const line = new RegExp('^\\s*' + name + '=.*$', 'gm');
  content = line.test(content)
    ? content.replace(line, name + '=' + value)
    : content.trimEnd() + '\n' + name + '=' + value + '\n';
}
fs.writeFileSync(envPath, content);
console.log('Fast Gemini models configured. Restart with npm.cmd start.');
