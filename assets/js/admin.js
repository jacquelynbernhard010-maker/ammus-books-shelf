/**
 * Ammu's Bookshelf - Admin Panel Controller
 * Handles Movie/Series additions and Library management.
 */

document.addEventListener('DOMContentLoaded', async () => {
    const state = {
        posterFile: null
    };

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
    addEpisodeRow();
    await renderManageLibraryList();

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
            const isDriveBook = String(book.id).startsWith('gdrive_');
            const row = document.createElement('div');
            row.className = 'flex items-center justify-between gap-3 p-2.5 bg-[#fdfaf3] border border-[#d8c7b5] rounded-lg';
            row.innerHTML = `
                <div class="min-w-0 flex-1">
                    <div class="font-bold text-sm text-[#2c221e] truncate">Book: ${escapeHtml(book.title)}</div>
                    <div class="text-xs text-[#6b584d] truncate">${escapeHtml(book.author || 'Unknown Author')}</div>
                </div>
                ${isDriveBook
                    ? '<span class="text-xs font-bold px-2.5 py-1 rounded-full bg-[#e9f5db] text-[#2d6a4f] border border-[#2d6a4f]/30 flex-shrink-0">Google Drive</span>'
                    : '<button type="button" class="btn-del hand-btn hand-btn-sm bg-[#fde8e8] text-[#9b1c1c] text-xs font-bold px-3 py-1">Remove</button>'
                }
            `;
            const delBtn = row.querySelector('.btn-del');
            if (delBtn) {
                delBtn.addEventListener('click', async () => {
                    if (!confirm(`Remove book "${book.title}"?`)) return;
                    await window.storageEngine.deleteBook(book.id);
                    await renderManageLibraryList();
                });
            }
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
