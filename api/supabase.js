const { Readable } = require('stream');

const ALLOWED_PATH_PREFIXES = ['/rest/v1/', '/storage/v1/'];
const SUPABASE_HOST_RE = /^[a-z0-9-]+\.supabase\.co$/i;

module.exports = async function handler(req, res) {
    try {
        const reqUrl = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
        const targetPath = reqUrl.searchParams.get('path') || '';

        if (!ALLOWED_PATH_PREFIXES.some((prefix) => targetPath.startsWith(prefix))) {
            res.status(400).json({ error: 'Invalid or disallowed Supabase path' });
            return;
        }

        let supabaseHost = (reqUrl.searchParams.get('host') || '').trim();
        if (!supabaseHost && process.env.SUPABASE_URL) {
            try {
                supabaseHost = new URL(process.env.SUPABASE_URL).hostname;
            } catch (e) {}
        }

        if (!SUPABASE_HOST_RE.test(supabaseHost)) {
            res.status(400).json({ error: 'Invalid Supabase host' });
            return;
        }

        const upstreamUrl = `https://${supabaseHost}${targetPath}`;

        const forwardHeaders = {};
        const headerAllowList = [
            'apikey',
            'authorization',
            'content-type',
            'prefer',
            'x-upsert',
            'range',
            'cache-control',
            'accept'
        ];
        for (const h of headerAllowList) {
            if (req.headers[h]) {
                forwardHeaders[h] = req.headers[h];
            }
        }

        const fetchOptions = {
            method: req.method,
            headers: forwardHeaders
        };

        if (req.method !== 'GET' && req.method !== 'HEAD') {
            const chunks = [];
            for await (const chunk of req) {
                chunks.push(chunk);
            }
            if (chunks.length > 0) {
                fetchOptions.body = Buffer.concat(chunks);
            }
        }

        const upstreamRes = await fetch(upstreamUrl, fetchOptions);

        res.status(upstreamRes.status);
        const passResponseHeaders = [
            'content-type',
            'content-length',
            'content-range',
            'accept-ranges',
            'cache-control',
            'etag'
        ];
        for (const h of passResponseHeaders) {
            const val = upstreamRes.headers.get(h);
            if (val) {
                res.setHeader(h, val);
            }
        }

        if (!upstreamRes.body || req.method === 'HEAD') {
            res.end();
            return;
        }

        Readable.fromWeb(upstreamRes.body).pipe(res);
    } catch (err) {
        console.error('[api/supabase] Proxy error:', err);
        if (!res.headersSent) {
            res.status(502).json({ error: err.message || 'Upstream proxy error' });
        } else {
            res.end();
        }
    }
};
