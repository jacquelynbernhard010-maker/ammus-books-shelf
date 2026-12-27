/**
 * Ammu's Bookshelf - Storage Engine (Supabase Cloud Sync + Safe Local-First IndexedDB Cache)
 * Supports remote book uploads via Supabase, offline caching in IndexedDB,
 * reading progress sync, favorites, and bookmarks.
 */

class StorageEngine {
    constructor() {
        this.dbName = 'CozyNookDB';
        this.dbVersion = 3;
        this.db = null;
        this.lastSyncError = null;
        this._pendingDownloads = new Map();
        this._driveConfigured = null;
    }

    async isDriveConfigured() {
        if (this._driveConfigured !== null) return this._driveConfigured;
        if (!this._shouldUseProxy()) {
            this._driveConfigured = false;
            return false;
        }
        try {
            const res = await fetch('/api/gdrive?action=status', { cache: 'no-store' });
            if (!res.ok) {
                this._driveConfigured = false;
                return false;
            }
            const data = await res.json();
            this._driveConfigured = Boolean(data && data.configured);
            return this._driveConfigured;
        } catch (e) {
            return false;
        }
    }

    getSupabaseConfig() {
        let url = '';
        let key = '';
        try {
            url = (localStorage.getItem('ammus_supabase_url') || '').trim();
            key = (localStorage.getItem('ammus_supabase_key') || '').trim();
        } catch (e) {}

        if (!url && window.SUPABASE_CONFIG && window.SUPABASE_CONFIG.url) {
            url = String(window.SUPABASE_CONFIG.url).trim();
        }
        if (!key && window.SUPABASE_CONFIG && window.SUPABASE_CONFIG.anonKey) {
            key = String(window.SUPABASE_CONFIG.anonKey).trim();
        }

        url = url.replace(/\/+$/, '');
        return {
            url,
            key,
            isEnabled: Boolean(url && key)
        };
    }

    setSupabaseConfig(url, key) {
        try {
            const cleanUrl = (url || '').trim().replace(/\/+$/, '');
            const cleanKey = (key || '').trim();
            if (cleanUrl && cleanKey) {
                localStorage.setItem('ammus_supabase_url', cleanUrl);
                localStorage.setItem('ammus_supabase_key', cleanKey);
            } else {
                localStorage.removeItem('ammus_supabase_url');
                localStorage.removeItem('ammus_supabase_key');
            }
        } catch (e) {
            console.warn('Could not save Supabase config to localStorage:', e);
        }
    }

    _shouldUseProxy() {
        if (typeof window === 'undefined') return false;
        if (window.Capacitor) return false;
        const proto = window.location.protocol;
        const host = window.location.hostname;
        return (proto === 'https:' || proto === 'http:') && host !== 'localhost' && host !== '127.0.0.1';
    }

    _buildSupabaseEndpoint(baseUrl, pathAndQuery) {
        if (this._shouldUseProxy()) {
            try {
                const parsed = new URL(baseUrl);
                if (/^[a-z0-9-]+\.supabase\.co$/i.test(parsed.hostname)) {
                    return `/api/supabase?host=${encodeURIComponent(parsed.hostname)}&path=${encodeURIComponent(pathAndQuery)}`;
                }
            } catch (e) {}
        }
        return `${baseUrl}${pathAndQuery}`;
    }

    _toProxyAssetUrl(assetUrl) {
        if (!assetUrl || typeof assetUrl !== 'string' || !this._shouldUseProxy()) return assetUrl;
        const m = assetUrl.match(/^https:\/\/([a-z0-9-]+\.supabase\.co)(\/(?:storage|rest)\/v1\/.*)$/i);
        if (!m) return assetUrl;
        return `/api/supabase?host=${encodeURIComponent(m[1])}&path=${encodeURIComponent(m[2])}`;
    }

    _normalizeBookUrls(book) {
        if (!book) return book;
        return Object.assign({}, book, {
            file_url: this._toProxyAssetUrl(book.file_url),
            cover_url: this._toProxyAssetUrl(book.cover_url)
        });
    }

    _normalizeMediaUrls(item) {
        if (!item) return item;
        return Object.assign({}, item, {
            poster_url: this._toProxyAssetUrl(item.poster_url),
            video_url: this._toProxyAssetUrl(item.video_url)
        });
    }

    _supabaseHeaders(extra = {}) {
        const { key } = this.getSupabaseConfig();
        return Object.assign({
            'apikey': key,
            'Authorization': `Bearer ${key}`
        }, extra);
    }

