import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

let instance;
let initializing;

export function getStore() {
    if (instance) return Promise.resolve(instance);
    if (!initializing) {
        initializing = initialize().catch((error) => {
            initializing = null;
            throw error;
        });
    }
    return initializing;
}

async function initialize() {
    if (process.env.MONGODB_URI) {
        const { MongoClient } = await import('mongodb');
        const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
        await client.connect();
        const collection = client.db(process.env.MONGODB_DB || 'anchor').collection('records');
        await collection.createIndex({ owner: 1, kind: 1, id: 1 }, { unique: true });
        const projection = { _id: 0, owner: 0, kind: 0 };

        instance = {
            mode: 'MongoDB Atlas',
            async list(owner, kind) {
                return collection.find({ owner, kind }, { projection }).toArray();
            },
            async get(owner, kind, id) {
                return collection.findOne({ owner, kind, id }, { projection });
            },
            async put(owner, kind, record) {
                await collection.replaceOne({ owner, kind, id: record.id },
                    { owner, kind, ...record }, { upsert: true });
                return record;
            },
            async remove(owner, kind, id) {
                return (await collection.deleteOne({ owner, kind, id })).deletedCount > 0;
            },
            async clear(owner) {
                return (await collection.deleteMany({ owner })).deletedCount;
            }
        };
    } else {
        if (process.env.VERCEL) throw new Error('Cloud database configuration required.');
        const { DatabaseSync } = await import('node:sqlite');
        const path = process.env.SQLITE_PATH || fileURLToPath(new URL('../data/anchor.db', import.meta.url));
        if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
        const db = new DatabaseSync(path);
        db.exec(`CREATE TABLE IF NOT EXISTS records (
            owner TEXT NOT NULL,
            kind TEXT NOT NULL,
            id TEXT NOT NULL,
            json TEXT NOT NULL,
            PRIMARY KEY (owner, kind, id)
        )`);

        instance = {
            mode: 'Local SQLite',
            async list(owner, kind) {
                return db.prepare('SELECT json FROM records WHERE owner=? AND kind=?')
                    .all(owner, kind).map((row) => JSON.parse(row.json));
            },
            async get(owner, kind, id) {
                const row = db.prepare('SELECT json FROM records WHERE owner=? AND kind=? AND id=?')
                    .get(owner, kind, id);
                return row ? JSON.parse(row.json) : null;
            },
            async put(owner, kind, record) {
                db.prepare(`INSERT INTO records (owner, kind, id, json) VALUES (?, ?, ?, ?)
                    ON CONFLICT(owner, kind, id) DO UPDATE SET json=excluded.json`)
                    .run(owner, kind, record.id, JSON.stringify(record));
                return record;
            },
            async remove(owner, kind, id) {
                return db.prepare('DELETE FROM records WHERE owner=? AND kind=? AND id=?')
                    .run(owner, kind, id).changes > 0;
            },
            async clear(owner) {
                return Number(db.prepare('DELETE FROM records WHERE owner=?').run(owner).changes);
            }
        };
    }
    return instance;
}
