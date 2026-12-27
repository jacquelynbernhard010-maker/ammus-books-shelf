/**
 * Ammu's Bookshelf - Admin Panel Controller
 * Handles Supabase connection, Book uploads, Movie/Series additions, and Library management.
 */

document.addEventListener('DOMContentLoaded', async () => {
    const state = {
        selectedFile: null,
        detectedCoverUrl: '',
        customCoverUrl: '',
        extractedDescription: '',
        posterFile: null
    };

    // Supabase Controls
    const supabaseStatusBadge = document.getElementById('supabaseStatusBadge');
    const supabaseUrlInput = document.getElementById('supabaseUrlInput');
    const supabaseKeyInput = document.getElementById('supabaseKeyInput');
    const supabaseTestMsg = document.getElementById('supabaseTestMsg');
    const btnSaveSupabase = document.getElementById('btnSaveSupabase');
    const btnClearSupabase = document.getElementById('btnClearSupabase');

    // Book Upload Controls
    const uploadBookForm = document.getElementById('uploadBookForm');
    const bookFileInput = document.getElementById('bookFileInput');
    const dropZone = document.getElementById('dropZone');
    const fileBanner = document.getElementById('fileBanner');
    const fileNameLabel = document.getElementById('fileNameLabel');
    const btnRemoveFile = document.getElementById('btnRemoveFile');
    const bookTitleInput = document.getElementById('bookTitleInput');
    const bookAuthorInput = document.getElementById('bookAuthorInput');
    const btnSubmitBook = document.getElementById('btnSubmitBook');
    const uploadCoverPreviewSection = document.getElementById('uploadCoverPreviewSection');
    const uploadCoverThumb = document.getElementById('uploadCoverThumb');
    const uploadCoverPlaceholder = document.getElementById('uploadCoverPlaceholder');
    const useDetectedCoverCheckbox = document.getElementById('useDetectedCoverCheckbox');
    const customCoverInput = document.getElementById('customCoverInput');
    const bulkUploadProgressSection = document.getElementById('bulkUploadProgressSection');
    const bulkProgressCount = document.getElementById('bulkProgressCount');
    const bulkProgressPercent = document.getElementById('bulkProgressPercent');
    const bulkProgressBar = document.getElementById('bulkProgressBar');
    const bulkProgressSub = document.getElementById('bulkProgressSub');

    // Media Upload Controls
    const uploadMediaForm = document.getElementById('uploadMediaForm');
    const mediaTypeRadios = document.querySelectorAll('input[name="mediaType"]');
    const mediaTitleInput = document.getElementById('mediaTitleInput');
    const mediaPosterUrlInput = document.getElementById('mediaPosterUrlInput');
    const mediaPosterFileInput = document.getElementById('mediaPosterFileInput');
    const movieVideoSection = document.getElementById('movieVideoSection');
    const movieVideoUrlInput = document.getElementById('movieVideoUrlInput');
    const movieVideoFileInput = document.getElementById('movieVideoFileInput');
    const seriesEpisodesSection = document.getElementById('seriesEpisodesSection');
    const episodesContainer = document.getElementById('episodesContainer');
    const btnAddEpisodeRow = document.getElementById('btnAddEpisodeRow');
    const btnSubmitMedia = document.getElementById('btnSubmitMedia');

    // Manage Library
    const manageLibraryList = document.getElementById('manageLibraryList');
    const btnAdminRefresh = document.getElementById('btnAdminRefresh');

    await window.storageEngine.initIndexedDB();
    updateSupabaseUIStatus();
    addEpisodeRow();
    await renderManageLibraryList();

    // --- Supabase Events ---
    btnSaveSupabase.addEventListener('click', async () => {
        const urlVal = supabaseUrlInput.value.trim();
        const keyVal = supabaseKeyInput.value.trim();
        supabaseTestMsg.classList.remove('hidden', 'bg-red-100', 'text-red-800', 'bg-green-100', 'text-green-800');
        supabaseTestMsg.textContent = 'Testing connection...';
        supabaseTestMsg.classList.add('bg-[#faedcd]', 'text-[#2c221e]');

        const result = await window.storageEngine.testSupabaseConnection(urlVal, keyVal);
        supabaseTestMsg.classList.remove('bg-[#faedcd]', 'text-[#2c221e]');
        if (result.ok) {
            window.storageEngine.setSupabaseConfig(urlVal, keyVal);
            supabaseTestMsg.textContent = 'Connected to Supabase!';
            supabaseTestMsg.classList.add('bg-green-100', 'text-green-800');
            updateSupabaseUIStatus();
            await renderManageLibraryList();
        } else {
            supabaseTestMsg.textContent = `Connection failed: ${result.error}`;
            supabaseTestMsg.classList.add('bg-red-100', 'text-red-800');
        }
    });

    btnClearSupabase.addEventListener('click', async () => {
        window.storageEngine.setSupabaseConfig('', '');
        supabaseUrlInput.value = '';
        supabaseKeyInput.value = '';
        supabaseTestMsg.classList.add('hidden');
        updateSupabaseUIStatus();
        await renderManageLibraryList();
    });

    function updateSupabaseUIStatus() {
        const cfg = window.storageEngine.getSupabaseConfig();
        if (!supabaseUrlInput.value && cfg.url) supabaseUrlInput.value = cfg.url;
        if (!supabaseKeyInput.value && cfg.key) supabaseKeyInput.value = cfg.key;

        if (cfg.isEnabled) {
            supabaseStatusBadge.textContent = 'Connected';
            supabaseStatusBadge.className = 'text-xs font-bold px-3 py-1 rounded-full border border-[#2c221e] bg-[#d8f3dc] text-[#1b4332]';
        } else {
            supabaseStatusBadge.textContent = 'Not Connected';
            supabaseStatusBadge.className = 'text-xs font-bold px-3 py-1 rounded-full border border-[#2c221e] bg-[#faedcd] text-[#5c4a3e]';
        }
    }

    function filterValidBookFiles(rawFileList) {
        return Array.from(rawFileList || []).filter(f => {
            const name = (f.name || '').toLowerCase();
            return (
                name.endsWith('.epub') ||
                name.endsWith('.pdf') ||
                name.endsWith('.mobi') ||
                name.endsWith('.azw') ||
                name.endsWith('.azw3')
            ) && !name.startsWith('._') && !name.startsWith('.');
        });
    }

    function handleFilesInput(rawFileList) {
        const files = filterValidBookFiles(rawFileList);
        if (files.length === 0) {
            alert('Please choose .epub, .pdf, or .mobi book files.');
            return;
        }
        if (files.length === 1) {
            handleBookFileSelected(files[0]);
        } else {
            processBulkBookFiles(files);
        }
    }

    // --- Book Upload Events ---
    dropZone.addEventListener('click', () => bookFileInput.click());
    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('bg-[#f8f2e2]');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('bg-[#f8f2e2]'));
    dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('bg-[#f8f2e2]');
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            handleFilesInput(e.dataTransfer.files);
        }
    });
    bookFileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
            handleFilesInput(e.target.files);
        }
    });
    btnRemoveFile.addEventListener('click', resetBookForm);

    customCoverInput.addEventListener('change', (e) => {
        const img = e.target.files[0];
        if (!img) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            state.customCoverUrl = ev.target.result;
            useDetectedCoverCheckbox.checked = true;
            updateCoverPreview(state.customCoverUrl);
        };
        reader.readAsDataURL(img);
    });

    useDetectedCoverCheckbox.addEventListener('change', () => {
        const activeCover = state.customCoverUrl || state.detectedCoverUrl;
        updateCoverPreview(useDetectedCoverCheckbox.checked ? activeCover : '');
    });

    function cleanTitle(raw) {
        if (!raw) return 'Untitled';
        return raw
            .replace(/\.[^/.]+$/, '')
            .replace(/[_-]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function isDuplicateBook(existingBooks, title, author, fileName) {
        const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
        const t = norm(title);
        const a = norm(author);
        const fn = norm(fileName);
        return existingBooks.some(b => {
            const bt = norm(b.title);
            const ba = norm(b.author);
            const bfn = norm(b.file_name);
            if (fn && bfn && fn === bfn) return true;
            return t && bt === t && (!a || a === 'unknown author' || !ba || ba === 'unknown author' || ba === a);
        });
    }

    async function processBulkBookFiles(bookFiles) {
        dropZone.classList.add('hidden');
        fileBanner.classList.add('hidden');
        uploadCoverPreviewSection.classList.add('hidden');
        btnSubmitBook.disabled = true;
        if (bulkUploadProgressSection) bulkUploadProgressSection.classList.remove('hidden');

        let successCount = 0;
        let skippedCount = 0;
        const failedItems = [];
        const existingBooks = await window.storageEngine.getBooks('all');
        const total = bookFiles.length;

        for (let i = 0; i < total; i++) {
            const file = bookFiles[i];
            const pct = Math.round((i / total) * 100);
            if (bulkProgressBar) bulkProgressBar.style.width = `${pct}%`;
            if (bulkProgressPercent) bulkProgressPercent.textContent = `${pct}%`;
            if (bulkProgressCount) bulkProgressCount.textContent = `${i + 1} of ${total} books`;
            if (bulkProgressSub) bulkProgressSub.textContent = `Extracting & uploading: ${file.name}`;

            try {
                let extracted = null;
                if (window.EpubExtractor) {
                    try {
                        extracted = await window.EpubExtractor.extract(file);
                    } catch (extErr) {
                        console.warn('Metadata extractor fallback for', file.name, extErr);
                    }
                }

                const title = cleanTitle((extracted && extracted.title) ? extracted.title : file.name);
                const author = (extracted && extracted.author) ? extracted.author : 'Unknown Author';

                if (isDuplicateBook(existingBooks, title, author, file.name)) {
                    skippedCount++;
                    continue;
                }

                const coverUrl = (extracted && (extracted.cover_url || extracted.coverUrl)) || '';
                const description = (extracted && extracted.description) ? extracted.description : '';

                await window.storageEngine.saveBook({
                    file,
                    title,
                    author,
                    description,
                    cover_url: coverUrl
                });

                existingBooks.push({ title, author, file_name: file.name });
                successCount++;
            } catch (err) {
                failedItems.push({ name: file.name, reason: err && err.message ? err.message : 'Upload failed' });
                console.error('Bulk upload failed for', file.name, err);
            }
        }

        if (bulkProgressBar) bulkProgressBar.style.width = '100%';
        if (bulkProgressPercent) bulkProgressPercent.textContent = '100%';
        if (bulkProgressCount) bulkProgressCount.textContent = `Finished (${successCount} uploaded, ${skippedCount} skipped)`;
        if (bulkProgressSub) bulkProgressSub.textContent = 'Refreshing library...';

        await renderManageLibraryList();
        resetBookForm();
        btnSubmitBook.disabled = false;
        if (bulkUploadProgressSection) bulkUploadProgressSection.classList.add('hidden');

        const parts = [`${successCount} uploaded`];
        if (skippedCount > 0) parts.push(`${skippedCount} duplicate${skippedCount === 1 ? '' : 's'} skipped`);
        if (failedItems.length > 0) parts.push(`${failedItems.length} failed`);
        let summary = `Bulk upload complete: ${parts.join(', ')}.`;
        if (failedItems.length > 0) {
            summary += '\n\nFailed files:\n' + failedItems.map(f => `• ${f.name}: ${f.reason}`).join('\n');
        }
        alert(summary);
    }

    async function handleBookFileSelected(file) {
        const ext = file.name.split('.').pop().toLowerCase();
        if (!['epub', 'pdf', 'mobi', 'azw', 'azw3'].includes(ext)) {
            alert('Please choose an .epub, .pdf, or .mobi file.');
            return;
        }
        state.selectedFile = file;
        state.detectedCoverUrl = '';
        state.customCoverUrl = '';
        state.extractedDescription = '';

        fileNameLabel.textContent = file.name;
        fileBanner.classList.remove('hidden');
        dropZone.classList.add('hidden');

        bookTitleInput.value = cleanTitle(file.name);
        bookAuthorInput.value = 'Unknown Author';

        if (window.EpubExtractor) {
            try {
                const extracted = await window.EpubExtractor.extract(file);
                if (extracted.title) bookTitleInput.value = cleanTitle(extracted.title);
                if (extracted.author) bookAuthorInput.value = extracted.author;
                if (extracted.cover_url || extracted.coverUrl) {
                    state.detectedCoverUrl = extracted.cover_url || extracted.coverUrl;
                }
                if (extracted.description) state.extractedDescription = extracted.description;
            } catch (e) {
                console.warn('Metadata extraction failed:', e);
            }
        } else if (['mobi', 'azw', 'azw3'].includes(ext) && window.MobiParser) {
            try {
                const meta = await window.MobiParser.extractMetadata(file);
                if (meta.title) bookTitleInput.value = cleanTitle(meta.title);
                if (meta.author) bookAuthorInput.value = meta.author;
                if (meta.cover_url || meta.coverUrl) state.detectedCoverUrl = meta.cover_url || meta.coverUrl;
            } catch (e) {}
        }

        uploadCoverPreviewSection.classList.remove('hidden');
        useDetectedCoverCheckbox.checked = Boolean(state.detectedCoverUrl);
        updateCoverPreview(state.detectedCoverUrl);
    }

    function updateCoverPreview(url) {
        if (url) {
            uploadCoverThumb.style.backgroundImage = `url("${url}")`;
            uploadCoverPlaceholder.classList.add('hidden');
        } else {
            uploadCoverThumb.style.backgroundImage = '';
            uploadCoverPlaceholder.classList.remove('hidden');
        }
    }

    function resetBookForm() {
        state.selectedFile = null;
        state.detectedCoverUrl = '';
        state.customCoverUrl = '';
        uploadBookForm.reset();
        fileBanner.classList.add('hidden');
        dropZone.classList.remove('hidden');
        uploadCoverPreviewSection.classList.add('hidden');
        updateCoverPreview('');
    }

    uploadBookForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!state.selectedFile) {
            alert('Please select a book file first.');
            return;
        }
        const orig = btnSubmitBook.textContent;
        btnSubmitBook.textContent = 'Uploading Book...';
        btnSubmitBook.disabled = true;

        try {
            const title = cleanTitle(bookTitleInput.value.trim() || state.selectedFile.name);
            const author = bookAuthorInput.value.trim() || 'Unknown Author';

            const existingBooks = await window.storageEngine.getBooks('all');
            if (isDuplicateBook(existingBooks, title, author, state.selectedFile.name)) {
                const keepBoth = confirm(`"${title}" is already on the shelf.\n\nPress OK to add another copy, or Cancel to skip.`);
                if (!keepBoth) {
                    btnSubmitBook.textContent = orig;
                    btnSubmitBook.disabled = false;
                    return;
                }
            }

            let coverUrl = '';
            if (useDetectedCoverCheckbox.checked) {
                coverUrl = state.customCoverUrl || state.detectedCoverUrl || '';
            }
            await window.storageEngine.saveBook({
                file: state.selectedFile,
                title,
                author,
                description: state.extractedDescription || '',
                cover_url: coverUrl
            });
            resetBookForm();
            await renderManageLibraryList();
            alert('Book uploaded to Ammu\'s bookshelf!');
        } catch (err) {
            alert('Book upload failed: ' + (err.message || err));
        } finally {
            btnSubmitBook.textContent = orig;
            btnSubmitBook.disabled = false;
        }
    });

    // --- Movie / Series Events ---
    mediaTypeRadios.forEach(radio => {
        radio.addEventListener('change', () => {
            const isSeries = document.querySelector('input[name="mediaType"]:checked').value === 'series';
            movieVideoSection.classList.toggle('hidden', isSeries);
            seriesEpisodesSection.classList.toggle('hidden', !isSeries);
        });
    });

    mediaPosterFileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
            state.posterFile = e.target.files[0];
            mediaPosterUrlInput.value = `Selected: ${state.posterFile.name}`;
        }
    });

    movieVideoFileInput.addEventListener('change', (e) => {
        const vid = e.target.files && e.target.files[0];
        if (!vid) return;
        const ext = vid.name.split('.').pop().toLowerCase();
        if (!['mp4', 'webm', 'm4v', 'mov', 'mkv'].includes(ext)) {
            alert(`".${ext}" files are not supported in browsers. Please use .mp4, .mkv, .webm, or .m4v, or upload to Google Drive and paste the link above.`);
            movieVideoFileInput.value = '';
            return;
        }
        if (vid.size > 50 * 1024 * 1024) {
            alert('This video is larger than 50 MB (Supabase free storage limit). For full-length movies, upload the video to Google Drive (set to "Anyone with the link") and paste the link in Option A above.');
            movieVideoFileInput.value = '';
        }
    });

    btnAddEpisodeRow.addEventListener('click', addEpisodeRow);

    function addEpisodeRow() {
        const epNum = episodesContainer.children.length + 1;
        const row = document.createElement('div');
        row.className = 'episode-row p-3 bg-white border border-[#d8c7b5] rounded-lg space-y-2';
        row.innerHTML = `
            <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-bold text-[#5c4a3e]">Episode ${epNum}</span>
                <button type="button" class="btn-remove-ep text-xs text-red-700 font-bold hover:underline">Remove</button>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input type="text" class="ep-title px-2.5 py-1.5 text-sm border border-[#2c221e] rounded" placeholder="Episode Title (e.g. Episode ${epNum})" value="Episode ${epNum}">
                <input type="url" class="ep-url px-2.5 py-1.5 text-sm border border-[#2c221e] rounded" placeholder="Video URL (YouTube, Drive, .mp4)">
            </div>
        `;
        row.querySelector('.btn-remove-ep').addEventListener('click', () => {
            if (episodesContainer.children.length > 1) row.remove();
        });
        episodesContainer.appendChild(row);
    }

    uploadMediaForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const mediaType = document.querySelector('input[name="mediaType"]:checked').value;
        const title = mediaTitleInput.value.trim();
        if (!title) return;

        const orig = btnSubmitMedia.textContent;
        btnSubmitMedia.textContent = 'Saving...';
        btnSubmitMedia.disabled = true;

        try {
            let videoUrl = movieVideoUrlInput.value.trim();
            let episodes = [];

            if (mediaType === 'movie') {
                if (!videoUrl && movieVideoFileInput.files && movieVideoFileInput.files[0]) {
                    videoUrl = await window.storageEngine.uploadAssetToSupabase(movieVideoFileInput.files[0], 'videos');
                }
                if (!videoUrl) {
                    alert('Please paste a video link or choose a video file.');
                    return;
                }
            } else {
                const rows = Array.from(episodesContainer.querySelectorAll('.episode-row'));
                episodes = rows.map((row, idx) => ({
                    number: idx + 1,
                    title: row.querySelector('.ep-title').value.trim() || `Episode ${idx + 1}`,
                    video_url: row.querySelector('.ep-url').value.trim()
                })).filter(ep => ep.video_url);

                if (episodes.length === 0) {
                    alert('Please enter at least one episode with a video URL.');
                    return;
                }
            }

            const posterUrl = state.posterFile ? '' : mediaPosterUrlInput.value.trim();

            await window.storageEngine.saveMediaItem({
                title,
                media_type: mediaType,
                poster_url: posterUrl,
                poster_file: state.posterFile,
                video_url: videoUrl,
                episodes
            });

            uploadMediaForm.reset();
            state.posterFile = null;
            episodesContainer.innerHTML = '';
            addEpisodeRow();
            movieVideoSection.classList.remove('hidden');
            seriesEpisodesSection.classList.add('hidden');
            await renderManageLibraryList();
            alert(`${mediaType === 'series' ? 'TV Series' : 'Movie'} added to Ammu's shelf!`);
        } catch (err) {
            alert('Could not save: ' + (err.message || err));
        } finally {
            btnSubmitMedia.textContent = orig;
            btnSubmitMedia.disabled = false;
        }
    });

    // --- Library Management List ---
    btnAdminRefresh.addEventListener('click', renderManageLibraryList);

    async function renderManageLibraryList() {
        manageLibraryList.innerHTML = '<p class="text-sm text-[#786457]">Loading...</p>';
        const [books, media] = await Promise.all([
            window.storageEngine.getBooks('all', ''),
            window.storageEngine.getMediaList('', false)
        ]);

        manageLibraryList.innerHTML = '';
        if (books.length === 0 && media.length === 0) {
            manageLibraryList.innerHTML = '<p class="text-sm text-[#786457]">Nothing on the shelf yet.</p>';
            return;
        }

        books.forEach(book => {
            const row = document.createElement('div');
            row.className = 'flex items-center justify-between gap-3 p-2.5 bg-[#fdfaf3] border border-[#d8c7b5] rounded-lg';
            row.innerHTML = `
                <div class="min-w-0 flex-1">
                    <div class="font-bold text-sm text-[#2c221e] truncate">Book: ${escapeHtml(book.title)}</div>
                    <div class="text-xs text-[#6b584d] truncate">${escapeHtml(book.author || 'Unknown Author')}</div>
                </div>
                <button type="button" class="btn-del hand-btn hand-btn-sm bg-[#fde8e8] text-[#9b1c1c] text-xs font-bold px-3 py-1">Remove</button>
            `;
            row.querySelector('.btn-del').addEventListener('click', async () => {
                if (!confirm(`Remove book "${book.title}"?`)) return;
                await window.storageEngine.deleteBook(book.id);
                await renderManageLibraryList();
            });
            manageLibraryList.appendChild(row);
        });

        media.forEach(item => {
            const row = document.createElement('div');
            row.className = 'flex items-center justify-between gap-3 p-2.5 bg-[#fdfaf3] border border-[#d8c7b5] rounded-lg';
            const kind = item.media_type === 'series' ? `Series (${(item.episodes || []).length} eps)` : 'Movie';
            row.innerHTML = `
                <div class="min-w-0 flex-1">
                    <div class="font-bold text-sm text-[#2c221e] truncate">${kind}: ${escapeHtml(item.title)}</div>
                </div>
                <button type="button" class="btn-del hand-btn hand-btn-sm bg-[#fde8e8] text-[#9b1c1c] text-xs font-bold px-3 py-1">Remove</button>
            `;
            row.querySelector('.btn-del').addEventListener('click', async () => {
                if (!confirm(`Remove "${item.title}"?`)) return;
                await window.storageEngine.deleteMediaItem(item.id);
                await renderManageLibraryList();
            });
            manageLibraryList.appendChild(row);
        });
    }

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }
});