    async testSupabaseConnection(testUrl, testKey) {
        const cleanUrl = (testUrl || '').trim().replace(/\/+$/, '');
        const cleanKey = (testKey || '').trim();
        if (!cleanUrl || !cleanKey) {
            return { ok: false, error: 'Please enter both Supabase URL and Anon Key.' };
        }
        try {
            const endpoint = this._buildSupabaseEndpoint(cleanUrl, '/rest/v1/books?select=id&limit=1');
            const res = await fetch(endpoint, {
                method: 'GET',
                headers: {
                    'apikey': cleanKey,
                    'Authorization': `Bearer ${cleanKey}`
                }
            });
            if (!res.ok) {
                const txt = await res.text();
                return { ok: false, error: `HTTP ${res.status}: ${txt || res.statusText}` };
            }
            return { ok: true };
        } catch (err) {
            return { ok: false, error: err.message || 'Network error' };
        }
    }

    async initIndexedDB() {
        if (this.db) return this.db;

        const openDB = () => {
            return new Promise((resolve, reject) => {
                let isSettled = false;
                const timer = setTimeout(() => {
                    if (!isSettled) {
                        isSettled = true;
                        reject(new Error('IndexedDB open timed out after 4 seconds'));
                    }
                }, 4000);

                const req = indexedDB.open(this.dbName, this.dbVersion);

                req.onupgradeneeded = (e) => {
                    const db = e.target.result;
                    if (!db.objectStoreNames.contains('shelves')) {
                        const shelfStore = db.createObjectStore('shelves', { keyPath: 'id', autoIncrement: true });
                        shelfStore.createIndex('slug', 'slug', { unique: true });
                    }
                    if (!db.objectStoreNames.contains('books')) {
                        const bookStore = db.createObjectStore('books', { keyPath: 'id', autoIncrement: true });
                        bookStore.createIndex('shelf_id', 'shelf_id', { unique: false });
                    }
                    if (!db.objectStoreNames.contains('media')) {
                        db.createObjectStore('media', { keyPath: 'id', autoIncrement: true });
                    }
                };

                req.onblocked = () => {
                    console.warn('CozyNookDB upgrade blocked by an existing open tab.');
                };

                req.onsuccess = async (e) => {
                    if (isSettled) return;
                    isSettled = true;
                    clearTimeout(timer);
                    this.db = e.target.result;
                    this.db.onversionchange = () => {
                        if (this.db) {
                            this.db.close();
                            this.db = null;
                        }
                    };
                    try {
                        await this.seedDefaultDataIfNeeded();
                    } catch (err) {
                        console.warn('Seed error ignored:', err);
                    }
                    resolve(this.db);
                };

                req.onerror = (e) => {
                    if (isSettled) return;
                    isSettled = true;
                    clearTimeout(timer);
                    reject(e.target.error || new Error('IndexedDB open failed'));
                };
            });
        };

        try {
            return await openDB();
        } catch (err) {
            console.warn('Primary IndexedDB initialization failed, starting auto-recovery:', err);
            try {
                await new Promise((resolve) => {
                    const delReq = indexedDB.deleteDatabase(this.dbName);
                    delReq.onsuccess = () => resolve();
                    delReq.onerror = () => resolve();
                    delReq.onblocked = () => resolve();
                });
                return await openDB();
            } catch (recoveryErr) {
                console.error('Self-healing IndexedDB recreation failed:', recoveryErr);
                return null;
            }
        }
    }

    async seedDefaultDataIfNeeded() {
        const shelves = await this.getLocalShelves();
        if (shelves.length === 0) {
            const defaultShelves = [
                { id: 1, name: 'Currently Reading', slug: 'currently-reading', color: '#e07a5f' },
                { id: 2, name: 'Favorites', slug: 'favorites', color: '#81b29a' }
            ];
            for (const s of defaultShelves) {
                await this.saveLocalShelf(s);
            }
        }

        // Only seed the sample book if running in local-only mode (no Supabase) and no books exist
        const { isEnabled } = this.getSupabaseConfig();
        if (!isEnabled) {
            const books = await this.getLocalBooks();
            if (books.length === 0) {
                try {
                    const res = await fetch('assets/sample/the_time_machine.epub');
                    if (res.ok) {
                        const blob = await res.blob();
                        await this.saveLocalBook({
                            title: 'The Time Machine',
                            author: 'H. G. Wells',
                            description: 'An English scientist invents a device that transports him into the distant year 802,701 AD.',
                            file_blob: blob,
                            file_name: 'the_time_machine.epub',
                            file_size: blob.size,
                            file_type: 'epub',
                            cover_url: 'assets/sample/cover_time_machine.png',
                            shelf_id: 1,
                            is_favorite: false,
                            reading_progress: 0,
                            last_cfi: '',
                            bookmarks: [],
                            sort_order: Date.now(),
                            created_at: new Date().toISOString()
                        });
                    }
                } catch (err) {
                    console.warn('Could not seed sample book:', err);
                }
            }
        }
    }

