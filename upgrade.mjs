import {
    existsSync,
    mkdirSync,
    copyFileSync,
    cpSync,
    readFileSync
} from 'node:fs';

import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('.', import.meta.url));
const target = resolve(process.argv[2] || '');

if (process.argv.length < 3 || target === resolve(source)) {
    throw new Error('Provide the path to your existing Anchor project.');
}

if (
    !existsSync(join(target, 'package.json')) ||
    !existsSync(join(target, 'server.js'))
) {
    throw new Error('This is not an Anchor project. Check the folder path.');
}

const pkg = JSON.parse(
    readFileSync(join(target, 'package.json'), 'utf8')
);

if (pkg.name !== 'anchor-planner') {
    throw new Error('This is not an Anchor project.');
}

const files = [
    'index.html',
    'style.css',
    'app.js',
    'server.js',
    'package.json',
    'build.js',
    'lib/api.js',
    'lib/store.js',
    'api/[...path].js',
    'vercel.json',
    '.env.example',
    '.gitignore',
    'README.md',
    'test/api.test.js',
    'test/frontend.test.js',
    'test/features.test.js',
    'test/browser-manual-test.py'
];

const frontend = new Set([
    'index.html',
    'style.css',
    'app.js'
]);

const flat =
    existsSync(join(target, 'app.js')) ||
    !existsSync(join(target, 'public', 'app.js'));

const destinations = files.map((file) => ({
    file,
    relative: frontend.has(file) && !flat
        ? 'public/' + file
        : file
}));

// Verify all source files before modifying anything.

for (const { file } of destinations) {
    if (!existsSync(join(source, file))) {
        throw new Error('Update is missing ' + file);
    }
}

const backup = join(
    dirname(target),
    'anchor-backup-' + Date.now()
);

mkdirSync(backup);

for (const { relative } of destinations) {
    const old = join(target, relative);

    if (existsSync(old)) {
        mkdirSync(dirname(join(backup, relative)), {
            recursive: true
        });

        copyFileSync(old, join(backup, relative));
    }
}

if (existsSync(join(target, 'data'))) {
    cpSync(
        join(target, 'data'),
        join(backup, 'data'),
        {
            recursive: true,
            errorOnExist: true
        }
    );
}

if (existsSync(join(target, '.env'))) {
    copyFileSync(
        join(target, '.env'),
        join(backup, '.env')
    );
}

for (const { file, relative } of destinations) {
    const destination = join(target, relative);

    mkdirSync(dirname(destination), {
        recursive: true
    });

    copyFileSync(join(source, file), destination);
}

console.log(
    'Your existing records and settings were preserved.'
);

console.log('Backup: ' + backup);

console.log('Reopen your files, then run npm start.');