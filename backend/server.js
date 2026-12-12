const express = require('express');
const dbStore = require('./db-store.cjs');
const securityMiddleware = require('./security-middleware.cjs');

const server = express();
const port = process.env.PORT || 3001;

// CORS headers for all origins (Web browsers, Render Cloud, Android APK, Electron Windows PC)
server.use((req, res, next) => {
    const origin = req.headers.origin || '*';
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Access-Control-Allow-Credentials', 'true');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, X-Spoko-Auth, Authorization');
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

// Root & Health Check Endpoints (For Render monitoring, pinging, and diagnostic verification)
server.get(['/', '/health'], async (req, res) => {
    let database;
    try {
        database = await dbStore.getHealthStats();
    } catch (e) {
        database = {
            engine: dbStore.useMongo ? 'mongodb-atlas' : dbStore.usePostgres ? 'postgresql' : 'json-file',
            status: 'error: ' + e.message,
            totalUsers: 0
        };
    }

    res.json({
        status: 'online',
        service: 'Spoko Academy Portal Cloud API',
        uptime: Math.floor(process.uptime()),
        database,
        timestamp: new Date().toISOString()
    });
});

// JSON body parser with generous limit (50MB) for exam imports, attachments, and base64 avatars
server.use(express.json({ limit: '50mb' }));
server.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Custom security, assessment proctoring, and geo-fencing middleware
server.use(securityMiddleware);

// Helper for json-server compatible filtering, sorting, and pagination
function applyQueryFilters(items, query) {
    let result = [...items];

    const reserved = new Set(['_sort', '_order', '_limit', '_page', '_start', '_end', 'q']);
    for (const [key, rawVal] of Object.entries(query)) {
        if (reserved.has(key) || rawVal === undefined) continue;
        const expectedValues = Array.isArray(rawVal) ? rawVal.map(String) : [String(rawVal)];

        result = result.filter((item) => {
            const val = key.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), item);
            if (val === undefined || val === null) return false;
            return expectedValues.includes(String(val));
        });
    }

    if (query.q) {
        const needle = String(query.q).toLowerCase();
        result = result.filter((item) => JSON.stringify(item).toLowerCase().includes(needle));
    }

    if (query._sort) {
        const sortFields = String(query._sort).split(',');
        const sortOrders = String(query._order || 'asc').split(',');
        result.sort((a, b) => {
            for (let i = 0; i < sortFields.length; i++) {
                const field = sortFields[i].trim();
                const dir = (sortOrders[i] || 'asc').trim().toLowerCase() === 'desc' ? -1 : 1;
                const va = a?.[field];
                const vb = b?.[field];
                if (va === vb) continue;
                if (va === undefined || va === null) return 1;
                if (vb === undefined || vb === null) return -1;
                return va > vb ? dir : -dir;
            }
            return 0;
        });
    }

    if (query._limit !== undefined) {
        const limit = Math.max(0, parseInt(query._limit, 10) || 0);
        const page = Math.max(1, parseInt(query._page, 10) || 1);
        const start = query._start !== undefined ? Math.max(0, parseInt(query._start, 10) || 0) : (page - 1) * limit;
        result = result.slice(start, start + limit);
    }

    return result;
}

// RESTful CRUD routes (json-server compatible, backed by PostgreSQL or db.json)
server.get('/:collection', async (req, res, next) => {
    try {
        const { collection } = req.params;
        if (collection === 'api') return next();
        const items = await dbStore.getCollection(collection);
        res.json(applyQueryFilters(items, req.query));
    } catch (err) {
        next(err);
    }
});

server.get('/:collection/:id', async (req, res, next) => {
    try {
        const { collection, id } = req.params;
        if (collection === 'api') return next();
        const item = await dbStore.getById(collection, id);
        if (!item) return res.status(404).json({});
        res.json(item);
    } catch (err) {
        next(err);
    }
});

server.post('/:collection', async (req, res, next) => {
    try {
        const { collection } = req.params;
        if (collection === 'api') return next();
        const created = await dbStore.createItem(collection, req.body || {});
        res.status(201).json(created);
    } catch (err) {
        next(err);
    }
});

server.put('/:collection/:id', async (req, res, next) => {
    try {
        const { collection, id } = req.params;
        if (collection === 'api') return next();
        const updated = await dbStore.replaceItem(collection, id, req.body || {});
        res.json(updated);
    } catch (err) {
        next(err);
    }
});

server.patch('/:collection/:id', async (req, res, next) => {
    try {
        const { collection, id } = req.params;
        if (collection === 'api') return next();
        const updated = await dbStore.patchItem(collection, id, req.body || {});
        if (!updated) return res.status(404).json({});
        res.json(updated);
    } catch (err) {
        next(err);
    }
});

server.delete('/:collection/:id', async (req, res, next) => {
    try {
        const { collection, id } = req.params;
        if (collection === 'api') return next();
        const deleted = await dbStore.deleteItem(collection, id);
        if (!deleted) return res.status(404).json({});
        res.json({});
    } catch (err) {
        next(err);
    }
});

// Graceful error handler
server.use((err, req, res, next) => {
    console.error('[SERVER ERROR]', err);
    if (!res.headersSent) {
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
});

process.on('uncaughtException', (err) => {
    console.error('[UNCAUGHT EXCEPTION]', err);
});

process.on('unhandledRejection', (reason) => {
    console.error('[UNHANDLED REJECTION]', reason);
});

dbStore
    .initDb()
    .then(() => {
        server.listen(port, '0.0.0.0', () => {
            console.log(`=======================================================`);
            console.log(`  SPOKO ACADEMY PORTAL BACKEND IS READY FOR PRODUCTION `);
            console.log(`=======================================================`);
            console.log(` • Port:         ${port}`);
            console.log(` • Host:         0.0.0.0`);
            console.log(` • Database:     ${dbStore.useMongo ? 'MongoDB Atlas (MONGODB_URI)' : dbStore.usePostgres ? 'PostgreSQL (DATABASE_URL)' : 'Local db.json'}`);
            console.log(` • Health Check: http://0.0.0.0:${port}/health`);
            console.log(`=======================================================`);
        });
    })
    .catch((err) => {
        console.error('[STARTUP ERROR] Failed to initialize database:', err);
        process.exit(1);
    });
