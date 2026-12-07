// Where a browser check writes its screenshots (6 Dec 2026 housekeeping). Checks run with no folder argument used to
// write into the folder they were started from: an "undefined/" folder, loose PNGs and *-uat/ folders at the repo root.
// Now the order is: the folder given on the command line, else $UAT_SHOTS_DIR/<check>, else the system temp folder.
const os = require('node:os'),
  path = require('node:path'),
  fs = require('node:fs');

function shotDir(check, given = process.argv[2]) {
  const dir = given ? path.resolve(given) : path.join(process.env.UAT_SHOTS_DIR || path.join(os.tmpdir(), 'prima-uat'), check);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

module.exports = { shotDir };
