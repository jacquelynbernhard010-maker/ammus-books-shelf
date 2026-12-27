/**
 * Ammu's Bookshelf - Main Application Controller
 * Designed for effortless, senior-friendly reading on tablets & web,
 * with remote book uploads and progress sync via Supabase.
 */

document.addEventListener('DOMContentLoaded', async () => {
    const FALLBACK_COVERS = [
        'linear-gradient(135deg, #f3c6b6 0%, #e07a5f 100%)',
        'linear-gradient(135deg, #c5dfd0 0%, #81b29a 100%)',
        'linear-gradient(135deg, #f7dfaf 0%, #e3b261 100%)',
        'linear-gradient(135deg, #c7dfec 0%, #78a9c4 100%)',
        'linear-gradient(135deg, #dfd0dc 0%, #a5899f 100%)'
    ];

    const state = {
        activeShelf: 'all',
        searchQuery: '',
        books: [],
        allBooks: [],
        media: [],
        allMedia: [],
        selectedBook: null,
        selectedFile: null,
        detectedCoverUrl: '',
        customCoverUrl: ''
    };

    // DOM Elements
    const shelvesContainer = document.getElementById('shelvesContainer');
    const emptyState = document.getElementById('emptyState');
    const emptyStateTitle = document.getElementById('emptyStateTitle');
    const emptyStateSubtitle = document.getElementById('emptyStateSubtitle');
    const btnEmptyShowAll = document.getElementById('btnEmptyShowAll');
    const searchInput = document.getElementById('searchInput');
    const totalBooksCount = document.getElementById('totalBooksCount');
    const totalMediaCount = document.getElementById('totalMediaCount');
    const shelfNavList = document.getElementById('shelfNavList');
    const storageModeLabel = document.getElementById('storageModeLabel');
    const syncStatusBanner = document.getElementById('syncStatusBanner');

    const btnRefreshBooks = document.getElementById('btnRefreshBooks');
    const refreshSpinner = document.getElementById('refreshSpinner');
    const refreshBtnText = document.getElementById('refreshBtnText');

    // Read Modal
    const readModal = document.getElementById('readModal');
    const btnCloseReadModal = document.getElementById('btnCloseReadModal');
    const btnPutBack = document.getElementById('btnPutBack');
    const btnOpenReader = document.getElementById('btnOpenReader');
    const btnOpenReaderText = document.getElementById('btnOpenReaderText');
    const btnToggleFavorite = document.getElementById('btnToggleFavorite');
    const favoriteBtnText = document.getElementById('favoriteBtnText');
    const modalFavoriteIconImg = document.getElementById('modalFavoriteIconImg');

    // Manage Modal
    const manageModal = document.getElementById('manageModal');
    const btnOpenManage = document.getElementById('btnOpenManage');
    const btnCloseManageModal = document.getElementById('btnCloseManageModal');
    const manageBooksList = document.getElementById('manageBooksList');

    // Upload Form inside Manage Modal
    const uploadForm = document.getElementById('uploadForm');
    const bookFileInput = document.getElementById('bookFileInput');
    const dropZone = document.getElementById('dropZone');
    const fileBanner = document.getElementById('fileBanner');
    const fileNameLabel = document.getElementById('fileNameLabel');
    const btnRemoveFile = document.getElementById('btnRemoveFile');
    const bookTitleInput = document.getElementById('bookTitleInput');
    const bookAuthorInput = document.getElementById('bookAuthorInput');
    const btnSubmitUpload = document.getElementById('btnSubmitUpload');
    const uploadCoverPreviewSection = document.getElementById('uploadCoverPreviewSection');
    const uploadCoverThumb = document.getElementById('uploadCoverThumb');
    const uploadCoverPlaceholder = document.getElementById('uploadCoverPlaceholder');
    const useDetectedCoverCheckbox = document.getElementById('useDetectedCoverCheckbox');
    const customCoverInput = document.getElementById('customCoverInput');
    const customCoverUrlInput = document.getElementById('customCoverUrlInput');

    // Supabase Settings inside Manage Modal
    const supabaseStatusBadge = document.getElementById('supabaseStatusBadge');
    const supabaseUrlInput = document.getElementById('supabaseUrlInput');
    const supabaseKeyInput = document.getElementById('supabaseKeyInput');
    const supabaseTestMsg = document.getElementById('supabaseTestMsg');
    const btnSaveSupabase = document.getElementById('btnSaveSupabase');
    const btnClearSupabase = document.getElementById('btnClearSupabase');

    // --- Initialization ---
    await window.storageEngine.initIndexedDB();
    updateSupabaseUIStatus();
    await reloadData();

    // Re-render shelf grid smoothly on window resize
    let resizeTimer = null;
    window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            if (state.books.length > 0) renderShelves();
        }, 180);
    });

    // --- Event Listeners ---

    if (searchInput) {
        searchInput.addEventListener('input', async (e) => {
            state.searchQuery = e.target.value.trim();
            await fetchAndRenderBooks();
        });
    }

    if (shelfNavList) {
        shelfNavList.addEventListener('click', async (e) => {
            const pill = e.target.closest('.simple-filter-pill');
            if (!pill) return;
            shelfNavList.querySelectorAll('.simple-filter-pill').forEach(p => p.classList.remove('active'));
            pill.classList.add('active');
            state.activeShelf = pill.dataset.shelfId || 'all';
            await fetchAndRenderBooks();
        });
    }

    if (btnEmptyShowAll) {
        btnEmptyShowAll.addEventListener('click', async () => {
            state.activeShelf = 'all';
            state.searchQuery = '';
            if (searchInput) searchInput.value = '';
            shelfNavList.querySelectorAll('.simple-filter-pill').forEach(p => {
                p.classList.toggle('active', p.dataset.shelfId === 'all');
            });
            await fetchAndRenderBooks();
        });
    }

    if (btnRefreshBooks) {
        btnRefreshBooks.addEventListener('click', async () => {
            refreshSpinner.classList.remove('hidden');
            refreshBtnText.textContent = 'Checking...';
            btnRefreshBooks.disabled = true;
            await reloadData();
            refreshSpinner.classList.add('hidden');
            refreshBtnText.textContent = 'Check for New Books';
            btnRefreshBooks.disabled = false;
        });
    }

    // Read Modal Controls
    const closeReadModal = () => readModal.classList.remove('active');
    btnCloseReadModal.addEventListener('click', closeReadModal);
    btnPutBack.addEventListener('click', closeReadModal);
    readModal.addEventListener('click', (e) => {
        if (e.target === readModal) closeReadModal();
    });

    btnOpenReader.addEventListener('click', () => {
        if (!state.selectedBook) return;
        window.location.href = `reader.html?id=${encodeURIComponent(state.selectedBook.id)}`;
    });

    btnToggleFavorite.addEventListener('click', async () => {
        if (!state.selectedBook) return;
        const nextFav = !Boolean(state.selectedBook.is_favorite);
        state.selectedBook.is_favorite = nextFav;
        await window.storageEngine.updateBook(state.selectedBook.id, { is_favorite: nextFav });
        updateFavoriteButtonUI(nextFav);
        await fetchAndRenderBooks();
    });

    // Manage Modal Controls
    if (btnOpenManage) {
        btnOpenManage.addEventListener('click', () => {
            updateSupabaseUIStatus();
            renderManageBooksList();
            manageModal.classList.add('active');
        });
    }

    const closeManageModal = () => manageModal.classList.remove('active');
    btnCloseManageModal.addEventListener('click', closeManageModal);
    manageModal.addEventListener('click', (e) => {
        if (e.target === manageModal) closeManageModal();
    });

    // File Upload Dropzone
    dropZone.addEventListener('click', () => bookFileInput.click());
    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('bg-[#f8f2e2]');
    });
    dropZone.addEventListener('dragleave', () => {
        dropZone.classList.remove('bg-[#f8f2e2]');
    });
    dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('bg-[#f8f2e2]');
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            handleFileSelected(e.dataTransfer.files[0]);
        }
    });
    bookFileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
            handleFileSelected(e.target.files[0]);
        }
    });
    btnRemoveFile.addEventListener('click', resetUploadForm);

    if (customCoverInput) {
        customCoverInput.addEventListener('change', (e) => {
            const imgFile = e.target.files[0];
            if (!imgFile) return;
            const reader = new FileReader();
            reader.onload = (ev) => {
                state.customCoverUrl = ev.target.result;
                if (customCoverUrlInput) customCoverUrlInput.value = '';
                if (useDetectedCoverCheckbox) useDetectedCoverCheckbox.checked = true;
                updateUploadCoverPreview(state.customCoverUrl);
            };
            reader.readAsDataURL(imgFile);
        });
    }

    if (customCoverUrlInput) {
        customCoverUrlInput.addEventListener('input', () => {
            const url = customCoverUrlInput.value.trim();
            if (url) {
                state.customCoverUrl = '';
                if (useDetectedCoverCheckbox) useDetectedCoverCheckbox.checked = true;
                updateUploadCoverPreview(url);
            } else {
                const activeCover = state.customCoverUrl || state.detectedCoverUrl;
                updateUploadCoverPreview(useDetectedCoverCheckbox && useDetectedCoverCheckbox.checked ? activeCover : '');
            }
        });
    }

    if (useDetectedCoverCheckbox) {
        useDetectedCoverCheckbox.addEventListener('change', () => {
            const pastedUrl = customCoverUrlInput ? customCoverUrlInput.value.trim() : '';
            const activeCover = pastedUrl || state.customCoverUrl || state.detectedCoverUrl;
            updateUploadCoverPreview(useDetectedCoverCheckbox.checked ? activeCover : '');
        });
    }

    uploadForm.addEventListener('submit', handleUploadSubmit);

    // Supabase Connection Save / Test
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
            supabaseTestMsg.textContent = 'Connected! Syncing books from Supabase...';
            supabaseTestMsg.classList.add('bg-green-100', 'text-green-800');
            updateSupabaseUIStatus();
            await reloadData();
            renderManageBooksList();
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
        await reloadData();
        renderManageBooksList();
    });

    // --- Core Functions ---

    function updateSupabaseUIStatus() {
        const cfg = window.storageEngine.getSupabaseConfig();
        if (supabaseUrlInput && !supabaseUrlInput.value) supabaseUrlInput.value = cfg.url || '';
        if (supabaseKeyInput && !supabaseKeyInput.value) supabaseKeyInput.value = cfg.key || '';

        if (cfg.isEnabled) {
            storageModeLabel.textContent = 'Cloud Sync Active';
            if (supabaseStatusBadge) {
                supabaseStatusBadge.textContent = 'Connected';
                supabaseStatusBadge.className = 'text-xs font-bold px-2.5 py-1 rounded-full border border-[#2c221e] bg-[#d8f3dc] text-[#1b4332]';
            }
        } else {
            storageModeLabel.textContent = 'Local Mode';
            if (supabaseStatusBadge) {
                supabaseStatusBadge.textContent = 'Not Connected';
                supabaseStatusBadge.className = 'text-xs font-bold px-2.5 py-1 rounded-full border border-[#2c221e] bg-[#faedcd] text-[#5c4a3e]';
            }
        }
    }

    async function reloadData() {
        await fetchAndRenderBooks();
    }

    async function fetchAndRenderBooks() {
        const [allBooks, allMedia] = await Promise.all([
            window.storageEngine.getBooks('all', ''),
            window.storageEngine.getMediaList('', false)
        ]);
        state.allBooks = allBooks;
        state.allMedia = allMedia;
        if (totalBooksCount) totalBooksCount.textContent = state.allBooks.length;
        if (totalMediaCount) totalMediaCount.textContent = state.allMedia.length;

        if (state.activeShelf === 'media') {
            state.books = [];
            state.media = await window.storageEngine.getMediaList(state.searchQuery, false);
        } else {
            state.media = [];
            state.books = await window.storageEngine.getBooks(state.activeShelf, state.searchQuery);
        }

        if (window.storageEngine.lastSyncError) {
            syncStatusBanner.textContent = 'Offline mode — showing items saved on this device.';
            syncStatusBanner.classList.remove('hidden');
            if (navigator.onLine && !state._syncRetryScheduled) {
                state._syncRetryScheduled = true;
                setTimeout(() => {
                    if (navigator.onLine && window.storageEngine.lastSyncError) {
                        reloadData();
                    }
                }, 2500);
            }
        } else {
            state._syncRetryScheduled = false;
            syncStatusBanner.classList.add('hidden');
        }

        const activeItemsCount = state.activeShelf === 'media' ? state.media.length : state.books.length;

        if (activeItemsCount === 0) {
            shelvesContainer.innerHTML = '';
            emptyState.classList.remove('hidden');

            if (state.searchQuery) {
                emptyStateTitle.textContent = 'No matching items found';
                emptyStateSubtitle.textContent = `We couldn't find anything matching "${state.searchQuery}".`;
                btnEmptyShowAll.classList.remove('hidden');
            } else if (state.activeShelf === 'media') {
                emptyStateTitle.textContent = 'No movies or shows yet';
                emptyStateSubtitle.textContent = 'Movies and TV series added for you will appear right here.';
                btnEmptyShowAll.classList.remove('hidden');
            } else if (state.activeShelf === '1') {
                emptyStateTitle.textContent = 'No books in progress';
                emptyStateSubtitle.textContent = 'Open any book from "Books" to start reading.';
                btnEmptyShowAll.classList.remove('hidden');
            } else if (state.activeShelf === '2') {
                emptyStateTitle.textContent = 'No favorite books yet';
                emptyStateSubtitle.textContent = 'Tap any book and choose "Add to Favorites" to keep it here.';
                btnEmptyShowAll.classList.remove('hidden');
            } else {
                emptyStateTitle.textContent = 'No books on the shelf yet';
                emptyStateSubtitle.textContent = 'New books uploaded for you will appear right here automatically.';
                btnEmptyShowAll.classList.add('hidden');
            }
        } else {
            emptyState.classList.add('hidden');
            renderShelves();
        }
    }

    function getColumnsPerShelf() {
        const w = window.innerWidth;
        if (w >= 960) return 4;
        if (w >= 640) return 3;
        return 2;
    }

    function renderShelves() {
        shelvesContainer.innerHTML = '';
        const perRow = getColumnsPerShelf();
        const isMediaTab = state.activeShelf === 'media';
        const items = isMediaTab ? state.media : state.books;

        const bookcase = document.createElement('div');
        bookcase.className = 'simple-bookcase';

        const crown = document.createElement('div');
        crown.className = 'simple-bookcase-crown';
        bookcase.appendChild(crown);

        for (let i = 0; i < items.length; i += perRow) {
            const rowItems = items.slice(i, i + perRow);

            const bay = document.createElement('div');
            bay.className = 'simple-shelf-bay';

            rowItems.forEach((item, idx) => {
                if (isMediaTab) {
                    bay.appendChild(createMediaCard(item, i + idx));
                } else {
                    bay.appendChild(createBookCard(item, i + idx));
                }
            });

            const plank = document.createElement('div');
            plank.className = 'simple-wooden-plank';

            bookcase.appendChild(bay);
            bookcase.appendChild(plank);
        }

        shelvesContainer.appendChild(bookcase);
    }

    function createMediaCard(item, index) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'simple-book-card';

        const isSeries = item.media_type === 'series';
        const epCount = Array.isArray(item.episodes) ? item.episodes.length : 0;
        const badgeText = isSeries ? `Series (${epCount} ${epCount === 1 ? 'Episode' : 'Episodes'})` : 'Movie';

        const coverDiv = document.createElement('div');
        coverDiv.className = 'simple-book-cover';

        if (item.poster_url) {
            coverDiv.style.backgroundImage = `url("${item.poster_url}")`;
        } else {
            coverDiv.style.background = FALLBACK_COVERS[index % FALLBACK_COVERS.length];
            const fallbackBox = document.createElement('div');
            fallbackBox.className = 'bg-[#fffdf7]/95 border-2 border-[#2c221e] rounded-lg p-3 text-center w-full shadow-sm';
            fallbackBox.innerHTML = `
                <div class="font-lora font-bold text-sm sm:text-base text-[#2c221e] leading-snug line-clamp-3">${escapeHtml(item.title)}</div>
                <div class="w-8 h-[1px] bg-[#2c221e]/30 mx-auto my-1.5"></div>
                <div class="text-xs font-bold text-[#b55a30]">${badgeText}</div>
            `;
            coverDiv.appendChild(fallbackBox);
        }

        const infoDiv = document.createElement('div');
        infoDiv.className = 'flex-1 flex flex-col justify-between w-full';
        infoDiv.innerHTML = `
            <div>
                <div class="simple-book-title">${escapeHtml(item.title)}</div>
                <div class="simple-book-author">${badgeText}</div>
            </div>
            <div class="mt-2.5">
                <span class="inline-block text-xs font-bold px-2.5 py-1 rounded-full border border-[#2c221e]/40 bg-[#faedcd] text-[#2c221e]">
                    Tap to Watch
                </span>
            </div>
        `;

        card.appendChild(coverDiv);
        card.appendChild(infoDiv);
        card.addEventListener('click', () => {
            window.location.href = `watch.html?id=${encodeURIComponent(item.id)}`;
        });
        return card;
    }

    function createBookCard(book, index) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'simple-book-card';

        const prog = Math.round(book.reading_progress || 0);
        let statusLabel = 'New Book';
        let statusClass = 'bg-[#e9f5db] text-[#2c221e]';
        if (prog >= 98) {
            statusLabel = 'Finished';
            statusClass = 'bg-[#d8f3dc] text-[#1b4332]';
        } else if (prog > 0) {
            statusLabel = `${prog}% Read`;
            statusClass = 'bg-[#faedcd] text-[#7f4f24]';
        }

        const coverDiv = document.createElement('div');
        coverDiv.className = 'simple-book-cover';

        if (book.cover_url) {
            coverDiv.style.backgroundImage = `url("${book.cover_url}")`;
        } else {
            coverDiv.style.background = FALLBACK_COVERS[index % FALLBACK_COVERS.length];
            const fallbackBox = document.createElement('div');
            fallbackBox.className = 'bg-[#fffdf7]/95 border-2 border-[#2c221e] rounded-lg p-3 text-center w-full shadow-sm';
            fallbackBox.innerHTML = `
                <div class="font-lora font-bold text-sm sm:text-base text-[#2c221e] leading-snug line-clamp-3">${escapeHtml(book.title)}</div>
                <div class="w-8 h-[1px] bg-[#2c221e]/30 mx-auto my-1.5"></div>
                <div class="font-lora italic text-xs text-[#5c4a3e] truncate">${escapeHtml(book.author || 'Unknown Author')}</div>
            `;
            coverDiv.appendChild(fallbackBox);
        }

        if (book.is_favorite) {
            const favBadge = document.createElement('span');
            favBadge.className = 'absolute top-2 right-2 w-8 h-8 rounded-full bg-[#fffdf7] border-2 border-[#2c221e] flex items-center justify-center shadow-sm';
            favBadge.title = 'Favorite';
            favBadge.innerHTML = '<img src="assets/images/icons/star.png" alt="Favorite" class="w-4 h-4 pixel-art-img">';
            coverDiv.appendChild(favBadge);
        }

        const infoDiv = document.createElement('div');
        infoDiv.className = 'flex-1 flex flex-col justify-between w-full';
        infoDiv.innerHTML = `
            <div>
                <div class="simple-book-title">${escapeHtml(book.title)}</div>
                <div class="simple-book-author">${escapeHtml(book.author || 'Unknown Author')}</div>
            </div>
            <div class="mt-2.5">
                <div class="flex items-center justify-between gap-1.5 mb-1">
                    <span class="text-xs font-bold px-2 py-0.5 rounded-full border border-[#2c221e]/40 ${statusClass}">${statusLabel}</span>
                    ${book.file_blob ? '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#e9f5db] text-[#2d6a4f] border border-[#2d6a4f]/30">Offline</span>' : ''}
                </div>
                <div class="w-full h-2 bg-[#ede2cf] rounded-full border border-[#2c221e]/50 overflow-hidden">
                    <div class="h-full bg-[#e07a5f] rounded-full" style="width: ${prog}%;"></div>
                </div>
            </div>
        `;

        card.appendChild(coverDiv);
        card.appendChild(infoDiv);
        card.addEventListener('click', () => openBookModal(book, index));
        return card;
    }

    function openBookModal(book, index = 0) {
        state.selectedBook = book;

        document.getElementById('modalFileType').textContent = (book.file_type || 'EPUB').toUpperCase();
        document.getElementById('modalBookTitle').textContent = book.title;
        document.getElementById('modalBookAuthor').textContent = book.author || 'Unknown Author';
        document.getElementById('modalDetailTitle').textContent = book.title;
        document.getElementById('modalDetailAuthor').textContent = `by ${book.author || 'Unknown Author'}`;

        const prog = Math.round(book.reading_progress || 0);
        const progTextEl = document.getElementById('modalProgText');
        if (prog >= 98) {
            progTextEl.textContent = 'Finished!';
        } else if (prog > 0) {
            progTextEl.textContent = `${prog}% read`;
        } else {
            progTextEl.textContent = 'Not started yet';
        }
        document.getElementById('modalProgFill').style.width = `${prog}%`;
        btnOpenReaderText.textContent = prog > 0 && prog < 98 ? 'Continue Reading' : 'Start Reading';

        const modalCover = document.getElementById('modalCover');
        const titleBox = document.getElementById('modalCoverTitleBox');
        if (book.cover_url) {
            modalCover.style.background = '';
            modalCover.style.backgroundImage = `url("${book.cover_url}")`;
            modalCover.style.backgroundSize = 'cover';
            modalCover.style.backgroundPosition = 'center';
            titleBox.classList.add('hidden');
        } else {
            modalCover.style.backgroundImage = '';
            modalCover.style.background = FALLBACK_COVERS[index % FALLBACK_COVERS.length];
            titleBox.classList.remove('hidden');
        }

        updateFavoriteButtonUI(Boolean(book.is_favorite));
        readModal.classList.add('active');

        const offlineBadgeEl = document.getElementById('modalOfflineStatus');
        if (offlineBadgeEl) {
            if (book.file_blob) {
                offlineBadgeEl.textContent = 'Saved offline ✓';
                offlineBadgeEl.className = 'text-xs font-bold px-2.5 py-0.5 rounded-full border border-[#2d6a4f]/30 bg-[#e9f5db] text-[#2d6a4f]';
            } else if (book.file_url) {
                offlineBadgeEl.textContent = 'Saving for offline...';
                offlineBadgeEl.className = 'text-xs font-bold px-2.5 py-0.5 rounded-full border border-[#7f4f24]/30 bg-[#faedcd] text-[#7f4f24]';
                const targetId = String(book.id);
                window.storageEngine.ensureBookCached(book).then((blob) => {
                    if (blob) {
                        if (state.selectedBook && String(state.selectedBook.id) === targetId) {
                            offlineBadgeEl.textContent = 'Saved offline ✓';
                            offlineBadgeEl.className = 'text-xs font-bold px-2.5 py-0.5 rounded-full border border-[#2d6a4f]/30 bg-[#e9f5db] text-[#2d6a4f]';
                        }
                        renderShelf();
                    } else if (state.selectedBook && String(state.selectedBook.id) === targetId) {
                        offlineBadgeEl.textContent = 'Needs internet to download';
                        offlineBadgeEl.className = 'text-xs font-bold px-2.5 py-0.5 rounded-full border border-[#9b2226]/30 bg-[#fde2e4] text-[#9b2226]';
                    }
                }).catch(() => {
                    if (state.selectedBook && String(state.selectedBook.id) === targetId) {
                        offlineBadgeEl.textContent = 'Needs internet to download';
                        offlineBadgeEl.className = 'text-xs font-bold px-2.5 py-0.5 rounded-full border border-[#9b2226]/30 bg-[#fde2e4] text-[#9b2226]';
                    }
                });
            } else {
                offlineBadgeEl.textContent = 'Unavailable offline';
                offlineBadgeEl.className = 'text-xs font-bold px-2.5 py-0.5 rounded-full border border-[#2c221e]/30 bg-[#ede2cf] text-[#5c4a3e]';
            }
        }
    }

    function updateFavoriteButtonUI(isFav) {
        if (isFav) {
            favoriteBtnText.textContent = 'Favorited';
            btnToggleFavorite.classList.add('bg-[#fff3cd]');
            if (modalFavoriteIconImg) modalFavoriteIconImg.style.opacity = '1';
        } else {
            favoriteBtnText.textContent = 'Add to Favorites';
            btnToggleFavorite.classList.remove('bg-[#fff3cd]');
            if (modalFavoriteIconImg) modalFavoriteIconImg.style.opacity = '0.5';
        }
    }

    // --- Upload & Manage Helpers ---

    async function handleFileSelected(file) {
        const ext = file.name.split('.').pop().toLowerCase();
        if (!['epub', 'pdf', 'mobi', 'azw', 'azw3'].includes(ext)) {
            alert('Please choose an .epub, .pdf, or .mobi book file.');
            return;
        }

        state.selectedFile = file;
        state.detectedCoverUrl = '';
        state.customCoverUrl = '';

        fileNameLabel.textContent = file.name;
        fileBanner.classList.remove('hidden');
        dropZone.classList.add('hidden');

        bookTitleInput.value = file.name.replace(/\.[^/.]+$/, '').replace(/_/g, ' ');
        bookAuthorInput.value = '';

        if (ext === 'epub' && window.EpubExtractor) {
            try {
                const meta = await window.EpubExtractor.extract(file);
                if (meta.title) bookTitleInput.value = meta.title;
                if (meta.author) bookAuthorInput.value = meta.author;
                if (meta.coverUrl) state.detectedCoverUrl = meta.coverUrl;
            } catch (err) {
                console.warn('EPUB metadata extraction failed:', err);
            }
        } else if (['mobi', 'azw', 'azw3'].includes(ext) && window.MobiParser) {
            try {
                const meta = await window.MobiParser.extractMetadata(file);
                if (meta.title) bookTitleInput.value = meta.title;
                if (meta.author) bookAuthorInput.value = meta.author;
                if (meta.coverUrl) state.detectedCoverUrl = meta.coverUrl;
            } catch (err) {
                console.warn('MOBI metadata extraction failed:', err);
            }
        }

        uploadCoverPreviewSection.classList.remove('hidden');
        if (useDetectedCoverCheckbox) useDetectedCoverCheckbox.checked = Boolean(state.detectedCoverUrl);
        updateUploadCoverPreview(state.detectedCoverUrl);
    }

    function updateUploadCoverPreview(url) {
        if (url) {
            uploadCoverThumb.style.backgroundImage = `url("${url}")`;
            uploadCoverPlaceholder.classList.add('hidden');
        } else {
            uploadCoverThumb.style.backgroundImage = '';
            uploadCoverPlaceholder.classList.remove('hidden');
        }
    }

    function resetUploadForm() {
        state.selectedFile = null;
        state.detectedCoverUrl = '';
        state.customCoverUrl = '';
        uploadForm.reset();
        fileBanner.classList.add('hidden');
        dropZone.classList.remove('hidden');
        uploadCoverPreviewSection.classList.add('hidden');
        updateUploadCoverPreview('');
    }

    async function handleUploadSubmit(e) {
        e.preventDefault();
        if (!state.selectedFile) {
            alert('Please select a book file first.');
            return;
        }

        const originalText = btnSubmitUpload.textContent;
        btnSubmitUpload.textContent = 'Uploading Book...';
        btnSubmitUpload.disabled = true;

        try {
            const pastedUrl = customCoverUrlInput ? customCoverUrlInput.value.trim() : '';
            let finalCover = '';
            if (pastedUrl) {
                finalCover = pastedUrl;
            } else if (useDetectedCoverCheckbox && useDetectedCoverCheckbox.checked) {
                finalCover = state.customCoverUrl || state.detectedCoverUrl || '';
            }

            await window.storageEngine.saveBook({
                file: state.selectedFile,
                title: bookTitleInput.value.trim(),
                author: bookAuthorInput.value.trim() || 'Unknown Author',
                cover_url: finalCover
            });

            resetUploadForm();
            await reloadData();
            renderManageBooksList();
            alert('Book uploaded! It is now on Ammu\'s bookshelf.');
        } catch (err) {
            console.error('Upload failed:', err);
            alert('Upload failed: ' + (err.message || err));
        } finally {
            btnSubmitUpload.textContent = originalText;
            btnSubmitUpload.disabled = false;
        }
    }

    function renderManageBooksList() {
        if (!manageBooksList) return;
        manageBooksList.innerHTML = '';

        if (state.allBooks.length === 0) {
            manageBooksList.innerHTML = '<p class="text-sm text-[#786457]">No books on the shelf yet.</p>';
            return;
        }

        state.allBooks.forEach(book => {
            const row = document.createElement('div');
            row.className = 'flex items-center justify-between gap-3 p-2.5 bg-white border border-[#d8c7b5] rounded-lg';
            row.innerHTML = `
                <div class="min-w-0 flex-1">
                    <div class="font-bold text-sm text-[#2c221e] truncate">${escapeHtml(book.title)}</div>
                    <div class="text-xs text-[#6b584d] truncate">${escapeHtml(book.author || 'Unknown Author')} • ${(book.file_type || '').toUpperCase()}</div>
                </div>
                <button type="button" class="btn-remove-book hand-btn hand-btn-sm bg-[#fde8e8] text-[#9b1c1c] text-xs font-bold px-3 py-1 flex-shrink-0">
                    Remove
                </button>
            `;
            row.querySelector('.btn-remove-book').addEventListener('click', async () => {
                if (!confirm(`Remove "${book.title}" from Ammu's bookshelf?`)) return;
                try {
                    await window.storageEngine.deleteBook(book.id);
                    await reloadData();
                    renderManageBooksList();
                } catch (err) {
                    alert('Could not remove book: ' + (err.message || err));
                }
            });
            manageBooksList.appendChild(row);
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

    // Auto-reconnect when switching Wi-Fi or coming back online
    window.addEventListener('online', () => {
        state._syncRetryScheduled = false;
        setTimeout(() => {
            reloadData();
        }, 800);
    });

    window.addEventListener('offline', () => {
        syncStatusBanner.textContent = 'Offline mode — showing items saved on this device.';
        syncStatusBanner.classList.remove('hidden');
    });

    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && navigator.onLine && window.storageEngine.lastSyncError) {
            state._syncRetryScheduled = false;
            reloadData();
        }
    });
});
