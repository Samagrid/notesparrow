// Builds dist/ink-test.apk from the ink prototype, using only the Android SDK and a JDK.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const here = import.meta.dirname;
const ink = join(here, '../ink');
const out = join(here, 'dist');
const work = join(out, 'work');
const exe = process.platform === 'win32' ? '.exe' : '';

const firstThatExists = (what, places) => {
  const found = places.find((p) => p && existsSync(p));
  if (!found) throw new Error(`${what} not found. Looked in: ${places.filter(Boolean).join(', ')}`);
  return found;
};
const newest = (dir, pattern) => {
  const names = readdirSync(dir).filter((n) => pattern.test(n));
  names.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  if (!names.length) throw new Error(`Nothing usable in ${dir}`);
  return join(dir, names.at(-1));
};
const run = (file, ...args) => execFileSync(file, args, { cwd: work, stdio: ['ignore', 'inherit', 'inherit'] });

const sdk = firstThatExists('Android SDK', [
  process.env.ANDROID_HOME, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android/Sdk'),
]);
const jdk = join(firstThatExists('JDK 17 or later', [
  'C:/Program Files/Android/Android Studio/jbr', process.env.JAVA_HOME,
]), 'bin');
const tools = newest(join(sdk, 'build-tools'), /^\d+\.\d+\.\d+$/);
const android = join(newest(join(sdk, 'platforms'), /^android-\d+$/), 'android.jar');
const tool = (name) => join(jdk, name + exe);

rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'classes'), { recursive: true });

execFileSync(process.execPath, [join(ink, 'node_modules/vite/bin/vite.js'), 'build'], { cwd: ink, stdio: 'inherit' });
cpSync(join(ink, 'dist'), join(work, 'assets'), { recursive: true });

const src = join(here, 'src/com/samagrid/notesparrow/inktest');
run(tool('javac'), '-source', '11', '-target', '11', '-Xlint:-options', '-cp', android, '-d', 'classes',
  ...readdirSync(src).map((f) => join(src, f)));
run(tool('jar'), 'cf', 'classes.jar', '-C', 'classes', '.');
run(tool('java'), '-cp', join(tools, 'lib/d8.jar'), 'com.android.tools.r8.D8',
  '--min-api', '29', '--lib', android, '--output', '.', 'classes.jar');
run(join(tools, `aapt2${exe}`), 'link', '-o', 'app.zip', '-I', android,
  '--manifest', join(here, 'AndroidManifest.xml'));
// Not aapt2's own -A option: on Windows it puts backslashes in the names of files in subfolders.
run(tool('jar'), 'uf', 'app.zip', 'classes.dex', 'assets');
run(join(tools, `zipalign${exe}`), '-f', '4', 'app.zip', 'aligned.apk');

// A throwaway key for this test app only. Keeping it lets a new build install over the last one.
const key = join(out, 'test-key.jks');
if (!existsSync(key)) {
  run(tool('keytool'), '-genkeypair', '-keystore', key, '-storepass', 'ink-test', '-alias', 'test',
    '-keyalg', 'RSA', '-dname', 'CN=NoteSparrow ink test', '-validity', '3650');
}
const apk = join(out, 'ink-test.apk');
run(tool('java'), '-jar', join(tools, 'lib/apksigner.jar'), 'sign',
  '--ks', key, '--ks-pass', 'pass:ink-test', '--v4-signing-enabled', 'false', '--out', apk, 'aligned.apk');
rmSync(work, { recursive: true, force: true });
console.log(`\nBuilt ${apk}`);