    // --- SHELVES API ---

    async getShelves() {
        return [
            { id: 1, name: 'Currently Reading', slug: 'currently-reading', color: '#e07a5f' },
            { id: 2, name: 'Favorites', slug: 'favorites', color: '#81b29a' }
        ];
    }

    async resetAllLocalData() {
        try {
            if (this.db) {
                this.db.close();
                this.db = null;
            }
            await new Promise((resolve) => {
                const req = indexedDB.deleteDatabase(this.dbName);
                req.onsuccess = () => resolve();
                req.onerror = () => resolve();
                req.onblocked = () => resolve();
            });
        } catch (e) {}

        try {
            const keysToRemove = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && (k.startsWith('cozy_') || k.startsWith('lumina_'))) {
                    keysToRemove.push(k);
                }
            }
            keysToRemove.forEach(k => localStorage.removeItem(k));
        } catch (e) {}
    }

    // --- BOOKS API (Google Drive / Supabase + Local Cache) ---

    async getBooks(shelfId = 'all', searchQuery = '') {
        const { url, isEnabled } = this.getSupabaseConfig();
        const driveEnabled = await this.isDriveConfigured();
        let books = [];
        this.lastSyncError = null;

        if (driveEnabled) {
            try {
                const res = await fetch('/api/gdrive?action=list', { cache: 'no-store' });
                if (!res.ok) {
                    throw new Error(`Google Drive fetch failed (${res.status})`);
                }
                const payload = await res.json();
                const remoteBooks = Array.isArray(payload.books) ? payload.books : [];
                const localBooks = await this.getLocalBooks();
                const localById = new Map(localBooks.map(b => [String(b.id), b]));

                const remoteIds = new Set(remoteBooks.map(b => String(b.id)));
                for (const lb of localBooks) {
                    if (String(lb.id).startsWith('gdrive_') && !remoteIds.has(String(lb.id))) {
                        await this.deleteLocalBook(lb.id);
                    }
                }

                books = [];
                for (const rb of remoteBooks) {
                    const existing = localById.get(String(rb.id));
                    const merged = Object.assign({}, rb, {
                        title: (existing && existing._metaExtracted && existing.title) ? existing.title : rb.title,
                        author: (existing && existing._metaExtracted && existing.author) ? existing.author : rb.author,
                        description: (existing && existing.description) ? existing.description : rb.description,
                        cover_url: (existing && existing.cover_url) ? existing.cover_url : rb.cover_url,
                        is_favorite: Boolean(existing && existing.is_favorite),
                        reading_progress: existing ? (existing.reading_progress || 0) : 0,
                        last_cfi: existing ? (existing.last_cfi || '') : '',
                        bookmarks: existing && Array.isArray(existing.bookmarks) ? existing.bookmarks : [],
                        _metaExtracted: Boolean(existing && existing._metaExtracted),
                        file_blob: existing && existing.file_blob ? existing.file_blob : undefined
                    });
                    await this.putLocalBook(merged);
                    books.push(merged);
                }
            } catch (err) {
                console.warn('Could not sync from Google Drive, using offline cache:', err);
                this.lastSyncError = err.message || 'Offline';
                books = await this.getLocalBooks();
            }
        } else if (isEnabled) {
            try {
                const res = await fetch(this._buildSupabaseEndpoint(url, '/rest/v1/books?select=*&order=created_at.desc'), {
                    method: 'GET',
                    headers: this._supabaseHeaders({ 'Cache-Control': 'no-cache' })
                });
                if (!res.ok) {
                    throw new Error(`Supabase fetch failed (${res.status})`);
                }
                const remoteBooks = await res.json();
                const localBooks = await this.getLocalBooks();
                const localById = new Map(localBooks.map(b => [String(b.id), b]));

                // Sync remote books into local IndexedDB while preserving cached file_blob
                const remoteIds = new Set(remoteBooks.map(b => String(b.id)));
                for (const lb of localBooks) {
                    if (!remoteIds.has(String(lb.id))) {
                        await this.deleteLocalBook(lb.id);
                    }
                }

                for (const rb of remoteBooks) {
                    const existing = localById.get(String(rb.id));
                    const merged = Object.assign({}, rb, {
                        is_favorite: Boolean(rb.is_favorite),
                        bookmarks: Array.isArray(rb.bookmarks) ? rb.bookmarks : [],
                        file_blob: existing && existing.file_blob ? existing.file_blob : undefined
                    });
                    await this.putLocalBook(merged);
                }

                books = remoteBooks.map(rb => {
                    const existing = localById.get(String(rb.id));
                    return Object.assign({}, rb, {
                        is_favorite: Boolean(rb.is_favorite),
                        bookmarks: Array.isArray(rb.bookmarks) ? rb.bookmarks : [],
                        file_blob: existing && existing.file_blob ? existing.file_blob : undefined
                    });
                });
            } catch (err) {
                console.warn('Could not sync from Supabase, using offline cache:', err);
                this.lastSyncError = err.message || 'Offline';
                books = await this.getLocalBooks();
            }
        } else {
            books = await this.getLocalBooks();
        }

        books.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

        if (shelfId !== 'all') {
            const sid = parseInt(shelfId, 10);
            if (sid === 1) {
                // Currently Reading: started but not finished
                books = books.filter(b => (b.reading_progress || 0) > 0 && (b.reading_progress || 0) < 98);
            } else if (sid === 2) {
                // Favorites
                books = books.filter(b => b.is_favorite === true || b.shelf_id === 2);
            }
        }

        if (searchQuery) {
            const q = searchQuery.toLowerCase();
            books = books.filter(b =>
                (b.title && b.title.toLowerCase().includes(q)) ||
                (b.author && b.author.toLowerCase().includes(q)) ||
                (b.description && b.description.toLowerCase().includes(q))
            );
        }

        return books.map(b => this._normalizeBookUrls(b));
    }

    async getBook(id) {
        id = isNaN(id) ? id : parseInt(id, 10);
        const localBook = await this.getLocalBook(id);
        if (String(id).startsWith('gdrive_')) {
            return this._normalizeBookUrls(localBook);
        }
        const { url, isEnabled } = this.getSupabaseConfig();

        if (isEnabled) {
            try {
                const res = await fetch(this._buildSupabaseEndpoint(url, `/rest/v1/books?id=eq.${encodeURIComponent(id)}&select=*`), {
                    method: 'GET',
                    headers: this._supabaseHeaders()
                });
                if (res.ok) {
                    const rows = await res.json();
                    if (rows && rows.length > 0) {
                        const remote = rows[0];
                        const merged = Object.assign({}, remote, {
                            is_favorite: Boolean(remote.is_favorite),
                            bookmarks: Array.isArray(remote.bookmarks) ? remote.bookmarks : [],
                            file_blob: localBook && localBook.file_blob ? localBook.file_blob : undefined
                        });
                        await this.putLocalBook(merged);
                        return this._normalizeBookUrls(merged);
                    }
                }
            } catch (err) {
                console.warn('Could not fetch book from Supabase, using local cache:', err);
            }
        }

        return this._normalizeBookUrls(localBook);
    }

    async cacheBookBlob(id, blob) {
        id = isNaN(id) ? id : parseInt(id, 10);
        if (!blob) return;
        await this.updateLocalBook(id, { file_blob: blob });
    }

    /**
     * Ensure a book's binary file is cached in IndexedDB for offline reading.
     * Deduplicates concurrent downloads for the same book ID.
     */
    async ensureBookCached(book) {
        if (!book) return null;
        if (book.file_blob) return book.file_blob;

        const key = String(book.id);
        if (this._pendingDownloads.has(key)) {
            return this._pendingDownloads.get(key);
        }

        const task = (async () => {
            try {
                const local = await this.getLocalBook(isNaN(book.id) ? book.id : parseInt(book.id, 10));
                if (local && local.file_blob) {
                    book.file_blob = local.file_blob;
                    return local.file_blob;
                }
                if (!book.file_url) return null;

                const resp = await fetch(book.file_url);
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                const blob = await resp.blob();
                await this.cacheBookBlob(book.id, blob);
                book.file_blob = blob;

                if (String(book.id).startsWith('gdrive_') && !book._metaExtracted && window.EpubExtractor) {
                    try {
                        const fileObj = new File([blob], book.file_name || `${book.title || 'book'}.${book.file_type || 'epub'}`, {
                            type: blob.type || 'application/epub+zip'
                        });
                        const extracted = await window.EpubExtractor.extract(fileObj);
                        const metaUpdates = { _metaExtracted: true };
                        if (extracted.title) {
                            metaUpdates.title = extracted.title;
                            book.title = extracted.title;
                        }
                        if (extracted.author) {
                            metaUpdates.author = extracted.author;
                            book.author = extracted.author;
                        }
                        if (extracted.cover_url) {
                            metaUpdates.cover_url = extracted.cover_url;
                            book.cover_url = extracted.cover_url;
                        }
                        if (extracted.description) {
                            metaUpdates.description = extracted.description;
                            book.description = extracted.description;
                        }
                        await this.updateLocalBook(book.id, metaUpdates);
                    } catch (metaErr) {
                        console.warn('Could not extract metadata from cached Drive book:', metaErr);
                    }
                }

                return blob;
            } finally {
                this._pendingDownloads.delete(key);
            }
        })();

        this._pendingDownloads.set(key, task);
        return task;
    }

    async _uploadToSupabaseStorage(blobOrFile, storagePath, contentType) {
        const { url } = this.getSupabaseConfig();
        const encodedPath = storagePath.split('/').map(encodeURIComponent).join('/');
        const storageRelPath = `/storage/v1/object/books/${encodedPath}`;
        const headers = this._supabaseHeaders({
            'Content-Type': contentType || 'application/octet-stream',
            'x-upsert': 'true'
        });

        // Vercel Serverless Functions cap request bodies at ~4.5 MB.
        // Use the proxy for files <= 4 MB, and upload larger files directly to Supabase.
        const fileSize = blobOrFile && typeof blobOrFile.size === 'number' ? blobOrFile.size : 0;
        const useProxy = this._shouldUseProxy() && fileSize <= 4 * 1024 * 1024;
        const primaryEndpoint = useProxy
            ? this._buildSupabaseEndpoint(url, storageRelPath)
            : `${url}${storageRelPath}`;

        let res = await fetch(primaryEndpoint, {
            method: 'POST',
            headers,
            body: blobOrFile
        });

        if (useProxy && res.status === 413) {
            res = await fetch(`${url}${storageRelPath}`, {
                method: 'POST',
                headers,
                body: blobOrFile
            });
        }

        if (!res.ok) {
            const errTxt = await res.text();
            throw new Error(`Storage upload failed (${res.status}): ${errTxt}`);
        }
        return `${url}/storage/v1/object/public/books/${encodedPath}`;
    }

    _dataUrlToBlob(dataUrl) {
        const parts = dataUrl.split(',');
        const mimeMatch = parts[0].match(/:(.*?);/);
        const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
        const bstr = atob(parts[1]);
        let n = bstr.length;
        const u8arr = new Uint8Array(n);
        while (n--) {
            u8arr[n] = bstr.charCodeAt(n);
        }
        return new Blob([u8arr], { type: mime });
    }

    async saveBook({ file, title, author, description, cover_url, is_favorite }) {
        const fileExt = file.name.split('.').pop().toLowerCase();
        const cleanTitle = title || file.name.replace(/\.[^/.]+$/, '').replace(/_/g, ' ');
        const cleanAuthor = author || 'Unknown Author';
        const { url, isEnabled } = this.getSupabaseConfig();

        if (isEnabled) {
            const timestamp = Date.now();
            const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
            const bookStoragePath = `ebooks/${timestamp}_${safeName}`;
            const contentType = file.type || (fileExt === 'pdf' ? 'application/pdf' : 'application/epub+zip');

            const fileUrl = await this._uploadToSupabaseStorage(file, bookStoragePath, contentType);

            let finalCoverUrl = cover_url || '';
            if (finalCoverUrl && finalCoverUrl.startsWith('data:image/')) {
                try {
                    const coverBlob = this._dataUrlToBlob(finalCoverUrl);
                    const coverExt = coverBlob.type.includes('png') ? 'png' : 'jpg';
                    finalCoverUrl = await this._uploadToSupabaseStorage(
                        coverBlob,
                        `covers/${timestamp}_cover.${coverExt}`,
                        coverBlob.type
                    );
                } catch (coverErr) {
                    console.warn('Could not upload cover image, continuing without remote cover:', coverErr);
                    finalCoverUrl = '';
                }
            }

            const payload = {
                title: cleanTitle,
                author: cleanAuthor,
                description: description || '',
                file_url: fileUrl,
                file_name: file.name,
                file_size: file.size,
                file_type: fileExt,
                cover_url: finalCoverUrl,
                is_favorite: Boolean(is_favorite),
                reading_progress: 0,
                last_cfi: '',
                bookmarks: [],
                sort_order: timestamp
            };

            const res = await fetch(this._buildSupabaseEndpoint(url, '/rest/v1/books'), {
                method: 'POST',
                headers: this._supabaseHeaders({
                    'Content-Type': 'application/json',
                    'Prefer': 'return=representation'
                }),
                body: JSON.stringify(payload)
            });

            if (!res.ok) {
                const errTxt = await res.text();
                throw new Error(`Could not save book record (${res.status}): ${errTxt}`);
            }

            const inserted = await res.json();
            const savedRecord = Object.assign({}, inserted[0], { file_blob: file });
            await this.putLocalBook(savedRecord);
            return savedRecord;
        }

        // Local-only fallback
        const localRecord = {
            title: cleanTitle,
            author: cleanAuthor,
            description: description || '',
            file_blob: file,
            file_name: file.name,
            file_size: file.size,
            file_type: fileExt,
            cover_url: cover_url || '',
            shelf_id: 1,
            is_favorite: Boolean(is_favorite),
            reading_progress: 0,
            last_cfi: '',
            bookmarks: [],
            sort_order: Date.now(),
            created_at: new Date().toISOString()
        };

        const id = await this.saveLocalBook(localRecord);
        localRecord.id = id;
        return localRecord;
    }

    async _patchSupabaseBook(id, updates) {
        if (String(id).startsWith('gdrive_')) return;
        const { url, isEnabled } = this.getSupabaseConfig();
        if (!isEnabled) return;

        // Only send columns that exist in Postgres
        const allowedKeys = [
            'title', 'author', 'description', 'cover_url',
            'is_favorite', 'reading_progress', 'last_cfi', 'bookmarks', 'sort_order'
        ];
        const cleanUpdates = {};
        for (const k of allowedKeys) {
            if (Object.prototype.hasOwnProperty.call(updates, k)) {
                cleanUpdates[k] = updates[k];
            }
        }
        if (Object.keys(cleanUpdates).length === 0) return;

        try {
            await fetch(this._buildSupabaseEndpoint(url, `/rest/v1/books?id=eq.${encodeURIComponent(id)}`), {
                method: 'PATCH',
                headers: this._supabaseHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify(cleanUpdates)
            });
        } catch (err) {
            console.warn('Supabase progress/update sync failed (saved locally):', err);
        }
    }

    async updateProgress(id, progress, lastCfi = '') {
        id = isNaN(id) ? id : parseInt(id, 10);
        await this.updateLocalBook(id, { reading_progress: progress, last_cfi: lastCfi });
        await this._patchSupabaseBook(id, { reading_progress: progress, last_cfi: lastCfi });
    }

    async addBookmark(bookId, bookmark) {
        bookId = isNaN(bookId) ? bookId : parseInt(bookId, 10);
        const book = await this.getBook(bookId);
        if (!book) return false;

        const bookmarks = Array.isArray(book.bookmarks) ? [...book.bookmarks] : [];
        const newBookmark = {
            id: Date.now(),
            cfi: bookmark.cfi,
            title: bookmark.title || 'Bookmark',
            snippet: bookmark.snippet || '',
            date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
        };

        bookmarks.push(newBookmark);
        await this.updateLocalBook(bookId, { bookmarks });
        await this._patchSupabaseBook(bookId, { bookmarks });
        return newBookmark;
    }

    async removeBookmark(bookId, bookmarkId) {
        bookId = isNaN(bookId) ? bookId : parseInt(bookId, 10);
        const book = await this.getBook(bookId);
        if (!book) return false;

        const bookmarks = (book.bookmarks || []).filter(b => b.id !== bookmarkId);
        await this.updateLocalBook(bookId, { bookmarks });
        await this._patchSupabaseBook(bookId, { bookmarks });
        return true;
    }

    async updateBook(id, updates) {
        id = isNaN(id) ? id : parseInt(id, 10);
        await this.updateLocalBook(id, updates);
        await this._patchSupabaseBook(id, updates);
    }

    async deleteBook(id) {
        id = isNaN(id) ? id : parseInt(id, 10);
        const { url, isEnabled } = this.getSupabaseConfig();
        const book = await this.getLocalBook(id);

        if (isEnabled) {
            // Try removing storage file if it belongs to our Supabase bucket
            if (book && book.file_url) {
                try {
                    const decodedUrl = decodeURIComponent(book.file_url);
                    if (decodedUrl.includes('/storage/v1/object/public/books/')) {
                        const relPath = decodedUrl.split('/storage/v1/object/public/books/')[1];
                        if (relPath) {
                            await fetch(this._buildSupabaseEndpoint(url, `/storage/v1/object/books/${relPath}`), {
                                method: 'DELETE',
                                headers: this._supabaseHeaders()
                            });
                        }
                    }
                } catch (e) {}
            }

            const res = await fetch(this._buildSupabaseEndpoint(url, `/rest/v1/books?id=eq.${encodeURIComponent(id)}`), {
                method: 'DELETE',
                headers: this._supabaseHeaders()
            });
            if (!res.ok) {
                throw new Error(`Could not delete book from Supabase (${res.status})`);
            }
        }

        await this.deleteLocalBook(id);
    }

    // --- IndexedDB Primitives ---

    getLocalShelves() {
        return new Promise((resolve) => {
            if (!this.db) return resolve([]);
            const tx = this.db.transaction('shelves', 'readonly');
            const store = tx.objectStore('shelves');
            const req = store.getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => resolve([]);
        });
    }

    saveLocalShelf(shelf) {
        return new Promise((resolve) => {
            if (!this.db) return resolve(shelf);
            const tx = this.db.transaction('shelves', 'readwrite');
            const store = tx.objectStore('shelves');
            store.put(shelf);
            tx.oncomplete = () => resolve(shelf);
        });
    }

    getLocalBooks() {
        return new Promise((resolve) => {
            if (!this.db) return resolve([]);
            const tx = this.db.transaction('books', 'readonly');
            const store = tx.objectStore('books');
            const req = store.getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => resolve([]);
        });
    }

    getLocalBook(id) {
        return new Promise((resolve) => {
            if (!this.db) return resolve(null);
            const tx = this.db.transaction('books', 'readonly');
            const store = tx.objectStore('books');
            const req = store.get(id);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
        });
    }

    saveLocalBook(book) {
        return new Promise((resolve) => {
            if (!this.db) return resolve(Date.now());
            const tx = this.db.transaction('books', 'readwrite');
            const store = tx.objectStore('books');
            const req = store.add(book);
            req.onsuccess = (e) => resolve(e.target.result);
        });
    }

    putLocalBook(book) {
        return new Promise((resolve) => {
            if (!this.db) return resolve(book);
            const tx = this.db.transaction('books', 'readwrite');
            const store = tx.objectStore('books');
            store.put(book);
            tx.oncomplete = () => resolve(book);
        });
    }

    updateLocalBook(id, updates) {
        return new Promise(async (resolve) => {
            const book = await this.getLocalBook(id);
            if (!book) return resolve(false);
            const updated = Object.assign(book, updates);
            const tx = this.db.transaction('books', 'readwrite');
            const store = tx.objectStore('books');
            store.put(updated);
            tx.oncomplete = () => resolve(true);
        });
    }

    deleteLocalBook(id) {
        return new Promise((resolve) => {
            if (!this.db) return resolve(true);
            const tx = this.db.transaction('books', 'readwrite');
            const store = tx.objectStore('books');
            store.delete(id);
            tx.oncomplete = () => resolve(true);
        });
    }

    // --- MEDIA API (Movies & TV Series) ---

    async getMediaList(searchQuery = '', onlyFavorites = false) {
        const { url, isEnabled } = this.getSupabaseConfig();
        let items = [];

        if (isEnabled) {
            try {
                const res = await fetch(this._buildSupabaseEndpoint(url, '/rest/v1/media?select=*&order=created_at.desc'), {
                    method: 'GET',
                    headers: this._supabaseHeaders({ 'Cache-Control': 'no-cache' })
                });
                if (res.ok) {
                    const remoteItems = await res.json();
                    const localItems = await this.getLocalMediaList();
                    const remoteIds = new Set(remoteItems.map(m => String(m.id)));
                    for (const lm of localItems) {
                        if (!remoteIds.has(String(lm.id))) {
                            await this.deleteLocalMedia(lm.id);
                        }
                    }
                    for (const rm of remoteItems) {
                        await this.putLocalMedia(Object.assign({}, rm, {
                            is_favorite: Boolean(rm.is_favorite),
                            episodes: Array.isArray(rm.episodes) ? rm.episodes : []
                        }));
                    }
                    items = remoteItems;
                } else {
                    items = await this.getLocalMediaList();
                }
            } catch (err) {
                console.warn('Could not sync media from Supabase, using offline cache:', err);
                items = await this.getLocalMediaList();
            }
        } else {
            items = await this.getLocalMediaList();
        }

        items.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

        if (onlyFavorites) {
            items = items.filter(m => Boolean(m.is_favorite));
        }

        if (searchQuery) {
            const q = searchQuery.toLowerCase();
            items = items.filter(m =>
                (m.title && m.title.toLowerCase().includes(q)) ||
                (m.description && m.description.toLowerCase().includes(q))
            );
        }

        return items.map(m => this._normalizeMediaUrls(m));
    }

    async getMediaItem(id) {
        id = isNaN(id) ? id : parseInt(id, 10);
        const { url, isEnabled } = this.getSupabaseConfig();

        if (isEnabled) {
            try {
                const res = await fetch(this._buildSupabaseEndpoint(url, `/rest/v1/media?id=eq.${encodeURIComponent(id)}&select=*`), {
                    method: 'GET',
                    headers: this._supabaseHeaders()
                });
                if (res.ok) {
                    const rows = await res.json();
                    if (rows && rows.length > 0) {
                        const item = Object.assign({}, rows[0], {
                            is_favorite: Boolean(rows[0].is_favorite),
                            episodes: Array.isArray(rows[0].episodes) ? rows[0].episodes : []
                        });
                        await this.putLocalMedia(item);
                        return this._normalizeMediaUrls(item);
                    }
                }
            } catch (err) {
                console.warn('Could not fetch media item from Supabase:', err);
            }
        }

        return this._normalizeMediaUrls(await this.getLocalMediaItem(id));
    }

    async uploadAssetToSupabase(file, folder = 'media') {
        const { isEnabled } = this.getSupabaseConfig();
        if (!isEnabled) {
            throw new Error('Connect Supabase first to upload video or image files.');
        }
        const timestamp = Date.now();
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        return this._uploadToSupabaseStorage(
            file,
            `${folder}/${timestamp}_${safeName}`,
            file.type || 'application/octet-stream'
        );
    }

    async saveMediaItem({ title, media_type, description, poster_url, poster_file, video_url, episodes }) {
        const { url, isEnabled } = this.getSupabaseConfig();
        let finalPosterUrl = (poster_url || '').trim();

        if (isEnabled && poster_file) {
            finalPosterUrl = await this.uploadAssetToSupabase(poster_file, 'posters');
        }

        const payload = {
            title: (title || '').trim(),
            media_type: media_type === 'series' ? 'series' : 'movie',
            description: (description || '').trim(),
            poster_url: finalPosterUrl,
            video_url: (video_url || '').trim(),
            episodes: Array.isArray(episodes) ? episodes : [],
            is_favorite: false
        };

        if (isEnabled) {
            const res = await fetch(this._buildSupabaseEndpoint(url, '/rest/v1/media'), {
                method: 'POST',
                headers: this._supabaseHeaders({
                    'Content-Type': 'application/json',
                    'Prefer': 'return=representation'
                }),
                body: JSON.stringify(payload)
            });
            if (!res.ok) {
                const txt = await res.text();
                throw new Error(`Could not save media (${res.status}): ${txt}`);
            }
            const inserted = await res.json();
            await this.putLocalMedia(inserted[0]);
            return inserted[0];
        }

        const localItem = Object.assign({ id: Date.now(), created_at: new Date().toISOString() }, payload);
        await this.putLocalMedia(localItem);
        return localItem;
    }

    async updateMediaItem(id, updates) {
        id = isNaN(id) ? id : parseInt(id, 10);
        const { url, isEnabled } = this.getSupabaseConfig();

        const local = await this.getLocalMediaItem(id);
        if (local) {
            await this.putLocalMedia(Object.assign({}, local, updates));
        }

        if (isEnabled) {
            try {
                await fetch(this._buildSupabaseEndpoint(url, `/rest/v1/media?id=eq.${encodeURIComponent(id)}`), {
                    method: 'PATCH',
                    headers: this._supabaseHeaders({ 'Content-Type': 'application/json' }),
                    body: JSON.stringify(updates)
                });
            } catch (err) {
                console.warn('Supabase media update failed:', err);
            }
        }
    }

    async deleteMediaItem(id) {
        id = isNaN(id) ? id : parseInt(id, 10);
        const { url, isEnabled } = this.getSupabaseConfig();

        if (isEnabled) {
            const res = await fetch(this._buildSupabaseEndpoint(url, `/rest/v1/media?id=eq.${encodeURIComponent(id)}`), {
                method: 'DELETE',
                headers: this._supabaseHeaders()
            });
            if (!res.ok) {
                throw new Error(`Could not delete media (${res.status})`);
            }
        }
        await this.deleteLocalMedia(id);
    }

    getLocalMediaList() {
        return new Promise((resolve) => {
            if (!this.db || !this.db.objectStoreNames.contains('media')) return resolve([]);
            const tx = this.db.transaction('media', 'readonly');
            const store = tx.objectStore('media');
            const req = store.getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => resolve([]);
        });
    }

    getLocalMediaItem(id) {
        return new Promise((resolve) => {
            if (!this.db || !this.db.objectStoreNames.contains('media')) return resolve(null);
            const tx = this.db.transaction('media', 'readonly');
            const store = tx.objectStore('media');
            const req = store.get(id);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
        });
    }

    putLocalMedia(item) {
        return new Promise((resolve) => {
            if (!this.db || !this.db.objectStoreNames.contains('media')) return resolve(item);
            const tx = this.db.transaction('media', 'readwrite');
            const store = tx.objectStore('media');
            store.put(item);
            tx.oncomplete = () => resolve(item);
        });
    }

    deleteLocalMedia(id) {
        return new Promise((resolve) => {
            if (!this.db || !this.db.objectStoreNames.contains('media')) return resolve(true);
            const tx = this.db.transaction('media', 'readwrite');
            const store = tx.objectStore('media');
            store.delete(id);
            tx.oncomplete = () => resolve(true);
        });
    }
}

window.storageEngine = new StorageEngine();
