const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');
const { MongoClient, ServerApiVersion } = require('mongodb');

// Load .env from backend/ or project root if not already set in environment
function loadEnvFiles() {
    const candidates = [
        path.join(__dirname, '.env'),
        path.join(__dirname, '..', '.env'),
    ];
    for (const envPath of candidates) {
        if (!fs.existsSync(envPath)) continue;
        const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const eqIdx = trimmed.indexOf('=');
            if (eqIdx === -1) continue;
            const key = trimmed.slice(0, eqIdx).trim();
            let val = trimmed.slice(eqIdx + 1).trim();
            if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                val = val.slice(1, -1);
            }
            if (process.env[key] === undefined) {
                process.env[key] = val;
            }
        }
    }
}
loadEnvFiles();

const dbPath =
    process.env.DB_PATH ||
    (fs.existsSync(path.join(__dirname, 'db.json'))
        ? path.join(__dirname, 'db.json')
        : path.join(__dirname, '..', 'db.json'));

const DEFAULT_COLLECTIONS = [
    'users',
    'exams',
    'questions',
    'results',
    'attendance',
    'schedules',
    'requests',
    'announcements',
    'sessions',
    'security_logs',
    'assessment_attempts',
    'attendance_records',
    'location_settings',
    'departments',
    'leave_requests',
    'leave_balances',
    'audit_logs',
    'question_import_batches',
];

const useMongo = Boolean(process.env.MONGODB_URI);
const usePostgres = !useMongo && Boolean(process.env.DATABASE_URL);
let pool = null;
let mongoClient = null;
let mongoDb = null;
let initialized = false;

function extractDbNameFromUri(uri) {
    if (!uri) return null;
    try {
        const afterHost = uri.split('@').pop() || '';
        const slashIdx = afterHost.indexOf('/');
        if (slashIdx === -1) return null;
        const dbPart = afterHost.slice(slashIdx + 1).split('?')[0].trim();
        return dbPart || null;
    } catch {
        return null;
    }
}

async function getMongoDb() {
    if (!useMongo) return null;
    if (!mongoClient) {
        mongoClient = new MongoClient(process.env.MONGODB_URI, {
            serverApi: {
                version: ServerApiVersion.v1,
                strict: true,
                deprecationErrors: true,
            },
            maxPoolSize: 10,
            serverSelectionTimeoutMS: 10000,
        });
        await mongoClient.connect();
        const dbName = process.env.MONGODB_DB_NAME || extractDbNameFromUri(process.env.MONGODB_URI) || 'spoko_portal';
        mongoDb = mongoClient.db(dbName);
    }
    return mongoDb;
}

function stripMongoId(doc) {
    if (!doc || typeof doc !== 'object') return doc;
    const { _id, ...rest } = doc;
    return rest;
}

function buildIdFilter(id) {
    const strId = String(id);
    const numId = Number(strId);
    if (strId.trim() !== '' && !Number.isNaN(numId) && String(numId) === strId) {
        return { $or: [{ id: strId }, { id: numId }] };
    }
    return { id: strId };
}

function getPool() {
    if (!usePostgres) return null;
    if (!pool) {
        const needsSsl =
            process.env.NODE_ENV === 'production' ||
            process.env.PGSSLMODE === 'require' ||
            (process.env.DATABASE_URL && !process.env.DATABASE_URL.includes('localhost') && !process.env.DATABASE_URL.includes('127.0.0.1'));

        pool = new Pool({
            connectionString: process.env.DATABASE_URL,
            ssl: needsSsl ? { rejectUnauthorized: false } : false,
            max: 10,
            idleTimeoutMillis: 30000,
            connectionTimeoutMillis: 10000,
        });

        pool.on('error', (err) => {
            console.error('[POSTGRES POOL ERROR]', err);
        });
    }
    return pool;
}

function readJsonFile() {
    try {
        if (!fs.existsSync(dbPath)) return {};
        return JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    } catch (err) {
        console.error('[JSON DB READ ERROR]', err);
        return {};
    }
}

