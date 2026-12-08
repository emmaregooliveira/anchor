import { mkdir, copyFile } from 'node:fs/promises';

await mkdir('public', { recursive: true });

for (const name of [
    'index.html',
    'style.css',
    'app.js',
    'favicon.png'
]) {
    try {
        await copyFile(name, 'public/' + name);
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
}