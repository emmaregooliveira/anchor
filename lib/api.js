import { randomUUID } from 'node:crypto';
import { getStore } from './store.js';

const kinds = ['tasks', 'checkins', 'journal', 'profiles'];
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

function str(value, label, max, required = false) {
    value = value ?? '';
    if (typeof value !== 'string') throw fail(label + ' must be text.');
    value = value.trim();
    if (required && !value) throw fail(label + ' is required.');
    if (value.length > max) throw fail(label + ' is too long.');
    return value;
}

function date(value, label, required = false) {
    if (!value && !required) return '';
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
        throw fail(label + ' must be a valid date.');
    }
    return value;
}

function score(value, label) {
    if (!Number.isInteger(value) || value < 1 || value > 5) {
        throw fail(label + ' must be 1–5.');
    }
    return value;
}

function choice(value, choices, label) {
    if (!choices.includes(value)) throw fail('Invalid ' + label + '.');
    return value;
}

function validateSteps(value) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 20) {
        throw fail('Use at most 20 small steps.');
    }
    return value.map((step) => {
        if (!step || typeof step !== 'object' || typeof step.done !== 'boolean') {
            throw fail('Invalid task step.');
        }
        return { text: str(step.text, 'Step', 200, true), done: step.done };
    });
}

function validate(kind, body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw fail('Provide a record.');
    }
    if (kind === 'tasks') {
        return {
            title: str(body.title, 'Title', 120, true),
            description: str(body.description, 'Notes', 1500),
            nextAction: str(body.nextAction, 'Next action', 200),
            due: date(body.due, 'Due date'),
            category: choice(body.category || 'Academic',
                ['School', 'Academic', 'Personal', 'Work', 'Well-being'], 'category'),
            effort: score(body.effort, 'Effort'),
            priority: choice(body.priority || 'Normal', ['Low', 'Normal', 'High'], 'priority'),
            status: choice(body.status || 'Open', ['Open', 'Done'], 'status'),
            steps: validateSteps(body.steps)
        };
    }
    if (kind === 'checkins') {
        const sleep = body.sleep === null || body.sleep === '' || body.sleep === undefined
            ? null : Number(body.sleep);
        if (sleep !== null && (!Number.isFinite(sleep) || sleep < 0 || sleep > 24)) {
            throw fail('Sleep must be between 0 and 24 hours.');
        }
        return {
            date: date(body.date, 'Date', true),
            energy: score(body.energy, 'Energy'),
            mood: choice(body.mood || 'Not specified',
                ['Low', 'Flat', 'Okay', 'Good', 'Great', 'Not specified'], 'mood'),
            sleep,
            note: str(body.note, 'Note', 1500)
        };
    }
    if (kind === 'profiles') {
        const age = body.age === '' || body.age === undefined ? null : body.age;
        if (age !== null && (!Number.isInteger(age) || age < 1 || age > 120)) {
            throw fail('Age must be a whole number between 1 and 120.');
        }
        const photo = str(body.photo, 'Picture', 200000);
        if (photo && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo)) {
            throw fail('Invalid profile picture.');
        }
        return {
            name: str(body.name, 'Name', 80),
            age,
            school: str(body.school, 'School', 120),
            program: str(body.program, 'Program', 120),
            background: str(body.background, 'Background', 500),
            bio: str(body.bio, 'About me', 1000),
            photo
        };
    }
    return {
        date: date(body.date, 'Date', true),
        title: str(body.title, 'Title', 120, true),
        prompt: str(body.prompt, 'Writing prompt', 200),
        body: str(body.body, 'Reflection', 4000, true)
    };
}

async function readBody(req) {
    if (req.body !== undefined) {
        try {
            const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
            if (Buffer.byteLength(raw) > 300000) throw fail('Request too large.', 413);
            return JSON.parse(raw);
        } catch (error) {
            if (error.status) throw error;
            throw fail('Invalid JSON.');
        }
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += Buffer.byteLength(chunk);
        if (size > 300000) throw fail('Request too large.', 413);
        chunks.push(Buffer.from(chunk));
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
        throw fail('Invalid JSON.');
    }
}

function send(res, status, payload) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(payload));
}

export async function handler(req, res) {
    try {
        const owner = req.headers['x-demo-session'];
        if (typeof owner !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(owner)) {
            throw fail('A browser session is required.', 401);
        }
        const url = new URL(req.url, 'http://localhost');
        const [, api, kind, id, ...extra] = url.pathname.split('/');
        if (api !== 'api' || extra.length) throw fail('Not found.', 404);
        const store = await getStore();
        const method = req.method;

        if (kind === 'health' && !id && method === 'GET') {
            return send(res, 200, { database: store.mode });
        }
        if (kind === 'records' && !id && method === 'DELETE') {
            const deleted = await store.clear(owner);
            return send(res, 200, { deleted });
        }
        if (!kinds.includes(kind)) throw fail('Not found.', 404);
        if (kind === 'profiles' && id && id !== 'profile') throw fail('Not found.', 404);

        if (method === 'GET') {
            if (!id) return send(res, 200, await store.list(owner, kind));
            const row = await store.get(owner, kind, id);
            if (!row) throw fail('Record not found.', 404);
            return send(res, 200, row);
        }
        if (method === 'DELETE' && id) {
            if (!await store.remove(owner, kind, id)) throw fail('Record not found.', 404);
            return send(res, 200, { deleted: true });
        }
        if ((method === 'POST' && !id) || (method === 'PUT' && id)) {
            const input = await readBody(req);
            const data = validate(kind, input);
            const now = new Date().toISOString();
            const recordId = kind === 'checkins' ? data.date :
                kind === 'profiles' ? 'profile' : (id || randomUUID());

            if (id && kind === 'checkins' && id !== data.date) {
                throw fail('Check-in date cannot be changed.');
            }
            const old = await store.get(owner, kind, recordId);
            if (method === 'PUT' && !old) throw fail('Record not found.', 404);
            // Older clients and existing records need not have the new fields.
            if (kind === 'tasks' && input.steps === undefined && old?.steps) data.steps = old.steps;
            if (kind === 'journal' && input.prompt === undefined && old?.prompt) data.prompt = old.prompt;

            const record = { ...data, id: recordId, createdAt: old?.createdAt || now, updatedAt: now };
            if (kind === 'tasks') {
                record.completedAt = data.status === 'Done' ? (old?.completedAt || now) : null;
            }
            await store.put(owner, kind, record);
            return send(res, old ? 200 : 201, record);
        }
        throw fail('Unsupported operation.', 405);
    } catch (error) {
        if (!error.status) console.error(error.message);
        send(res, error.status || 503, {
            error: error.status ? error.message : 'The database is unavailable. Please try again.'
        });
    }
}
