const crypto = require('crypto');
const { Readable } = require('stream');

const BOOK_EXTENSIONS = new Set(['epub', 'pdf', 'mobi', 'azw', 'azw3']);

let cachedToken = null;
let cachedTokenExpiresAt = 0;

function getServiceAccount() {
    const raw = (process.env.GDRIVE_SERVICE_ACCOUNT_JSON || '').trim();
    const folderId = (process.env.GDRIVE_FOLDER_ID || '').trim();
    if (!raw || !folderId) return null;

    try {
        const parsed = JSON.parse(raw);
        if (!parsed.client_email || !parsed.private_key) return null;
        return {
            folderId,
            clientEmail: parsed.client_email,
            privateKey: parsed.private_key.replace(/\\n/g, '\n'),
            tokenUri: parsed.token_uri || 'https://oauth2.googleapis.com/token'
        };
    } catch (err) {
        console.error('[api/gdrive] Invalid GDRIVE_SERVICE_ACCOUNT_JSON:', err);
        return null;
    }
}

function base64UrlEncode(input) {
    return Buffer.from(input)
        .toString('base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
}

async function getAccessToken(sa) {
    const now = Math.floor(Date.now() / 1000);
    if (cachedToken && now < cachedTokenExpiresAt - 60) {
        return cachedToken;
    }

    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claimSet = base64UrlEncode(JSON.stringify({
        iss: sa.clientEmail,
        scope: 'https://www.googleapis.com/auth/drive.readonly',
        aud: sa.tokenUri,
        exp: now + 3600,
        iat: now
    }));

    const signingInput = `${header}.${claimSet}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    const signature = signer.sign(sa.privateKey)
        .toString('base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');

    const assertion = `${signingInput}.${signature}`;

    const tokenRes = await fetch(sa.tokenUri, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion
        })
    });

    if (!tokenRes.ok) {
        const txt = await tokenRes.text();
        throw new Error(`Google OAuth token error (${tokenRes.status}): ${txt}`);
    }

    const tokenData = await tokenRes.json();
    cachedToken = tokenData.access_token;
    cachedTokenExpiresAt = now + (tokenData.expires_in || 3600);
    return cachedToken;
}

function parseBookFilename(filename) {
    const withoutExt = String(filename || 'Untitled')
        .replace(/\.[^/.]+$/, '')
        .replace(/[_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const parts = withoutExt.split(/\s+-\s+/);
    if (parts.length >= 2) {
        return {
            title: parts.slice(0, -1).join(' - ').trim() || withoutExt,
            author: parts[parts.length - 1].trim() || 'Unknown Author'
        };
    }

    return {
        title: withoutExt || 'Untitled',
        author: 'Unknown Author'
    };
}

module.exports = async function handler(req, res) {
    try {
        const reqUrl = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
        const action = reqUrl.searchParams.get('action') || 'list';
        const sa = getServiceAccount();

        if (action === 'status') {
            res.status(200).json({ configured: Boolean(sa) });
            return;
        }

        if (!sa) {
            res.status(503).json({
                error: 'Google Drive is not configured. Set GDRIVE_FOLDER_ID and GDRIVE_SERVICE_ACCOUNT_JSON in Vercel.'
            });
            return;
        }

        const token = await getAccessToken(sa);

        if (action === 'list') {
            const q = `'${sa.folderId.replace(/'/g, "\\'")}' in parents and trashed = false`;
            const params = new URLSearchParams({
                q,
                pageSize: '200',
                orderBy: 'createdTime desc',
                fields: 'files(id,name,mimeType,size,createdTime,modifiedTime)'
            });

            const listRes = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
                headers: { Authorization: `Bearer ${token}` }
            });

            if (!listRes.ok) {
                const txt = await listRes.text();
                res.status(listRes.status).json({ error: `Drive list failed: ${txt}` });
                return;
            }

            const data = await listRes.json();
            const books = (data.files || [])
                .filter((file) => {
                    const ext = String(file.name || '').split('.').pop().toLowerCase();
                    return BOOK_EXTENSIONS.has(ext);
                })
                .map((file) => {
                    const ext = String(file.name || '').split('.').pop().toLowerCase();
                    const { title, author } = parseBookFilename(file.name);
                    return {
                        id: `gdrive_${file.id}`,
                        gdrive_file_id: file.id,
                        title,
                        author,
                        description: '',
                        file_url: `/api/gdrive?action=download&fileId=${encodeURIComponent(file.id)}`,
                        file_name: file.name,
                        file_size: Number(file.size || 0),
                        file_type: ext,
                        cover_url: '',
                        created_at: file.createdTime || file.modifiedTime || new Date().toISOString()
                    };
                });

            res.setHeader('Cache-Control', 'no-store');
            res.status(200).json({ books });
            return;
        }

        if (action === 'download') {
            const fileId = (reqUrl.searchParams.get('fileId') || '').trim();
            if (!/^[a-zA-Z0-9_-]+$/.test(fileId)) {
                res.status(400).json({ error: 'Invalid fileId' });
                return;
            }

            // Verify file belongs to the configured Drive folder
            const metaRes = await fetch(
                `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,parents,trashed`,
                { headers: { Authorization: `Bearer ${token}` } }
            );
            if (!metaRes.ok) {
                res.status(metaRes.status).json({ error: 'File not found in Google Drive' });
                return;
            }
            const meta = await metaRes.json();
            if (meta.trashed || !Array.isArray(meta.parents) || !meta.parents.includes(sa.folderId)) {
                res.status(403).json({ error: 'File is outside the shared bookshelf folder' });
                return;
            }

            const mediaRes = await fetch(
                `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
                { headers: { Authorization: `Bearer ${token}` } }
            );
            if (!mediaRes.ok || !mediaRes.body) {
                res.status(mediaRes.status || 502).json({ error: 'Failed to stream file from Google Drive' });
                return;
            }

            res.status(200);
            res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
            if (meta.size) res.setHeader('Content-Length', String(meta.size));
            res.setHeader('Cache-Control', 'public, max-age=86400');

            Readable.fromWeb(mediaRes.body).pipe(res);
            return;
        }

        res.status(400).json({ error: 'Unsupported action' });
    } catch (err) {
        console.error('[api/gdrive] Error:', err);
        if (!res.headersSent) {
            res.status(500).json({ error: err.message || 'Google Drive proxy error' });
        } else {
            res.end();
        }
    }
};