function writeJsonFile(data) {
    try {
        fs.writeFileSync(dbPath, JSON.stringify(data, null, 2), 'utf8');
        return true;
    } catch (err) {
        console.error('[JSON DB WRITE ERROR]', err);
        return false;
    }
}

function generateId() {
    return crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

async function initDb() {
    if (initialized) return;
    if (!useMongo && !usePostgres) {
        initialized = true;
        console.log(`[DB] Using local JSON file store: ${dbPath}`);
        return;
    }

    if (useMongo) {
        const db = await getMongoDb();
        await db.command({ ping: 1 });

        const existingCols = await db.listCollections().toArray();
        const existingNames = new Set(existingCols.map((c) => c.name));

        let totalDocs = 0;
        for (const col of DEFAULT_COLLECTIONS) {
            if (existingNames.has(col)) {
                totalDocs += await db.collection(col).countDocuments();
            }
        }

        if (totalDocs === 0) {
            const seedData = readJsonFile();
            let inserted = 0;
            for (const [collection, items] of Object.entries(seedData)) {
                if (!Array.isArray(items) || items.length === 0) continue;
                const docs = items
                    .filter((item) => item && typeof item === 'object')
                    .map((item) => {
                        const id = item.id !== undefined && item.id !== null ? item.id : generateId();
                        return { ...item, id };
                    });
                if (docs.length > 0) {
                    await db.collection(collection).insertMany(docs);
                    inserted += docs.length;
                }
            }
            console.log(`[DB] MongoDB Atlas (${db.databaseName}) initialized and auto-seeded ${inserted} records from ${path.basename(dbPath)}`);
        } else {
            console.log(`[DB] Connected to MongoDB Atlas (${db.databaseName}, ${totalDocs} existing records)`);
        }

        initialized = true;
        return;
    }

    const pgPool = getPool();
    await pgPool.query(`
        CREATE TABLE IF NOT EXISTS spoko_collections (
            collection TEXT NOT NULL,
            id TEXT NOT NULL,
            data JSONB NOT NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            PRIMARY KEY (collection, id)
        );
    `);
    await pgPool.query(`
        CREATE INDEX IF NOT EXISTS idx_spoko_collections_col ON spoko_collections (collection);
    `);

    const countRes = await pgPool.query('SELECT COUNT(*)::int AS cnt FROM spoko_collections');
    const rowCount = countRes.rows[0]?.cnt || 0;

    if (rowCount === 0) {
        const seedData = readJsonFile();
        const client = await pgPool.connect();
        try {
            await client.query('BEGIN');
            let inserted = 0;
            for (const [collection, items] of Object.entries(seedData)) {
                if (!Array.isArray(items)) continue;
                for (const item of items) {
                    if (!item || typeof item !== 'object') continue;
                    const id = item.id !== undefined && item.id !== null ? String(item.id) : generateId();
                    const record = { ...item, id: item.id !== undefined ? item.id : id };
                    await client.query(
                        `INSERT INTO spoko_collections (collection, id, data)
                         VALUES ($1, $2, $3::jsonb)
                         ON CONFLICT (collection, id) DO NOTHING`,
                        [collection, id, JSON.stringify(record)]
                    );
                    inserted++;
                }
            }
            await client.query('COMMIT');
            console.log(`[DB] PostgreSQL initialized and auto-seeded ${inserted} records from ${path.basename(dbPath)}`);
        } catch (err) {
            await client.query('ROLLBACK');
            console.error('[DB] Auto-seed failed:', err);
            throw err;
        } finally {
            client.release();
        }
    } else {
        console.log(`[DB] Connected to PostgreSQL (${rowCount} existing records)`);
    }

    initialized = true;
}

async function getAllCollections() {
    const data = {};
    for (const col of DEFAULT_COLLECTIONS) {
        data[col] = [];
    }

    if (useMongo) {
        await initDb();
        const db = await getMongoDb();
        const cols = await db.listCollections().toArray();
        const colNames = new Set([...DEFAULT_COLLECTIONS, ...cols.map((c) => c.name)]);
        await Promise.all(
            Array.from(colNames).map(async (col) => {
                data[col] = await db.collection(col).find({}, { projection: { _id: 0 } }).toArray();
            })
        );
        return data;
    }

    if (!usePostgres) {
        const raw = readJsonFile();
        return { ...data, ...raw };
    }

    await initDb();
    const res = await getPool().query(
        'SELECT collection, data FROM spoko_collections ORDER BY created_at ASC, id ASC'
    );
    for (const row of res.rows) {
        if (!data[row.collection]) data[row.collection] = [];
        data[row.collection].push(row.data);
    }
    return data;
}

async function saveAllCollections(data) {
    if (useMongo) {
        await initDb();
        const db = await getMongoDb();
        try {
            for (const [collection, items] of Object.entries(data)) {
                if (!Array.isArray(items)) continue;
                const col = db.collection(collection);
                await col.deleteMany({});
                const docs = items
                    .filter((item) => item && typeof item === 'object')
                    .map((item) => {
                        const id = item.id !== undefined && item.id !== null ? item.id : generateId();
                        return { ...item, id };
                    });
                if (docs.length > 0) {
                    await col.insertMany(docs);
                }
            }
            return true;
        } catch (err) {
            console.error('[MONGODB SAVE ERROR]', err);
            return false;
        }
    }

    if (!usePostgres) {
        return writeJsonFile(data);
    }

    await initDb();
    const client = await getPool().connect();
    try {
        await client.query('BEGIN');
        await client.query('DELETE FROM spoko_collections');
        for (const [collection, items] of Object.entries(data)) {
            if (!Array.isArray(items)) continue;
            for (const item of items) {
                if (!item || typeof item !== 'object') continue;
                const id = item.id !== undefined && item.id !== null ? String(item.id) : generateId();
                const record = { ...item, id: item.id !== undefined ? item.id : id };
                await client.query(
                    `INSERT INTO spoko_collections (collection, id, data, updated_at)
                     VALUES ($1, $2, $3::jsonb, NOW())
                     ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
                    [collection, id, JSON.stringify(record)]
                );
            }
        }
        await client.query('COMMIT');
        return true;
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('[POSTGRES SAVE ERROR]', err);
        return false;
    } finally {
        client.release();
    }
}

async function getCollection(collection) {
    if (useMongo) {
        await initDb();
        const db = await getMongoDb();
        return await db.collection(collection).find({}, { projection: { _id: 0 } }).toArray();
    }

    if (!usePostgres) {
        const raw = readJsonFile();
        return Array.isArray(raw[collection]) ? raw[collection] : [];
    }

    await initDb();
    const res = await getPool().query(
        'SELECT data FROM spoko_collections WHERE collection = $1 ORDER BY created_at ASC, id ASC',
        [collection]
    );
    return res.rows.map((r) => r.data);
}

async function getById(collection, id) {
    const strId = String(id);
    if (useMongo) {
        await initDb();
        const db = await getMongoDb();
        const doc = await db.collection(collection).findOne(buildIdFilter(id), { projection: { _id: 0 } });
        return doc || null;
    }

    if (!usePostgres) {
        const items = await getCollection(collection);
        return items.find((item) => String(item.id) === strId) || null;
    }

    await initDb();
    const res = await getPool().query(
        'SELECT data FROM spoko_collections WHERE collection = $1 AND id = $2',
        [collection, strId]
    );
    return res.rows[0]?.data || null;
}

async function createItem(collection, body) {
    const id = body.id !== undefined && body.id !== null && String(body.id).trim() !== '' ? body.id : generateId();
    const record = { ...body, id };

    if (useMongo) {
        await initDb();
        const db = await getMongoDb();
        await db.collection(collection).insertOne({ ...record });
        return stripMongoId(record);
    }

    if (!usePostgres) {
        const raw = readJsonFile();
        if (!Array.isArray(raw[collection])) raw[collection] = [];
        raw[collection].push(record);
        writeJsonFile(raw);
        return record;
    }

    await initDb();
    await getPool().query(
        `INSERT INTO spoko_collections (collection, id, data, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW())
         ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
        [collection, String(id), JSON.stringify(record)]
    );
    return record;
}

async function replaceItem(collection, id, body) {
    const strId = String(id);
    const existing = await getById(collection, strId);
    const preservedId = existing ? existing.id : id;
    const record = { ...body, id: preservedId };

    if (useMongo) {
        await initDb();
        const db = await getMongoDb();
        await db.collection(collection).replaceOne(buildIdFilter(strId), { ...record }, { upsert: true });
        return stripMongoId(record);
    }

    if (!usePostgres) {
        const raw = readJsonFile();
        if (!Array.isArray(raw[collection])) raw[collection] = [];
        const idx = raw[collection].findIndex((item) => String(item.id) === strId);
        if (idx >= 0) {
            raw[collection][idx] = record;
        } else {
            raw[collection].push(record);
        }
        writeJsonFile(raw);
        return record;
    }

    await initDb();
    await getPool().query(
        `INSERT INTO spoko_collections (collection, id, data, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW())
         ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
        [collection, strId, JSON.stringify(record)]
    );
    return record;
}

async function patchItem(collection, id, body) {
    const strId = String(id);
    const existing = await getById(collection, strId);
    if (!existing) return null;

    const updated = { ...existing, ...body, id: existing.id };

    if (useMongo) {
        await initDb();
        const db = await getMongoDb();
        await db.collection(collection).replaceOne(buildIdFilter(strId), { ...updated }, { upsert: true });
        return stripMongoId(updated);
    }

    if (!usePostgres) {
        const raw = readJsonFile();
        const items = Array.isArray(raw[collection]) ? raw[collection] : [];
        const idx = items.findIndex((item) => String(item.id) === strId);
        if (idx >= 0) {
            items[idx] = updated;
            raw[collection] = items;
            writeJsonFile(raw);
        }
        return updated;
    }

    await initDb();
    await getPool().query(
        `UPDATE spoko_collections SET data = $3::jsonb, updated_at = NOW()
         WHERE collection = $1 AND id = $2`,
        [collection, strId, JSON.stringify(updated)]
    );
    return updated;
}

async function deleteItem(collection, id) {
    const strId = String(id);
    if (useMongo) {
        await initDb();
        const db = await getMongoDb();
        const res = await db.collection(collection).deleteOne(buildIdFilter(id));
        return res.deletedCount > 0;
    }

    if (!usePostgres) {
        const raw = readJsonFile();
        if (!Array.isArray(raw[collection])) return false;
        const before = raw[collection].length;
        raw[collection] = raw[collection].filter((item) => String(item.id) !== strId);
        if (raw[collection].length === before) return false;
        writeJsonFile(raw);
        return true;
    }

    await initDb();
    const res = await getPool().query(
        'DELETE FROM spoko_collections WHERE collection = $1 AND id = $2',
        [collection, strId]
    );
    return res.rowCount > 0;
}

async function getHealthStats() {
    if (useMongo) {
        await initDb();
        const db = await getMongoDb();
        const totalUsers = await db.collection('users').countDocuments();
        return {
            engine: 'mongodb-atlas',
            status: 'connected',
            database: db.databaseName,
            totalUsers,
        };
    }

    if (!usePostgres) {
        const raw = readJsonFile();
        return {
            engine: 'json-file',
            status: 'connected',
            path: path.basename(dbPath),
            totalUsers: Array.isArray(raw.users) ? raw.users.length : 0,
        };
    }

    await initDb();
    const res = await getPool().query(
        "SELECT COUNT(*)::int AS total_users FROM spoko_collections WHERE collection = 'users'"
    );
    return {
        engine: 'postgresql',
        status: 'connected',
        totalUsers: res.rows[0]?.total_users || 0,
    };
}

module.exports = {
    DEFAULT_COLLECTIONS,
    useMongo,
    usePostgres,
    initDb,
    getAllCollections,
    saveAllCollections,
    getCollection,
    getById,
    createItem,
    replaceItem,
    patchItem,
    deleteItem,
    getHealthStats,
};
