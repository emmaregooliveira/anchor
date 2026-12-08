import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handler } from './lib/api.js';

const project = fileURLToPath(new URL('.', import.meta.url));
const publicFiles = new Set(['/index.html', '/style.css', '/app.js']);
const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8'
};

const server = http.createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path.startsWith('/api/')) return handler(req, res);

    const pathname = path === '/' ? '/index.html' : path;
    
    if (!publicFiles.has(pathname)) {
        res.writeHead(404);
        return res.end('Not found');
    }
    try {
        let content;
        try {
            content = await readFile(resolve(project, '.' + pathname));
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
            content = await readFile(resolve(project, 'public', '.' + pathname));
        }
        res.writeHead(200, {
            'Content-Type': types[extname(pathname)],
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff'
        });
        res.end(content);
    } catch {
        res.writeHead(404);
        res.end('Not found');
    }
});

const port = Number(process.env.PORT || 3000);
server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log('Anchor listening on http://localhost:' + port);
});
