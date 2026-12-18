
// IndexedDB wrapper for emote storage - stores blobs directly as values
const emoteDB = {
  db: null,
  dbName: 'MojifyEmotes',
  version: 5,

  async init() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.version);

      request.onerror = () => reject(request.error);

      request.onsuccess = () => {
        this.db = request.result;
        resolve();
      };

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        // Create emote blobs object store (stores blob directly as value)
        if (!db.objectStoreNames.contains('emoteBlobs')) {
          db.createObjectStore('emoteBlobs');
        }

        // Create emote metadata object store
        if (!db.objectStoreNames.contains('emoteMetadata')) {
          const metadataStore = db.createObjectStore('emoteMetadata', { keyPath: 'key' });
          metadataStore.createIndex('channel', 'channel', { unique: false });
          metadataStore.createIndex('url', 'url', { unique: false });
          metadataStore.createIndex('timestamp', 'timestamp', { unique: false });
        }

        if (db.objectStoreNames.contains('emoteSources')) {
          db.deleteObjectStore('emoteSources');
        }
      };
    });
  },

  async getEmote(key) {
    if (!this.db) await this.init();

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['emoteBlobs', 'emoteMetadata'], 'readonly');
      const blobsStore = transaction.objectStore('emoteBlobs');
      const metadataStore = transaction.objectStore('emoteMetadata');

      let blob = null;
      let metadataResult = null;
      let blobComplete = false;
      let metadataComplete = false;

      const checkComplete = () => {
        if (blobComplete && metadataComplete) {
          if (blob && metadataResult) {
            // Validate blob
            if (!(blob instanceof Blob) || blob.size === 0) {
              console.error(`[IndexedDB] Emote ${key} has corrupted or missing blob`);
              resolve(null);
              return;
            }
            // Return combined result with blob directly accessible
            resolve({
              key: key,
              blob: blob,
              ...metadataResult
            });
          } else {
            resolve(null);
          }
        }
      };

      // Get blob directly (it's stored as the value)
      const blobRequest = blobsStore.get(key);
      blobRequest.onsuccess = () => {
        blob = blobRequest.result;
        blobComplete = true;
        checkComplete();
      };
      blobRequest.onerror = () => {
        console.error(`[IndexedDB] Failed to retrieve blob for ${key}:`, blobRequest.error);
        blobComplete = true;
        checkComplete();
      };

      // Get metadata
      const metadataRequest = metadataStore.get(key);
      metadataRequest.onsuccess = () => {
        metadataResult = metadataRequest.result;
        metadataComplete = true;
        checkComplete();
      };
      metadataRequest.onerror = () => {
        console.error(`[IndexedDB] Failed to retrieve metadata for ${key}:`, metadataRequest.error);
        metadataComplete = true;
        checkComplete();
      };
    });
  },

  async getAllEmotes() {
    if (!this.db) await this.init();

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['emoteBlobs', 'emoteMetadata'], 'readonly');
      const blobsStore = transaction.objectStore('emoteBlobs');
      const metadataStore = transaction.objectStore('emoteMetadata');

      // First get all metadata
      const metadataRequest = metadataStore.getAll();
      metadataRequest.onsuccess = () => {
        const metadataResults = metadataRequest.result || [];

        if (metadataResults.length === 0) {
          resolve([]);
          return;
        }

        const results = [];
        let completed = 0;

        // Get blobs for each metadata entry
        metadataResults.forEach(metadata => {
          const blobRequest = blobsStore.get(metadata.key);
          blobRequest.onsuccess = () => {
            const blob = blobRequest.result;
            if (blob && blob instanceof Blob) {
              results.push({
                ...metadata,
                blob: blob
              });
            }
            completed++;
            if (completed === metadataResults.length) {
              resolve(results);
            }
          };
          blobRequest.onerror = () => {
            completed++;
            if (completed === metadataResults.length) {
              resolve(results);
            }
          };
        });
      };
      metadataRequest.onerror = () => reject(metadataRequest.error);
    });
  },

  async getAllEmoteMetadata() {
    if (!this.db) await this.init();

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['emoteMetadata'], 'readonly');
      const metadataStore = transaction.objectStore('emoteMetadata');
      const request = metadataStore.getAll();

      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  },

  async storeEmote(key, url, blob, metadata = {}) {
    if (!this.db) await this.init();

    // Validate blob before storing
    if (!blob || !(blob instanceof Blob) || blob.size === 0) {
      console.error(`[IndexedDB] Cannot store emote ${key}: invalid or empty blob`);
      throw new Error(`Invalid blob for emote ${key}`);
    }

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['emoteBlobs', 'emoteMetadata'], 'readwrite');
      const blobsStore = transaction.objectStore('emoteBlobs');
      const metadataStore = transaction.objectStore('emoteMetadata');

      // Store metadata separately
      const metadataData = {
        key: key,
        url: url,
        filename: key + (blob.type === 'image/gif' ? '.gif' : '.png'),
        mimeType: blob.type || 'image/png',
        size: blob.size,
        timestamp: Date.now(),
        ...metadata
      };

      let blobStored = false;
      let metadataStored = false;

      const checkComplete = () => {
        if (blobStored && metadataStored) {
          resolve();
        }
      };

      // Store blob directly as value (key-value pair)
      const blobRequest = blobsStore.put(blob, key);
      blobRequest.onsuccess = () => {
        blobStored = true;
        checkComplete();
      };
      blobRequest.onerror = () => {
        console.error(`[IndexedDB] Failed to store blob for ${key}:`, blobRequest.error);
        reject(blobRequest.error);
      };

      // Store metadata
      const metadataRequest = metadataStore.put(metadataData);
      metadataRequest.onsuccess = () => {
        metadataStored = true;
        checkComplete();
      };
      metadataRequest.onerror = () => {
        console.error(`[IndexedDB] Failed to store metadata for ${key}:`, metadataRequest.error);
        reject(metadataRequest.error);
      };
    });
  },

  async clearAll() {
    if (!this.db) await this.init();

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['emoteBlobs', 'emoteMetadata'], 'readwrite');
      const blobsStore = transaction.objectStore('emoteBlobs');
      const metadataStore = transaction.objectStore('emoteMetadata');

      let blobsCleared = false;
      let metadataCleared = false;

      const checkComplete = () => {
        if (blobsCleared && metadataCleared) {
          resolve();
        }
      };

      // Clear blobs
      const blobsRequest = blobsStore.clear();
      blobsRequest.onsuccess = () => {
        blobsCleared = true;
        checkComplete();
      };
      blobsRequest.onerror = () => {
        blobsCleared = true; // Continue even if clear fails
        checkComplete();
      };

      // Clear metadata
      const metadataRequest = metadataStore.clear();
      metadataRequest.onsuccess = () => {
        metadataCleared = true;
        checkComplete();
      };
      metadataRequest.onerror = () => {
        metadataCleared = true; // Continue even if clear fails
        checkComplete();
      };
    });
  }
};

document.addEventListener('DOMContentLoaded', () => {
  // version chip reads the manifest so it can never go stale again
  const versionChip = document.querySelector('.version-chip');
  if (versionChip) versionChip.textContent = `v${chrome.runtime.getManifest().version}`;

  // DOM elements
  const channelIdsInput = document.getElementById('channel-ids');
  const saveButton = document.getElementById('save-button');
  const downloadButton = document.getElementById('download-button');
  const refreshSourceButton = document.getElementById('refresh-source-button');
  const refreshSourceLabel = document.getElementById('refresh-source-label');
  const stopDownloadButton = document.getElementById('stop-download-button');
  const emoteStats = document.querySelector('.emote-stats-compact');
  const emotesTabPane = document.getElementById('emotes-tab');
  const emoteGrid = document.getElementById('emote-grid');
  const emoteCount = document.getElementById('emote-count');
  const noEmotesMessage = document.getElementById('no-emotes-message');
  const paginationContainer = document.getElementById('pagination');
  const paginationPrevBtn = document.getElementById('pagination-prev');
  const paginationNextBtn = document.getElementById('pagination-next');
  const paginationInfo = document.getElementById('pagination-info');
  const searchInput = document.getElementById('search-emotes');
  const sortSelect = document.getElementById('emote-sort');
  const sortToolbar = document.querySelector('.sort-toolbar');
  const scopeToggle = document.getElementById('scope-toggle');
  const scopeCurrentLabel = document.getElementById('scope-current-label');
  const channelFilterBar = document.getElementById('channel-filter-bar');
  const discordImportPanel = document.getElementById('discord-import-panel');
  const discordImportButton = document.getElementById('discord-import-button');
  const discordImportProgress = document.getElementById('discord-import-progress');
  const discordImportProgressText = document.getElementById('discord-import-progress-text');
  const discordImportProgressCount = document.getElementById('discord-import-progress-count');
  const discordImportProgressFill = document.getElementById('discord-import-progress-fill');
  const telegramImportPanel = document.getElementById('telegram-import-panel');
  const telegramStickerSetInput = document.getElementById('telegram-sticker-set-input');
  const telegramImportButton = document.getElementById('telegram-import-button');
  const telegramImportProgress = document.getElementById('telegram-import-progress');
  const telegramImportProgressText = document.getElementById('telegram-import-progress-text');
  const telegramImportProgressCount = document.getElementById('telegram-import-progress-count');
  const telegramImportProgressFill = document.getElementById('telegram-import-progress-fill');
  const mediaTabButtons = document.querySelectorAll('.media-tab-btn');
  const tabButtons = document.querySelectorAll('.tab-btn');
  const tabPanes = document.querySelectorAll('.tab-pane');
  const tabIndicator = document.querySelector('.tab-indicator');
  // Remove this line as it's declared too early

  // Progress and storage elements
  const downloadProgress = document.getElementById('download-progress');
  const progressText = document.getElementById('progress-text');
  const progressCount = document.getElementById('progress-count');
  const progressFill = document.getElementById('progress-fill');
  const channelManagement = document.getElementById('channel-management');
  const channelList = document.getElementById('channel-list');
  const refreshAllSourcesButton = document.getElementById('refresh-all-sources');
  const totalEmotesCount = document.getElementById('total-emotes-count');
  const storageUsed = document.getElementById('storage-used');
  const channelsCount = document.getElementById('channels-count');
  const clearAllStorageBtn = document.getElementById('clear-all-storage');
  const cleanOrphansBtn = document.getElementById('clean-orphans');
  const recentGrid = document.getElementById('recent-grid');
  const recentEmptyState = document.getElementById('recent-empty-state');
  const recentCount = document.getElementById('recent-count');
  const recentSearchInput = document.getElementById('search-recent');
  const recentPagination = document.getElementById('recent-pagination');
  const recentPaginationPrev = document.getElementById('recent-pagination-prev');
  const recentPaginationNext = document.getElementById('recent-pagination-next');
  const recentPaginationInfo = document.getElementById('recent-pagination-info');
  const sendEmoteNameToggle = document.getElementById('send-emote-name-toggle');

  // Constants
  const ITEMS_PER_PAGE = 30;
  const RECENT_ITEMS_LIMIT = 150;
  const RECENT_ITEMS_INITIAL_RENDER = 48;
  const RECENT_ITEMS_PAGE_SIZE = 48;

  // Video intersection observer for lazy playback
  let videoObserver = null;

  function initVideoObserver() {
    if (videoObserver) return videoObserver;

    videoObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        const video = entry.target;
        if (entry.isIntersecting) {
          // Video is visible, try to play
          if (video.paused) {
            video.play().catch(() => {});
          }
        } else {
          // Video is not visible, pause to save resources
          if (!video.paused) {
            video.pause();
          }
        }
      });
    }, {
      threshold: 0.1, // Play when at least 10% visible
      rootMargin: '50px' // Start loading slightly before entering viewport
    });

    return videoObserver;
  }
  const SEND_EMOTE_NAME_SETTING_KEY = 'sendEmoteNameWithMedia';

  // State variables
  let allEmotes = {};
  let channels = [];
  let displayedEmotes = [];
  let currentPage = 1;
  let searchTerm = '';
  let activeMediaTab = 'all';
  let activeSortMode = 'source';
  let activeChannelFilter = 'all';
  let giphyResults = [];
  let klipyResults = [];
  let pixabayResults = [];
  let translatedTwitchUserId = '';
  let giphySearchTimeout = null;
  let emoteDataMap = new Map();
  let channelManagementRenderToken = 0;
  let lastChannelManagementRefreshAt = 0;
  let progressPollInterval = null;
  let discordImportPollInterval = null;
  let telegramImportPollInterval = null;
  let telegramImportPollingInFlight = false;
  let telegramImportLibraryRefreshTimer = null;
  let telegramImportLibraryRefreshInFlight = false;
  let lastTelegramImportRenderedCount = 0;
  let downloadCompletionHandled = false;
  let discordImportCompletionHandled = false;
  let telegramImportCompletionHandled = false;
  let recentItems = [];
  let visibleRecentItemCount = RECENT_ITEMS_INITIAL_RENDER;
  let recentSearchTerm = '';
  let favoriteEmotes = new Set();
  let sendEmoteNameWithMedia = true;
  let emoteLibraryLoaded = false;
  let emoteLibraryLoadingPromise = null;
  let emoteGridDirty = true;
  let settingsPanelsDirty = true;
  let expandedChannelSetsKey = '';
  let scopeDrawerOpen = false;
  const collapsedChannelTreeNodes = new Set();
  let pendingBranchAnimKey = '';
  const channelEmoteSetCache = new Map();
  const emoteObjectUrlCache = new Map();
  const emoteBlobHydrationPromises = new Map();

  function runPopupTask(label, task) {
    try {
      const result = task();
      if (result && typeof result.catch === 'function') {
        result.catch((error) => {
          console.warn(`[Mojify] Popup startup task failed (${label}):`, error);
        });
      }
    } catch (error) {
      console.warn(`[Mojify] Popup startup task failed (${label}):`, error);
    }
  }

  function isElementVisible(element) {
    if (!element) return false;
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && element.offsetParent !== null;
  }

  // focus whichever search input belongs to the visible tab — the recents
  // search on the recents tab, the emotes search on the emotes tab (#4).
  // the popup opens on recents, so without this the first thing the user
  // has to do after opening it is click the search bar.
  function focusSearchInputIfVisible() {
    const target = isTabActive('recent')
      ? recentSearchInput
      : isTabActive('emotes')
        ? searchInput
        : null;
    if (!target || !isElementVisible(target)) return;

    try {
      target.focus({ preventScroll: true });
    } catch (error) {
      console.warn('[Mojify] Failed to focus popup search input:', error);
    }
  }

  function isTabActive(tabName) {
    return document.getElementById(`${tabName}-tab`)?.classList.contains('active') || false;
  }

  function renderEmoteLoadingState(message = 'Loading emotes...') {
    if (!emoteGrid) return;
    emoteGrid.innerHTML = `
      <div class="no-emotes-message" style="grid-column: 1 / -1;">
        <p>${message}</p>
      </div>
    `;
    noEmotesMessage.style.display = 'none';
    paginationContainer.classList.add('hidden');
  }

  function getEmotePreviewUrl(emoteKey, emoteData = null) {
    if (emoteObjectUrlCache.has(emoteKey)) {
      return emoteObjectUrlCache.get(emoteKey);
    }

    return '';
  }

  function getEmoteMimeType(emoteKey) {
    return String(emoteDataMap.get(emoteKey)?.mimeType || '').toLowerCase();
  }

  function isVideoEmote(emoteKey) {
    return getEmoteMimeType(emoteKey).startsWith('video/');
  }

  function createRecentEmoteMediaElement(item) {
    if (item.type === 'emote' && isVideoEmote(item.key)) {
      const video = document.createElement('video');
      video.className = 'recent-item-media';
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.setAttribute('playsinline', '');
      video.setAttribute('aria-label', item.label || 'Recent item');
      
      // Use intersection observer for lazy playback
      const observer = initVideoObserver();
      observer.observe(video);
      
      return video;
    }

    const image = document.createElement('img');
    image.className = 'recent-item-media';
    image.alt = item.label || 'Recent item';
    image.loading = 'lazy';
    image.decoding = 'async';
    return image;
  }

  async function ensureLocalEmotePreviewUrl(emoteKey) {
    if (!emoteKey) return null;

    if (emoteObjectUrlCache.has(emoteKey)) {
      return emoteObjectUrlCache.get(emoteKey);
    }

    if (emoteBlobHydrationPromises.has(emoteKey)) {
      return emoteBlobHydrationPromises.get(emoteKey);
    }

    const pending = (async () => {
      const emoteData = await emoteDB.getEmote(
        emoteDataMap.get(emoteKey)?.key || emoteKey
      );
      if (!emoteData?.blob) {
        console.warn(`[Mojify] No blob found for emote ${emoteKey}`, emoteData ? { url: emoteData.url, hasBlob: !!emoteData.blob } : 'No emote data');
        return null;
      }

      const objectUrl = URL.createObjectURL(emoteData.blob);
      emoteObjectUrlCache.set(emoteKey, objectUrl);

      const existingMetadata = emoteDataMap.get(emoteKey) || {};
      emoteDataMap.set(emoteKey, {
        ...existingMetadata,
        ...emoteData,
        blob: emoteData.blob
      });

      return objectUrl;
    })().finally(() => {
      emoteBlobHydrationPromises.delete(emoteKey);
    });

    emoteBlobHydrationPromises.set(emoteKey, pending);
    return pending;
  }

  const PLACEHOLDER_PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  function hydrateEmoteImageElement(emoteKey, mediaElement) {
    if (!emoteKey || !mediaElement) return;

    const applyMissingState = () => {
      if (!mediaElement.isConnected) return;
      mediaElement.style.opacity = '0.2';
      mediaElement.style.filter = 'grayscale(1)';
    };

    const rehydrateAfterCachedUrlFailure = () => {
      if (!emoteObjectUrlCache.has(emoteKey)) return;
      URL.revokeObjectURL(emoteObjectUrlCache.get(emoteKey));
      emoteObjectUrlCache.delete(emoteKey);
      hydrateEmoteImageElement(emoteKey, mediaElement);
    };

    if (emoteObjectUrlCache.has(emoteKey)) {
      const cachedUrl = emoteObjectUrlCache.get(emoteKey);
      if (cachedUrl && mediaElement.src !== cachedUrl) {
        mediaElement.addEventListener('error', rehydrateAfterCachedUrlFailure, { once: true });
        mediaElement.src = cachedUrl;
        if (mediaElement.tagName === 'VIDEO') {
          mediaElement.load();
          mediaElement.play().catch(() => {});
        }
      }
      return;
    }

    ensureLocalEmotePreviewUrl(emoteKey)
      .then((objectUrl) => {
        if (!mediaElement.isConnected) return;
        if (!objectUrl) {
          applyMissingState();
          return;
        }

        if (isVideoEmote(emoteKey) && mediaElement.tagName !== 'VIDEO') {
          const video = document.createElement('video');
          video.className = mediaElement.className;
          video.muted = true;
          video.loop = true;
          video.playsInline = true;
          video.preload = 'metadata';
          video.setAttribute('playsinline', '');
          video.setAttribute('aria-label', mediaElement.alt || 'Recent item');
          video.src = objectUrl;
          mediaElement.replaceWith(video);
          
          // Use intersection observer for lazy playback
          const observer = initVideoObserver();
          observer.observe(video);
          
          return;
        }

        mediaElement.src = objectUrl;
        if (mediaElement.tagName === 'VIDEO') {
          mediaElement.load();
          // Let intersection observer handle playback
        }
      })
      .catch((error) => {
        applyMissingState();
        console.warn('[Mojify] Failed to hydrate local emote preview:', emoteKey, error);
      });
  }

  function refreshSettingsPanels(force = false) {
    if (!force && !isTabActive('settings')) {
      settingsPanelsDirty = true;
      return;
    }

    settingsPanelsDirty = false;
    updateChannelManagement();
    updateStorageInfo();
  }

  async function ensureEmoteLibraryLoaded({ renderGrid = false, refreshPanels = false } = {}) {
    if (!emoteLibraryLoadingPromise && !emoteLibraryLoaded) {
      emoteLibraryLoadingPromise = loadEmotes({ renderGrid, refreshPanels })
        .catch((error) => {
          console.error('[Mojify] Failed to load emote library:', error);
          throw error;
        })
        .finally(() => {
          emoteLibraryLoadingPromise = null;
        });
    }

    if (emoteLibraryLoadingPromise) {
      await emoteLibraryLoadingPromise;
    }

    if (renderGrid && emoteLibraryLoaded) {
      renderEmoteGrid(true);
    }

    if (refreshPanels && emoteLibraryLoaded) {
      refreshSettingsPanels(true);
    }
  }

  function scheduleEmoteLibraryWarmup() {
    const warmup = () => {
      ensureEmoteLibraryLoaded({ renderGrid: false, refreshPanels: false }).catch((error) => {
        console.warn('[Mojify] Emote metadata warmup failed:', error);
      });
    };

    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(warmup, { timeout: 800 });
      return;
    }

    setTimeout(warmup, 200);
  }

  function normalizeChannelIdentifier(value) {
    return String(value || '').trim().toLowerCase();
  }

  function getChannelSourceType(channel) {
    return channel?.sourceType || 'twitch';
  }

  // Older 7TV download runs overwrote Discord/Telegram parents with
  // `sourceType: 'twitch'` (the heal in background.js fixes the stored copy, but
  // a popup can render from a pre-heal snapshot). The children still name the
  // real platform, so resolve through them before trusting the record.
  function resolveChannelSourceType(channel, channelList = channels) {
    const own = getChannelSourceType(channel);
    if (own !== 'twitch' || !channel) return own;
    if (channel.discordGuildId || channel.discordGuildName) return 'discord';
    if (channel.telegramStickerSetName) return 'telegram';

    const ownKeys = [channel.id, channel.platformChannelId]
      .map((value) => normalizeChannelIdentifier(value))
      .filter(Boolean);
    if (ownKeys.length === 0) return own;

    const child = (channelList || []).find((candidate) => {
      if (!candidate || candidate === channel) return false;
      if (getChannelSourceType(candidate) === 'twitch') return false;
      const parentKey = normalizeChannelIdentifier(candidate.parentChannelId || candidate.platformChannelId);
      return Boolean(parentKey) && ownKeys.includes(parentKey);
    });

    return child ? getChannelSourceType(child) : own;
  }

  function getChannelDisplayName(channel) {
    return channel?.username || channel?.baseUsername || channel?.id || 'Unknown channel';
  }

  function getChannelSetsLookupKey(channel) {
    return normalizeChannelIdentifier(
      channel?.sevenTvUserId ||
      channel?.activeSetId ||
      channel?.emoteSetId ||
      channel?.platformChannelId ||
      channel?.id
    );
  }

  function is7TVSetChannel(channel) {
    return Boolean(channel?.isEmoteSet || String(channel?.id || '').startsWith('7tv-set:'));
  }

  function isLocalLibraryTab(tabName = activeMediaTab) {
    return tabName === 'all' || tabName === 'twitch' || tabName === 'discord' || tabName === 'telegram';
  }

  function getActiveLibrarySourceType(tabName = activeMediaTab) {
    if (tabName === 'discord') return 'discord';
    if (tabName === 'telegram') return 'telegram';
    if (tabName === 'all') return 'all';
    return 'twitch';
  }

  function getActiveLibraryAllLabel(tabName = activeMediaTab) {
    if (tabName === 'discord') return 'All Servers';
    if (tabName === 'telegram') return 'All Packs';
    if (tabName === 'all') return 'All Sources';
    return 'All Channels';
  }

  function getActiveLibraryItemUnit(tabName = activeMediaTab) {
    return tabName === 'discord' || tabName === 'telegram' || tabName === 'all' ? 'items' : 'emotes';
  }

  function dedupeChannelIds(channelIds) {
    const seen = new Set();
    const deduped = [];
    (channelIds || []).forEach((id) => {
      const normalized = normalizeChannelIdentifier(id);
      if (!normalized || seen.has(normalized)) return;
      seen.add(normalized);
      deduped.push(String(id).trim());
    });
    return deduped;
  }

  function dedupeChannelsById(channelList) {
    const byId = new Map();
    const byUsername = new Map();
    const merged = [];

    function scoreChannel(channel) {
      const emoteCount = channel?.emotes ? Object.keys(channel.emotes).length : 0;
      const hasId = normalizeChannelIdentifier(channel?.id).length > 0 ? 1 : 0;
      return emoteCount * 10 + hasId;
    }

    function mergeChannel(base, incoming) {
      return {
        ...base,
        ...incoming,
        id: incoming.id || base.id,
        username: incoming.username || base.username,
        emotes: {
          ...(base.emotes || {}),
          ...(incoming.emotes || {})
        }
      };
    }

    (channelList || []).forEach((channel) => {
      const idKey = normalizeChannelIdentifier(channel?.id);
      const usernameKey = normalizeChannelIdentifier(channel?.username);

      let existing = null;
      if (idKey && byId.has(idKey)) existing = byId.get(idKey);
      if (!existing && usernameKey && byUsername.has(usernameKey)) existing = byUsername.get(usernameKey);

      if (!existing) {
        const entry = { ...channel, emotes: { ...(channel?.emotes || {}) } };
        merged.push(entry);
        if (idKey) byId.set(idKey, entry);
        if (usernameKey) byUsername.set(usernameKey, entry);
        return;
      }

      const combined = mergeChannel(existing, channel);
      if (scoreChannel(combined) >= scoreChannel(existing)) {
        Object.keys(existing).forEach((k) => delete existing[k]);
        Object.assign(existing, combined);
      }

      const finalIdKey = normalizeChannelIdentifier(existing?.id);
      const finalUsernameKey = normalizeChannelIdentifier(existing?.username);
      if (finalIdKey) byId.set(finalIdKey, existing);
      if (finalUsernameKey) byUsername.set(finalUsernameKey, existing);
    });

    return merged.filter((channel) => normalizeChannelIdentifier(channel?.id || channel?.username));
  }

  function sanitizeRecentLabel(value, fallback = 'Media') {
    return String(value || fallback).trim().slice(0, 40) || fallback;
  }

  function formatEmoteNameForSend(value, fallback = 'EMOTE') {
    const cleaned = String(value || fallback)
      .trim()
      .replace(/^:+|:+$/g, '')
      .replace(/\s+/g, '_')
      .replace(/[^a-z0-9_.?-]/gi, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64);

    return cleaned ? `:${cleaned}:` : '';
  }

  function getEmoteNameText(value, fallback = 'EMOTE') {
    return sendEmoteNameWithMedia ? formatEmoteNameForSend(value, fallback) : '';
  }

  async function loadSendEmoteNameSetting() {
    const result = await new Promise((resolve) => {
      chrome.storage.local.get([SEND_EMOTE_NAME_SETTING_KEY], resolve);
    });

    sendEmoteNameWithMedia = result[SEND_EMOTE_NAME_SETTING_KEY] ?? true;
    if (sendEmoteNameToggle) {
      sendEmoteNameToggle.checked = result[SEND_EMOTE_NAME_SETTING_KEY] ?? true;
    }
  }

  async function initSendEmoteNameSetting() {
    await loadSendEmoteNameSetting();

    if (!sendEmoteNameToggle) return;

    sendEmoteNameToggle.addEventListener('change', async () => {
      sendEmoteNameWithMedia = sendEmoteNameToggle.checked;
      await chrome.storage.local.set({
        [SEND_EMOTE_NAME_SETTING_KEY]: sendEmoteNameWithMedia
      });
      showToast(
        sendEmoteNameWithMedia ? 'Emote names enabled' : 'Emote names disabled',
        'success'
      );
    });
  }

  async function loadRecentItems() {
    const result = await new Promise((resolve) => {
      chrome.storage.local.get(['recentItems'], resolve);
    });
    recentItems = Array.isArray(result.recentItems) ? result.recentItems : [];

    const emoteKeys = recentItems
      .filter((item) => item.type === 'emote' && item.key && !emoteObjectUrlCache.has(item.key))
      .map((item) => item.key);
    if (emoteKeys.length > 0) {
      await Promise.allSettled(emoteKeys.map((key) => ensureLocalEmotePreviewUrl(key)));
    }

    renderRecentGrid();
  }

  async function loadFavoriteEmotes() {
    const result = await new Promise((resolve) => {
      chrome.storage.local.get(['favoriteEmotes'], resolve);
    });
    favoriteEmotes = new Set(Array.isArray(result.favoriteEmotes) ? result.favoriteEmotes : []);
    if (emoteLibraryLoaded) {
      renderEmoteGrid();
    } else {
      emoteGridDirty = true;
    }
  }

  async function loadSavedSortMode() {
    const result = await new Promise((resolve) => {
      chrome.storage.local.get(['emoteSortMode'], resolve);
    });

    const savedMode = result.emoteSortMode;
    if (typeof savedMode === 'string' && savedMode) {
      activeSortMode = savedMode;
      if (sortSelect) {
        sortSelect.value = savedMode;
      }
    }
  }

  async function saveSortMode(mode) {
    await chrome.storage.local.set({ emoteSortMode: mode });
  }

  async function saveFavoriteEmotes() {
    await chrome.storage.local.set({ favoriteEmotes: Array.from(favoriteEmotes) });
  }

  async function toggleFavoriteEmote(emoteKey) {
    if (!emoteKey) return;
    if (favoriteEmotes.has(emoteKey)) {
      favoriteEmotes.delete(emoteKey);
    } else {
      favoriteEmotes.add(emoteKey);
    }
    await saveFavoriteEmotes();
    filterAndDisplayEmotes(false);
  }

  function getRecentTimestampForEmote(emoteKey) {
    const match = recentItems.find((item) => item.type === 'emote' && item.key === emoteKey);
    return match?.usedAt || 0;
  }

  function compareEmoteKeysByMode(a, b, mode = activeSortMode) {
    const cleanA = a.replace(/:/g, '').toLowerCase();
    const cleanB = b.replace(/:/g, '').toLowerCase();

    if (mode === 'alphabetical') {
      return cleanA.localeCompare(cleanB);
    }

    if (mode === 'recent') {
      const recentDiff = getRecentTimestampForEmote(b) - getRecentTimestampForEmote(a);
      return recentDiff !== 0 ? recentDiff : cleanA.localeCompare(cleanB);
    }

    if (mode === 'favorites') {
      const favoriteDiff = Number(favoriteEmotes.has(b)) - Number(favoriteEmotes.has(a));
      if (favoriteDiff !== 0) return favoriteDiff;
      return cleanA.localeCompare(cleanB);
    }

    return 0;
  }

  function sortEmoteKeys(keys, mode = activeSortMode) {
    if (mode === 'source') return [...keys];
    return [...keys].sort((a, b) => compareEmoteKeysByMode(a, b, mode));
  }

  function updateSortToolbarVisibility() {
    const showLocalControls = isLocalLibraryTab();
    // Source chips (All/Twitch/.../Pixabay) stay visible on every media tab so
    // it's always possible to switch back — only the local-library-only controls
    // hide here; .emote-stats-compact is hidden by CSS for giphy/klipy/pixabay.
    if (sortToolbar) {
      sortToolbar.classList.toggle('hidden', !showLocalControls);
    }
    if (scopeToggle) {
      scopeToggle.classList.toggle('hidden', !showLocalControls);
    }
    if (!showLocalControls) {
      scopeDrawerOpen = false;
    }
    if (discordImportPanel) {
      discordImportPanel.classList.toggle('hidden', activeMediaTab !== 'discord');
    }
    if (telegramImportPanel) {
      telegramImportPanel.classList.toggle('hidden', activeMediaTab !== 'telegram');
    }
    updateRefreshSourceButton();
    renderChannelFilterBar();
  }

  function updateRefreshSourceButton() {
    const isLibraryTab = isLocalLibraryTab();
    if (emotesTabPane) {
      emotesTabPane.setAttribute('data-media-tab', activeMediaTab);
    }
    if (!refreshSourceButton || !refreshSourceLabel) return;
    const sourceLabels = {
      twitch: 'Refresh Twitch',
      discord: 'Refresh Discord',
      telegram: 'Refresh Telegram'
    };
    const label = sourceLabels[activeMediaTab];
    if (label && isLibraryTab) {
      refreshSourceLabel.textContent = label;
      refreshSourceButton.classList.remove('hidden');
    } else {
      refreshSourceButton.classList.add('hidden');
    }
  }

  function getVisibleChannelsForSource(sourceType = getActiveLibrarySourceType()) {
    return channels.filter((channel) => {
      const channelSourceType = getChannelSourceType(channel);
      const matchesSource = sourceType === 'all'
        ? (channelSourceType === 'twitch' || channelSourceType === 'discord' || channelSourceType === 'telegram')
        : channelSourceType === sourceType;
      return matchesSource && Object.keys(channel?.emotes || {}).some((key) => emoteDataMap.has(key));
    });
  }

  function getScopeValue(channel) {
    return channel?.scopeValue || channel?.id || channel?.username || '';
  }

  function getScopeEmoteCount(channel) {
    if (typeof channel?.scopeCount === 'number') {
      return channel.scopeCount;
    }
    return Object.keys(channel?.emotes || {}).length;
  }

  function getDiscordScopeValue(channel, assetType) {
    const channelValue = getScopeValue(channel);
    if (assetType === 'emoji') return channelValue;
    return `${channelValue}::discord-${assetType}s`;
  }

  function parseDiscordScopeValue(value) {
    const match = String(value || '').match(/^(.*)::discord-(emojis|stickers)$/);
    if (!match) return null;
    return {
      channelValue: match[1],
      assetType: match[2] === 'stickers' ? 'sticker' : 'emoji'
    };
  }

  function getDiscordAssetTypeForKey(key) {
    return emoteDataMap.get(key)?.discordAssetType === 'sticker' ? 'sticker' : 'emoji';
  }

  function getDiscordAssetCount(channel, assetType) {
    return Object.keys(channel?.emotes || {}).filter((key) => {
      return emoteDataMap.has(key) && getDiscordAssetTypeForKey(key) === assetType;
    }).length;
  }

  function getScopeParentName(channel) {
    return channel?.baseUsername || channel?.username || channel?.parentUsername || 'Channel';
  }

  function getScopeSetName(channel, fallback = 'Emote Set') {
    return channel?.emoteSetName || channel?.setName || channel?.username || fallback;
  }

  function shouldRenderChannelSetTree(channel) {
    return getChannelSourceType(channel) === 'twitch' && !is7TVSetChannel(channel);
  }

  function shouldRenderDiscordMediaTree(channel) {
    return false;
  }

  function createActiveScopeSet(channel) {
    if (!channel || !shouldRenderChannelSetTree(channel)) return null;
    const parentName = getScopeParentName(channel);
    return {
      ...channel,
      scopeValue: getScopeValue(channel),
      isSyntheticActiveSet: true,
      emoteSetName: channel.emoteSetName || `${parentName}'s Emotes`,
      parentUsername: parentName
    };
  }

  function createDiscordMediaScopeChildren(channel) {
    if (!channel || !shouldRenderDiscordMediaTree(channel)) return [];

    return [
      {
        label: 'Emotes',
        assetType: 'emoji',
        scopeValue: getDiscordScopeValue(channel, 'emoji')
      },
      {
        label: 'Stickers',
        assetType: 'sticker',
        scopeValue: getDiscordScopeValue(channel, 'sticker')
      }
    ]
      .map((scope) => ({
        ...channel,
        isDiscordMediaScope: true,
        scopeValue: scope.scopeValue,
        scopeAssetType: scope.assetType,
        emoteSetName: scope.label,
        scopeCount: getDiscordAssetCount(channel, scope.assetType),
        parentUsername: getScopeParentName(channel)
      }))
      .filter((scope) => scope.scopeCount > 0);
  }

  function buildVisibleChannelGroups(visibleChannels) {
    const visibleChannelGroups = [];
    const groupByParent = new Map();

    visibleChannels.forEach((channel) => {
      if (!is7TVSetChannel(channel)) {
        const parentKey = normalizeChannelIdentifier(channel.id || channel.platformChannelId || channel.username);
        let group = groupByParent.get(parentKey);
        if (!group) {
          group = {
            parent: channel,
            activeSet: createActiveScopeSet(channel),
            children: createDiscordMediaScopeChildren(channel)
          };
          visibleChannelGroups.push(group);
          groupByParent.set(parentKey, group);
          return;
        }
        group.parent = channel;
        group.activeSet = createActiveScopeSet(channel);
        if (shouldRenderDiscordMediaTree(channel)) {
          group.children = createDiscordMediaScopeChildren(channel);
        }
        groupByParent.set(parentKey, group);
        return;
      }

      const parentKey = normalizeChannelIdentifier(channel.parentChannelId || channel.platformChannelId);
      let group = groupByParent.get(parentKey);
      if (!group) {
        group = {
          parent: null,
          activeSet: null,
          children: []
        };
        visibleChannelGroups.push(group);
        groupByParent.set(parentKey, group);
      }

      group.children.push(channel);
    });

    return visibleChannelGroups;
  }

  function getScopeLabel(visibleChannels, visibleChannelGroups) {
    if (activeChannelFilter === 'all') {
      return getActiveLibraryAllLabel();
    }

    for (const group of visibleChannelGroups) {
      const parentName = group.parent
        ? getScopeParentName(group.parent)
        : getScopeParentName(group.children[0]);

      if (group.activeSet && getScopeValue(group.activeSet) === activeChannelFilter) {
        return `${parentName} / ${getScopeSetName(group.activeSet, `${parentName}'s Emotes`)}`;
      }

      const child = group.children.find((candidate) => getScopeValue(candidate) === activeChannelFilter);
      if (child) {
        return `${parentName} / ${getScopeSetName(child)}`;
      }

      if (group.parent && getScopeValue(group.parent) === activeChannelFilter) {
        return getScopeParentName(group.parent);
      }
    }

    const selected = visibleChannels.find((channel) => getScopeValue(channel) === activeChannelFilter);
    return selected ? getChannelDisplayName(selected) : getActiveLibraryAllLabel();
  }

  function getValidScopeValuesForChannels(visibleChannels) {
    const values = new Set(['all']);
    buildVisibleChannelGroups(visibleChannels).forEach((group) => {
      if (group.activeSet) {
        values.add(getScopeValue(group.activeSet));
      }
      group.children.forEach((child) => {
        values.add(getScopeValue(child));
      });
      if (group.parent && !group.activeSet && group.children.length === 0) {
        values.add(getScopeValue(group.parent));
      }
    });
    return values;
  }

  function getScopedChannelEntries(visibleChannels, sortMode = 'source') {
    const discordScope = parseDiscordScopeValue(activeChannelFilter);
    const scopedChannels = activeChannelFilter === 'all'
      ? visibleChannels
      : visibleChannels.filter((channel) => {
          const channelValue = getScopeValue(channel);
          return channelValue === activeChannelFilter ||
            (discordScope && channelValue === discordScope.channelValue);
        });

    const flattenedEntries = [];
    scopedChannels.forEach((channel) => {
      const assetTypeFilter = discordScope && getScopeValue(channel) === discordScope.channelValue
        ? discordScope.assetType
        : (
            getChannelSourceType(channel) === 'discord' &&
            activeChannelFilter === getScopeValue(channel)
              ? 'emoji'
              : ''
          );

      const channelEntries = Object.entries(channel.emotes || {})
        .filter(([key]) => {
          if (!emoteDataMap.has(key)) return false;
          if (!assetTypeFilter) return true;
          return getDiscordAssetTypeForKey(key) === assetTypeFilter;
        })
        .map(([key]) => ({ key, channel }));

      if (sortMode !== 'source') {
        channelEntries.sort((a, b) => compareEmoteKeysByMode(a.key, b.key, sortMode));
      }

      flattenedEntries.push(...channelEntries);
    });

    return {
      scopedChannels,
      flattenedEntries
    };
  }

  function clampCurrentPageToItemCount(itemCount) {
    const safeItemCount = Number.isFinite(itemCount) ? Math.max(0, itemCount) : 0;
    const maxPage = Math.max(1, Math.ceil(safeItemCount / ITEMS_PER_PAGE));

    if (!Number.isFinite(currentPage) || currentPage < 1) {
      currentPage = 1;
    }

    if (currentPage > maxPage) {
      currentPage = maxPage;
    }
  }

  function selectScopeFilter(value) {
    const nextFilter = value || 'all';
    const scopeChanged = nextFilter !== activeChannelFilter;
    activeChannelFilter = nextFilter;
    scopeDrawerOpen = false;
    renderChannelFilterBar();
    filterAndDisplayEmotes(scopeChanged);
  }

  function initScopeDrawer() {
    if (scopeToggle) {
      scopeToggle.addEventListener('click', () => {
        if (scopeToggle.disabled || !isLocalLibraryTab()) return;
        scopeDrawerOpen = !scopeDrawerOpen;
        renderChannelFilterBar();
      });
    }

    document.addEventListener('click', (event) => {
      if (!scopeDrawerOpen) return;
      const target = event.target;
      const clickedScopeControl = scopeToggle?.contains(target) || channelFilterBar?.contains(target);
      if (clickedScopeControl) return;
      scopeDrawerOpen = false;
      renderChannelFilterBar();
    });
  }

  function createScopeParentHeader(group) {
    const parentName = getScopeParentName(group.parent || group.children[0]);
    const setCount = (group.activeSet ? 1 : 0) + group.children.length;
    const emoteTotal = [group.activeSet, ...group.children]
      .filter(Boolean)
      .reduce((total, channel) => total + getScopeEmoteCount(channel), 0);
    const sourceType = getChannelSourceType(group.parent || group.children[0]);
    const isDiscordGroup = sourceType === 'discord';
    const scopeUnit = isDiscordGroup ? 'type' : 'set';
    const itemUnit = isDiscordGroup ? 'items' : 'emotes';
    const sourceIcons = { twitch: 'fab fa-twitch', discord: 'fab fa-discord', telegram: 'fab fa-telegram' };
    const header = document.createElement('div');
    header.className = 'scope-parent-header';
    header.innerHTML = `
      <span class="scope-parent-main">
        <i class="${sourceIcons[sourceType] || 'fas fa-folder'} scope-parent-icon"></i>
        <span class="scope-parent-title">${escapeHtml(parentName)}</span>
      </span>
      <span class="scope-parent-meta">${setCount} ${setCount === 1 ? scopeUnit : `${scopeUnit}s`} | ${emoteTotal} ${itemUnit}</span>
    `;
    return header;
  }

  function createScopeRow({ label, value, meta = '', type = 'parent', extraClass = '' }) {
    const button = document.createElement('button');
    const isActive = activeChannelFilter === value;
    button.type = 'button';
    button.className = ['scope-row', `scope-row-${type}`, extraClass, isActive ? 'active' : '']
      .filter(Boolean)
      .join(' ');
    button.setAttribute('role', 'treeitem');
    button.setAttribute('aria-selected', String(isActive));
    button.innerHTML = `
      <span class="scope-row-main">
        <span class="scope-row-title">${escapeHtml(label)}</span>
        ${meta ? `<span class="scope-row-meta">${escapeHtml(meta)}</span>` : ''}
      </span>
      ${isActive ? '<i class="fas fa-check scope-row-check"></i>' : ''}
    `;
    button.addEventListener('click', () => selectScopeFilter(value));
    return button;
  }

  function renderChannelFilterBar() {
    if (!channelFilterBar) return;

    channelFilterBar.innerHTML = '';
    channelFilterBar.classList.add('scope-drawer');

    if (!isLocalLibraryTab()) {
      channelFilterBar.classList.add('hidden');
      if (scopeCurrentLabel) scopeCurrentLabel.textContent = getActiveLibraryAllLabel();
      if (scopeToggle) {
        scopeToggle.setAttribute('aria-expanded', 'false');
        scopeToggle.classList.remove('open');
      }
      return;
    }

    const visibleChannels = getVisibleChannelsForSource();
    const visibleChannelGroups = buildVisibleChannelGroups(visibleChannels);

    if (visibleChannels.length === 0) {
      scopeDrawerOpen = false;
      channelFilterBar.classList.add('hidden');
      if (scopeCurrentLabel) scopeCurrentLabel.textContent = 'No Channels';
      if (scopeToggle) {
        scopeToggle.disabled = true;
        scopeToggle.setAttribute('aria-expanded', 'false');
        scopeToggle.classList.remove('open');
      }
      return;
    }

    const validScopeValues = getValidScopeValuesForChannels(visibleChannels);
    if (!validScopeValues.has(activeChannelFilter)) {
      activeChannelFilter = 'all';
      currentPage = 1;
    }

    if (scopeCurrentLabel) {
      scopeCurrentLabel.textContent = getScopeLabel(visibleChannels, visibleChannelGroups);
    }
    if (scopeToggle) {
      scopeToggle.disabled = false;
      scopeToggle.setAttribute('aria-expanded', String(scopeDrawerOpen));
      scopeToggle.classList.toggle('open', scopeDrawerOpen);
    }

    channelFilterBar.classList.toggle('hidden', !scopeDrawerOpen);
    channelFilterBar.classList.toggle('open', scopeDrawerOpen);
    if (!scopeDrawerOpen) return;

    const scopeTree = document.createElement('div');
    scopeTree.className = 'scope-tree';
    scopeTree.setAttribute('role', 'tree');
    const itemUnit = getActiveLibraryItemUnit();
    scopeTree.appendChild(createScopeRow({
      label: getActiveLibraryAllLabel(),
      value: 'all',
      meta: `${visibleChannels.reduce((total, channel) => total + getScopeEmoteCount(channel), 0)} ${itemUnit}`,
      type: 'all'
    }));

    visibleChannelGroups.forEach((group) => {
      const wrapper = document.createElement('div');
      wrapper.className = 'scope-group';

      if (group.parent) {
        if (group.activeSet || group.children.length > 0) {
          wrapper.appendChild(createScopeParentHeader(group));
        } else {
          wrapper.appendChild(createScopeRow({
            label: getScopeParentName(group.parent),
            value: getScopeValue(group.parent),
            meta: `${getScopeEmoteCount(group.parent)} ${getActiveLibraryItemUnit()}`,
            type: 'parent'
          }));
        }
      } else if (group.children.length > 0) {
        // No visible parent: the parent record has no emotes of its own
        // (discord servers store every emote in their sets, so the parent
        // is filtered out before grouping) and only the sets reach the
        // drawer. The header falls back to the first child's name, which
        // is the server/channel name — without this the sets render bare,
        // with nothing saying which server they belong to.
        wrapper.appendChild(createScopeParentHeader(group));
      }

      if (group.activeSet) {
        wrapper.appendChild(createScopeRow({
          label: getScopeSetName(group.activeSet, `${getScopeParentName(group.parent)}'s Emotes`),
          value: getScopeValue(group.activeSet),
          meta: `${getScopeEmoteCount(group.activeSet)} emotes | Active`,
          type: 'child',
          extraClass: 'scope-row-active-set'
        }));
      }

      group.children.forEach((child) => {
        // isDiscordMediaScope is only set by createDiscordMediaScopeChildren,
        // which is disabled — real discord set records carry sourceType
        // instead, so check that too or discord rows get the generic
        // "n emotes | saved" meta.
        const isDiscordChild = Boolean(child.isDiscordMediaScope) || getChannelSourceType(child) === 'discord';
        const childUnit = isDiscordChild ? 'items' : 'emotes';
        wrapper.appendChild(createScopeRow({
          label: getScopeSetName(child),
          value: getScopeValue(child),
          meta: isDiscordChild
            ? `${getScopeEmoteCount(child)} ${childUnit}`
            : `${getScopeEmoteCount(child)} ${childUnit} | Saved`,
          type: 'child',
          extraClass: isDiscordChild ? 'scope-row-active-set' : ''
        }));
      });

      scopeTree.appendChild(wrapper);
    });

    channelFilterBar.appendChild(scopeTree);
  }

  function getActiveSortMode() {
    if (sortSelect?.value) {
      activeSortMode = sortSelect.value;
    }
    return activeSortMode || 'source';
  }

  async function saveRecentItems() {
    await chrome.storage.local.set({ recentItems });
  }

  async function addRecentItem(item) {
    if (!item || !item.type) return;

    const dedupeKey =
      item.type === 'emote'
        ? `emote:${item.key}`
        : `remote:${item.mediaUrl}:${item.whatsappUrl || ''}`;

    recentItems = [
      {
        ...item,
        dedupeKey,
        usedAt: Date.now()
      },
      ...recentItems.filter((entry) => entry?.dedupeKey !== dedupeKey)
    ].slice(0, RECENT_ITEMS_LIMIT);

    visibleRecentItemCount = Math.max(visibleRecentItemCount, RECENT_ITEMS_INITIAL_RENDER);
    await saveRecentItems();
    renderRecentGrid();
  }

  function createRecentThumbnailSrc(item) {
    if (item.type === 'emote') {
      const url = getEmotePreviewUrl(item.key, emoteDataMap.get(item.key)) || item.previewUrl || '';
      if (url && !url.startsWith('http') && !url.startsWith('blob:')) return '';
      return url;
    }

    return item.previewUrl || item.mediaUrl || '';
  }

  function renderRecentGrid() {
    if (!recentGrid || !recentEmptyState || !recentCount) return;

    recentGrid.innerHTML = '';
    const term = recentSearchTerm.toLowerCase();
    const filtered = term
      ? recentItems.filter((item) => (item.label || '').toLowerCase().includes(term))
      : recentItems;
    const total = filtered.length;
    recentCount.textContent = total;
    visibleRecentItemCount = Math.min(
      Math.max(visibleRecentItemCount || RECENT_ITEMS_INITIAL_RENDER, RECENT_ITEMS_INITIAL_RENDER),
      total
    );

    if (total === 0) {
      recentEmptyState.classList.remove('hidden');
      recentPagination?.classList.add('hidden');
      return;
    }

    visibleRecentItemCount = Math.min(visibleRecentItemCount, total);
    recentEmptyState.classList.add('hidden');

    filtered.slice(0, visibleRecentItemCount).forEach((item) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'recent-item';

      const media = createRecentEmoteMediaElement(item);

      const mediaSrc = createRecentThumbnailSrc(item);
      if (mediaSrc) {
        media.src = mediaSrc;
        if (media.tagName === 'VIDEO') {
          media.load();
          media.play().catch(() => {});
        }
      } else if (item.type === 'emote' && item.key) {
        media.src = PLACEHOLDER_PX;
      }

      if (item.type === 'emote' && item.key) {
        hydrateEmoteImageElement(item.key, media, mediaSrc);
      }

      const label = document.createElement('span');
      label.className = 'recent-item-label';
      label.textContent = item.label || 'Recent item';

      if (item.type !== 'emote') {
        const badge = document.createElement('span');
        badge.className = 'recent-item-badge';
        badge.textContent = 'Media';
        button.appendChild(badge);
      }
      button.appendChild(media);
      button.appendChild(label);

      button.addEventListener('click', () => {
        if (item.type === 'emote') {
          insertEmoteIntoActiveTab(item.key);
          return;
        }

        insertRemoteMediaIntoActiveTab(item.mediaUrl, item.label || 'media', {
          whatsappUrl: item.whatsappUrl || '',
          skipRecentTracking: true,
          previewUrl: item.previewUrl || item.mediaUrl || ''
        });
      });

      recentGrid.appendChild(button);
    });

    const totalPages = Math.ceil(total / RECENT_ITEMS_PAGE_SIZE);
    if (recentPagination && totalPages > 1) {
      const currentRecentPage = Math.ceil(visibleRecentItemCount / RECENT_ITEMS_PAGE_SIZE);
      recentPagination.classList.remove('hidden');
      recentPaginationPrev.disabled = currentRecentPage <= 1;
      recentPaginationNext.disabled = currentRecentPage >= totalPages;
      recentPaginationInfo.textContent = `Page ${currentRecentPage} of ${totalPages}`;
    } else if (recentPagination) {
      recentPagination.classList.add('hidden');
    }
    
  }

  recentPaginationPrev?.addEventListener('click', () => {
    visibleRecentItemCount = Math.max(
      RECENT_ITEMS_PAGE_SIZE,
      visibleRecentItemCount - RECENT_ITEMS_PAGE_SIZE
    );
    renderRecentGrid();
    recentGrid.scrollIntoView({ block: 'start' });
  });

  recentPaginationNext?.addEventListener('click', () => {
    visibleRecentItemCount = Math.min(
      recentItems.length,
      visibleRecentItemCount + RECENT_ITEMS_PAGE_SIZE
    );
    renderRecentGrid();
    recentGrid.scrollIntoView({ block: 'start' });
  });

  recentSearchInput?.addEventListener('input', (e) => {
    recentSearchTerm = e.target.value.trim();
    visibleRecentItemCount = RECENT_ITEMS_INITIAL_RENDER;
    renderRecentGrid();
  });

  // Notification function
  function showToast(message, type = 'info') {
    const notification = document.getElementById('notification');

    if (!notification) {
      console.error('Notification element not found');
      return;
    }

    notification.textContent = message;
    notification.className = 'notification';

    if (type === 'success') {
      notification.classList.add('notification-success');
    } else if (type === 'error') {
      notification.classList.add('notification-error');
    } else {
      notification.classList.add('notification-info');
    }

    notification.classList.remove('hidden');

    // Errors linger (10s) — a 3s flash is not enough to read "server not found
    // — you may not be a member" before it disappears.
    clearTimeout(showToast.hideTimer);
    showToast.hideTimer = setTimeout(() => {
      notification.classList.add('hidden');
      notification.className = 'notification hidden';
    }, type === 'error' ? 10000 : 3000);
  }

  // Custom modal confirmation function
  function showConfirmDialog(title, message, confirmText = 'Confirm', cancelText = 'Cancel', isDangerous = false) {
    return new Promise((resolve) => {
      const modal = document.getElementById('confirmation-modal');
      const modalTitle = document.getElementById('modal-title');
      const modalMessage = document.getElementById('modal-message');
      const confirmBtn = document.getElementById('modal-confirm');
      const cancelBtn = document.getElementById('modal-cancel');

      modalTitle.textContent = title;
      // Use innerHTML instead of textContent to properly render HTML entities and formatting
      modalMessage.innerHTML = message.replace(/\n/g, '<br>');
      confirmBtn.innerHTML = `<span>${confirmText}</span>`;
      cancelBtn.innerHTML = `<span>${cancelText}</span>`;

      // Style confirm button based on action type
      confirmBtn.className = isDangerous ? 'danger-button' : 'primary-button';

      modal.classList.remove('hidden');

      const handleConfirm = () => {
        modal.classList.add('hidden');
        cleanup();
        resolve(true);
      };

      const handleCancel = () => {
        modal.classList.add('hidden');
        cleanup();
        resolve(false);
      };

      const cleanup = () => {
        confirmBtn.removeEventListener('click', handleConfirm);
        cancelBtn.removeEventListener('click', handleCancel);
        modal.removeEventListener('click', handleOverlayClick);
      };

      const handleOverlayClick = (e) => {
        if (e.target === modal) {
          handleCancel();
        }
      };

      confirmBtn.addEventListener('click', handleConfirm);
      cancelBtn.addEventListener('click', handleCancel);
      modal.addEventListener('click', handleOverlayClick);
    });
  }

  // Initialize tab indicator position
  function initTabs() {
    const activeIndex = Array.from(tabButtons).findIndex(tab => tab.classList.contains('active'));

    function updateIndicator(index) {
      const btn = tabButtons[index];
      if (!btn) return;
      const header = document.querySelector('.tab-header');
      const headerRect = header.getBoundingClientRect();
      const btnRect = btn.getBoundingClientRect();
      const offset = btnRect.left - headerRect.left;
      tabIndicator.style.width = `${btnRect.width}px`;
      tabIndicator.style.transform = `translateX(${offset}px)`;
    }

    updateIndicator(activeIndex >= 0 ? activeIndex : 0);

    tabButtons.forEach((button, index) => {
      button.addEventListener('click', () => {
        tabButtons.forEach(btn => btn.classList.remove('active'));
        tabPanes.forEach(pane => pane.classList.remove('active'));

        button.classList.add('active');
        const tabName = button.dataset.tab;
        document.getElementById(`${tabName}-tab`).classList.add('active');

        updateIndicator(index);
        

        if (tabName === 'emotes') {
          if (!emoteLibraryLoaded) {
            renderEmoteLoadingState();
          }
          requestAnimationFrame(focusSearchInputIfVisible);
          ensureEmoteLibraryLoaded({ renderGrid: true }).catch(() => {});
          return;
        }

        if (tabName === 'recent') {
          requestAnimationFrame(focusSearchInputIfVisible);
        }

        if (tabName === 'settings') {
          ensureEmoteLibraryLoaded({ refreshPanels: true }).catch(() => {});
        }
      });
    });
  }



  // Reset emote loading state
  function resetEmoteLoadingState(emoteElement) {
    if (emoteElement) {
      emoteElement.classList.remove('loading');
      const img = emoteElement.querySelector('.emote-image');
      if (img) {
        img.style.opacity = '';
      }
      const spinner = emoteElement.querySelector('.emote-loading-spinner');
      if (spinner) {
        spinner.remove();
      }
    }
  }

  // Insert emote into active text field on messenger.com
  function insertEmoteIntoActiveTab(emoteTrigger, emoteElement = null) {
    // Show loading state on the emote element
    if (emoteElement) {
      emoteElement.classList.add('loading');
      const img = emoteElement.querySelector('.emote-image');
      if (img) {
        img.style.opacity = '0.5';
      }
      const loadingSpinner = document.createElement('div');
      loadingSpinner.className = 'emote-loading-spinner';
      loadingSpinner.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
      emoteElement.appendChild(loadingSpinner);
    }

    // Find active tab
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs.length === 0) {
        showToast('No active tab found', 'error');
        if (emoteElement) resetEmoteLoadingState(emoteElement);
        return;
      }

      const currentTab = tabs[0];
      const currentUrl = currentTab.url || '';
      const emoteNameText = getEmoteNameText(emoteTrigger, 'EMOTE');

      // Detect platform and show warnings
      let currentPlatform = null;
      if (currentUrl.includes('messenger.com')) currentPlatform = 'messenger';
      else if (currentUrl.includes('discord.com') || currentUrl.includes('discordapp.com')) currentPlatform = 'discord';
      else if (currentUrl.includes('facebook.com')) currentPlatform = 'facebook';
      else if (currentUrl.includes('telegram.org')) currentPlatform = 'telegram';
      else if (currentUrl.includes('web.whatsapp.com')) currentPlatform = 'whatsapp';
      else if (currentUrl.includes('instagram.com')) currentPlatform = 'instagram';

      // Show platform-specific warnings
      showPlatformWarning(currentPlatform, currentUrl);

      // Check if the current tab is on a supported platform
      const isSupportedPlatform = currentPlatform !== null;

      if (!isSupportedPlatform) {
        showToast('This feature only works on supported platforms', 'error');
        if (emoteElement) resetEmoteLoadingState(emoteElement);

        // Add diagnostic info
        const diagInfo = document.createElement('div');
        diagInfo.className = 'diagnostic-info';
        diagInfo.innerHTML = `
          <div class="diagnostic-header">
            <h3>Unsupported Platform</h3>
            <p>Current URL: <code>${currentUrl}</code></p>
            <p>This feature works on:</p>
            <ul>
              <li><code>messenger.com</code></li>
              <li><code>discord.com</code></li>
              <li><code>facebook.com</code></li>
              <li><code>telegram.org</code></li>
              <li><code>web.whatsapp.com</code></li>
              <li><code>instagram.com</code></li>
            </ul>
          </div>
        `;

        // Show diagnostics in a modal
        const modal = document.createElement('div');
        modal.className = 'modal';
        modal.appendChild(diagInfo);

        const closeBtn = document.createElement('button');
        closeBtn.className = 'close-btn';
        closeBtn.innerHTML = 'Close';
        closeBtn.addEventListener('click', () => {
          document.body.removeChild(modal);
        });

        diagInfo.appendChild(closeBtn);
        document.body.appendChild(modal);

        return;
      }

      // Resolve directly from our loaded UI/cache sources first
      (async () => {
        const emoteUrl =
          allEmotes[emoteTrigger] ||
          emoteDataMap.get(emoteTrigger)?.url ||
          '';

        await addRecentItem({
          type: 'emote',
          key: emoteTrigger,
          label: sanitizeRecentLabel(emoteTrigger, 'Emote'),
          previewUrl: emoteUrl
        });

        // Show loading indicator
        showToast('Inserting emote...', 'loading');

        try {
          // Get the blob from IndexedDB and convert to base64 for sending
          if (!emoteDB.db) {
            await emoteDB.init();
          }

          const cachedEmote = await emoteDB.getEmote(
            emoteDataMap.get(emoteTrigger)?.key || emoteTrigger
          );
          if (!cachedEmote || !cachedEmote.blob) {
            showToast('Emote not found in cache', 'error');
            if (emoteElement) resetEmoteLoadingState(emoteElement);
            return;
          }

          // Convert blob to base64 for reliable transmission
          const base64Data = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('Failed to convert blob to base64'));
            reader.readAsDataURL(cachedEmote.blob);
          });

          let payloadDataUrl = base64Data;
          let filename = cachedEmote.filename || emoteTrigger + '.png';
          let payloadMimeType = cachedEmote.blob.type || 'image/png';
          let payloadBlob = cachedEmote.blob;

          if (currentPlatform === 'whatsapp' && isWhatsAppAnimatedImage(cachedEmote.blob, filename)) {
            const converted = await convertAnimatedImageForWhatsApp(cachedEmote.blob, filename);
            payloadDataUrl = converted.dataUrl;
            filename = converted.filename;
            payloadMimeType = converted.blob.type || payloadMimeType;
            payloadBlob = converted.blob;
          }

          const handleInsertResult = (response) => {
            // Reset loading state
            if (emoteElement) resetEmoteLoadingState(emoteElement);
            if (response && response.success) {
              showToast('Emote inserted successfully!');
            } else {
              const error = response && response.error ? response.error : 'Unknown error';
              showToast(`Error: ${error}`, 'error');

              // Add diagnostic info for insertion error
              const diagInfo = document.createElement('div');
              diagInfo.className = 'diagnostic-info';
              diagInfo.innerHTML = `
                <div class="diagnostic-header">
                  <h3>Insertion Failed</h3>
                  <p>Error: ${error}</p>
                  <p>Make sure you're on a supported platform (Messenger, Discord, Facebook, Telegram, WhatsApp, or Instagram) and try clicking in the message input field first</p>
                  <p>You can try reloading the page and trying again</p>
                </div>
              `;

              // Show diagnostics in a modal
              const modal = document.createElement('div');
              modal.className = 'modal';
              modal.appendChild(diagInfo);

              const closeBtn = document.createElement('button');
              closeBtn.className = 'close-btn';
              closeBtn.innerHTML = 'Close';
              closeBtn.addEventListener('click', () => {
                document.body.removeChild(modal);
              });

              const reloadBtn = document.createElement('button');
              reloadBtn.className = 'reload-btn';
              reloadBtn.innerHTML = 'Reload Page';
              reloadBtn.addEventListener('click', () => {
                chrome.tabs.reload(currentTab.id);
                window.close();
              });

              const buttonContainer = document.createElement('div');
              buttonContainer.className = 'button-container';
              buttonContainer.appendChild(closeBtn);
              buttonContainer.appendChild(reloadBtn);

              diagInfo.appendChild(buttonContainer);
              document.body.appendChild(modal);
            }
          };

          if (currentPlatform === 'whatsapp') {
            const response = await sendWhatsAppInternalMedia(
              currentTab.id,
              payloadDataUrl,
              filename,
              payloadMimeType,
              emoteNameText
            );
            handleInsertResult(response);
            return;
          }

          // Send base64 data to content script
          chrome.scripting.executeScript({
            target: { tabId: currentTab.id },
            func: insertEmoteFromBase64,
            args: [payloadDataUrl, filename, emoteTrigger, emoteNameText]
          }, (result) => {
            // Check for connection errors
            if (chrome.runtime.lastError) {
              console.error('[Mojify] Connection error:', chrome.runtime.lastError);
              handleInsertResult({ success: false, error: 'Connection error - try refreshing the page' });
              return;
            }

            const response = result && result[0] && result[0].result;
            handleInsertResult(response);
          });
        } catch (error) {
          console.error('[Mojify] Error inserting emote:', error);
          showToast(`Error: ${error.message}`, 'error');
          if (emoteElement) resetEmoteLoadingState(emoteElement);
        }
      })();
    });
  }

  function getExecuteScriptResult(results) {
    return Array.isArray(results) && results[0] ? results[0].result : undefined;
  }

  // Bundled wa-js version (extension/vendor/wppconnect-wa.js). Bump together
  // with the vendor file: a whatsapp tab still running an older injected
  // bundle gets re-injected instead of keeping the broken one until reload.
  const WHATSAPP_WAJS_VERSION = '4.8.6';

  function isOlderWaJsVersion(version) {
    if (!version) return true;
    const parse = (value) => String(value).split('.').map((part) => Number.parseInt(part, 10) || 0);
    const current = parse(version);
    const bundled = parse(WHATSAPP_WAJS_VERSION);
    for (let i = 0; i < Math.max(current.length, bundled.length); i += 1) {
      if ((current[i] || 0) !== (bundled[i] || 0)) {
        return (current[i] || 0) < (bundled[i] || 0);
      }
    }
    return false;
  }

  async function ensureWhatsAppInternalBridge(tabId) {
    const getBridgeStatus = async () => getExecuteScriptResult(await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: () => ({
        hasWPP: Boolean(window.WPP),
        ready: Boolean(window.WPP?.isReady || window.WPP?.isFullReady),
        hasChatApi: Boolean(window.WPP?.chat?.sendFileMessage && window.WPP?.chat?.getActiveChat),
        version: window.WPP?.version || null
      })
    }));

    let status = await getBridgeStatus();
    if (!status?.hasChatApi || isOlderWaJsVersion(status?.version)) {
      await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        files: ['vendor/wppconnect-wa.js']
      });
    }

    const waitResult = getExecuteScriptResult(await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: async () => {
        const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        for (let attempt = 0; attempt < 120; attempt += 1) {
          const hasChatApi = Boolean(window.WPP?.chat?.sendFileMessage && window.WPP?.chat?.getActiveChat);
          const ready = Boolean(window.WPP?.isReady || window.WPP?.isFullReady);
          if (hasChatApi && ready) {
            return {
              success: true,
              version: window.WPP?.version || null
            };
          }
          await sleep(250);
        }

        return {
          success: false,
          hasWPP: Boolean(window.WPP),
          hasChatApi: Boolean(window.WPP?.chat?.sendFileMessage && window.WPP?.chat?.getActiveChat),
          ready: Boolean(window.WPP?.isReady || window.WPP?.isFullReady),
          version: window.WPP?.version || null
        };
      }
    }));

    if (!waitResult?.success) {
      throw new Error('WhatsApp internal sender is not ready yet. Reload WhatsApp and try again.');
    }

    return waitResult;
  }

  async function sendWhatsAppInternalMedia(tabId, dataUrl, filename, mimeType = '', nameText = '') {
    try {
      await ensureWhatsAppInternalBridge(tabId);

      const result = getExecuteScriptResult(await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: async (mediaDataUrl, uploadFilename, uploadMimeType, uploadNameText) => {
          // Any throw in here must come back as { success: false, error }:
          // a rejected injected func makes executeScript resolve undefined
          // and the popup can only show a generic failure.
          try {
            const timeout = (promise, ms) => Promise.race([
              promise,
              new Promise((_, reject) => {
                setTimeout(() => reject(new Error('WhatsApp internal send timed out')), ms);
              })
            ]);

            const getSerializedId = (id) => {
              if (!id) return '';
              if (typeof id === 'string') return id;
              if (id._serialized) return id._serialized;
              if (id.user && id.server) return `${id.user}@${id.server}`;
              if (typeof id.toString === 'function') return id.toString();
              return '';
            };

            if (!window.WPP?.chat?.sendFileMessage || !window.WPP?.chat?.getActiveChat) {
              return {
                success: false,
                error: 'WA-JS chat API is unavailable'
              };
            }

            const activeChat = window.WPP.chat.getActiveChat();
            const chatId = getSerializedId(activeChat?.id);
            if (!chatId) {
              return {
                success: false,
                error: 'Open a WhatsApp chat first'
              };
            }

            const normalizedMimeType = String(uploadMimeType || '').toLowerCase();
            const normalizedNameText = String(uploadNameText || '').trim().slice(0, 96);
            const mediaType = normalizedMimeType.startsWith('video/')
              ? 'video'
              : normalizedMimeType.startsWith('image/')
                ? 'image'
                : 'document';

            const options = {
              type: mediaType,
              filename: uploadFilename || 'mojify-media',
              mimetype: uploadMimeType || undefined,
              waitForAck: false
            };

            if (normalizedNameText) {
              options.caption = normalizedNameText;
            }

            if (mediaType === 'video') {
              options.isGif = true;
            }

            const sendResult = await timeout(
              window.WPP.chat.sendFileMessage(chatId, mediaDataUrl, options),
              30000
            );

            return {
              success: true,
              method: 'wa-js-sendFileMessage',
              chatId,
              hasCaption: Boolean(normalizedNameText),
              resultType: typeof sendResult
            };
          } catch (error) {
            return {
              success: false,
              error: error?.message || 'WhatsApp internal send failed'
            };
          }
        },
        args: [dataUrl, filename, mimeType, nameText]
      }));

      return result?.success
        ? result
        : { success: false, error: result?.error || 'WhatsApp internal send failed' };
    } catch (error) {
      console.error('[Mojify] WhatsApp internal sender failed:', error);
      return {
        success: false,
        error: error.message || 'WhatsApp internal sender failed'
      };
    }
  }

  // Function to inject into content script for emote insertion from base64
  async function insertEmoteFromBase64(base64Data, filename, trigger, nameText = '') {
    try {
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const normalizedNameText = String(nameText || '').trim().slice(0, 96);

      const sanitizeUploadFilename = (rawName, rawTrigger, mimeType) => {
        const extensionByMime = {
          'image/png': 'png',
          'image/jpeg': 'jpg',
          'image/jpg': 'jpg',
          'image/gif': 'gif',
          'image/webp': 'webp',
          'video/mp4': 'mp4'
        };
        const fallbackExtension = extensionByMime[String(mimeType || '').toLowerCase()] || 'png';
        const fallbackBase = String(rawTrigger || 'mojify-emote')
          .replace(/:/g, '')
          .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
          .replace(/\s+/g, '_')
          .slice(0, 48) || 'mojify-emote';
        const cleaned = String(rawName || `${fallbackBase}.${fallbackExtension}`)
          .replace(/:/g, '')
          .replace(/[<>"/\\|?*\x00-\x1F]/g, '_')
          .replace(/\s+/g, '_')
          .slice(0, 96);
        const withName = cleaned || `${fallbackBase}.${fallbackExtension}`;
        return /\.[a-z0-9]{2,5}$/i.test(withName) ? withName : `${withName}.${fallbackExtension}`;
      };

      const isVisible = (element) => {
        if (!element) return false;
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return rect.width > 0 &&
          rect.height > 0 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden';
      };

      const getDiscordAttachmentSignal = (fileName = '') => {
        const lowerFileName = String(fileName || '').toLowerCase();
        const selectors = [
          '[class*="channelAttachmentArea"]',
          '[class*="uploadContainer"]',
          '[class*="upload_"]',
          '[class*="attachment"] [class*="filename"]',
          '[aria-label*="Remove attachment" i]',
          '[aria-label*="Remove file" i]',
          '[aria-label*="Cancel upload" i]'
        ];

        let visibleCount = 0;
        selectors.forEach((selector) => {
          document.querySelectorAll(selector).forEach((element) => {
            if (isVisible(element)) visibleCount += 1;
          });
        });

        const bodyText = lowerFileName && document.body?.innerText
          ? document.body.innerText.toLowerCase()
          : '';

        return {
          visibleCount,
          hasFilename: Boolean(lowerFileName && bodyText.includes(lowerFileName))
        };
      };

      const waitForDiscordAttachment = async (fileName, beforeSignal, timeoutMs = 4500) => {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
          const signal = getDiscordAttachmentSignal(fileName);
          if (
            signal.hasFilename ||
            signal.visibleCount > (beforeSignal?.visibleCount || 0)
          ) {
            return true;
          }
          await sleep(120);
        }
        return false;
      };

      const findDiscordComposer = () => {
        const selectors = [
          '[data-slate-editor="true"][contenteditable="true"]',
          '[role="textbox"][contenteditable="true"]',
          '[contenteditable="true"][aria-label*="Message" i]',
          '[contenteditable="true"]'
        ];

        for (const selector of selectors) {
          const matches = Array.from(document.querySelectorAll(selector))
            .filter(isVisible);
          if (matches.length === 0) continue;
          return matches.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
        }

        return document.activeElement && document.activeElement.isContentEditable
          ? document.activeElement
          : null;
      };

      const findDiscordFileInput = () => {
        const inputs = Array.from(document.querySelectorAll('input[type="file"]'))
          .filter((input) => !input.disabled);

        if (inputs.length === 0) return null;

        const scoreInput = (input) => {
          const accept = String(input.accept || '').toLowerCase();
          let score = 0;
          if (input.multiple) score += 4;
          if (accept.includes('image') || accept.includes('video') || accept.includes('*/*')) score += 6;
          if (input.closest('[class*="channelTextArea"]')) score += 8;
          if (input.closest('form')) score += 4;
          if (input.offsetWidth > 0 || input.offsetHeight > 0) score += 2;
          return score;
        };

        return inputs.sort((a, b) => scoreInput(b) - scoreInput(a))[0];
      };

      const assignFilesToInput = (input, file) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);

        input.value = '';
        const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files');
        if (descriptor?.set) {
          descriptor.set.call(input, dataTransfer.files);
        } else {
          input.files = dataTransfer.files;
        }

        input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      };

      const dispatchDiscordPaste = (target, file) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        const event = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dataTransfer
        });
        return target.dispatchEvent(event);
      };

      const dispatchDiscordDrop = async (target, file) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        const rect = target.getBoundingClientRect();
        const x = Math.round(rect.left + Math.min(rect.width / 2, 80));
        const y = Math.round(rect.top + Math.min(rect.height / 2, 24));

        for (const eventType of ['dragenter', 'dragover', 'drop']) {
          const event = new DragEvent(eventType, {
            bubbles: true,
            cancelable: true,
            dataTransfer,
            clientX: x,
            clientY: y,
            screenX: x,
            screenY: y
          });
          target.dispatchEvent(event);
          await sleep(80);
        }
      };

      const insertNameText = (target) => {
        if (!normalizedNameText || !target) return false;

        try {
          // For Discord (Slate.js), set pending text for XHR interceptor
          // instead of trying to insert into the editor (which floats)
          const isDiscord = window.location.hostname.includes('discord.com') || window.location.hostname.includes('discordapp.com');
          if (isDiscord) {
            let pendingEl = document.getElementById('mojify-pending-content');
            if (!pendingEl) {
              pendingEl = document.createElement('div');
              pendingEl.id = 'mojify-pending-content';
              pendingEl.style.display = 'none';
              document.body.appendChild(pendingEl);
            }
            pendingEl.textContent = normalizedNameText;
            console.log('[Mojify] Set pending emote name for XHR interceptor:', normalizedNameText);
            return true;
          }

          // For other platforms, insert directly
          target.focus();
          if (typeof target.click === 'function') target.click();

          if (typeof target.value === 'string') {
            const start = Number.isInteger(target.selectionStart) ? target.selectionStart : target.value.length;
            const end = Number.isInteger(target.selectionEnd) ? target.selectionEnd : start;
            const prefix = start > 0 && !/\s$/.test(target.value.slice(0, start)) ? ' ' : '';
            const textToInsert = `${prefix}${normalizedNameText}`;

            if (typeof target.setRangeText === 'function') {
              target.setRangeText(textToInsert, start, end, 'end');
            } else {
              target.value = `${target.value.slice(0, start)}${textToInsert}${target.value.slice(end)}`;
              target.selectionStart = target.selectionEnd = start + textToInsert.length;
            }

            target.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
            target.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
            return true;
          }

          if (target.isContentEditable || target.getAttribute('contenteditable') === 'true') {
            const selection = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(target);
            range.collapse(false);
            selection.removeAllRanges();
            selection.addRange(range);

            const currentText = target.textContent || '';
            const textToInsert = currentText && !/\s$/.test(currentText) ? ` ${normalizedNameText}` : normalizedNameText;
            if (document.queryCommandSupported?.('insertText') && document.execCommand('insertText', false, textToInsert)) {
              target.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
              return true;
            }

            const textNode = document.createTextNode(textToInsert);
            range.insertNode(textNode);
            range.setStartAfter(textNode);
            range.collapse(true);
            selection.removeAllRanges();
            selection.addRange(range);
            target.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
            return true;
          }
        } catch (error) {
          console.warn('[Mojify] Failed to insert emote name text:', error);
        }

        return false;
      };

      const withOptionalNameResult = (result, target) => {
        if (!normalizedNameText) return result;
        return {
          ...result,
          nameInserted: insertNameText(target)
        };
      };

      const insertFileOnDiscord = async (file) => {
        const composer = findDiscordComposer();
        if (!composer) {
          return { success: false, error: 'Discord message box not found' };
        }

        // Set the pending name up front, before the attachment-signal wait:
        // if a previous emote is still attached (not sent), the second
        // insert's visibleCount may not increase (Discord replaces the
        // pending upload), waitForDiscordAttachment times out, and the name
        // never gets set -- leaving the next send without the emote name.
        withOptionalNameResult({ success: true }, composer);

        composer.focus();
        if (typeof composer.click === 'function') composer.click();
        await sleep(120);

        let beforeSignal = getDiscordAttachmentSignal(file.name);
        const fileInput = findDiscordFileInput();
        if (fileInput) {
          try {
            assignFilesToInput(fileInput, file);
            if (await waitForDiscordAttachment(file.name, beforeSignal)) {
              return withOptionalNameResult({ success: true, method: 'discord-file-input' }, composer);
            }
          } catch (inputError) {
            console.warn('[Mojify] Discord file input route failed:', inputError);
          }
        }

        beforeSignal = getDiscordAttachmentSignal(file.name);
        try {
          dispatchDiscordPaste(composer, file);
          if (await waitForDiscordAttachment(file.name, beforeSignal)) {
            return withOptionalNameResult({ success: true, method: 'discord-paste-event' }, composer);
          }
        } catch (pasteError) {
          console.warn('[Mojify] Discord paste route failed:', pasteError);
        }

        beforeSignal = getDiscordAttachmentSignal(file.name);
        try {
          await dispatchDiscordDrop(composer, file);
          if (await waitForDiscordAttachment(file.name, beforeSignal)) {
            return withOptionalNameResult({ success: true, method: 'discord-drop-event' }, composer);
          }
        } catch (dropError) {
          console.warn('[Mojify] Discord drop route failed:', dropError);
        }

        return { success: false, error: 'Discord did not accept the media' };
      };

      // Instagram attaches media through a hidden file input
      // (accept="audio/*,.mp4,.mov,.png,.jpg,.jpeg") — the same input the
      // composer's "Add Photo or Video" button feeds after the system
      // picker. Every route is verified against Instagram's attachment
      // signal; no route reports success blindly.
      const findInstagramComposer = () => {
        const selectors = ['[contenteditable="true"][role="textbox"]', '[contenteditable="true"]', 'textarea'];
        for (const selector of selectors) {
          const matches = Array.from(document.querySelectorAll(selector)).filter(isVisible);
          if (matches.length > 0) return matches[matches.length - 1];
        }
        return null;
      };

      const findInstagramMediaInput = () => {
        const inputs = Array.from(document.querySelectorAll('input[type="file"]'))
          .filter((input) => !input.disabled && /image|\.png|\.jpe?g|\.gif/i.test(input.accept || ''));
        if (inputs.length === 0) return null;
        const scoreInput = (input) => {
          const accept = String(input.accept || '').toLowerCase();
          let score = 0;
          if (accept.includes('.png')) score += 4;
          if (input.multiple) score += 2;
          return score;
        };
        return inputs.sort((a, b) => scoreInput(b) - scoreInput(a))[0];
      };

      const getInstagramAttachmentSignal = (fileName = '') => {
        const lowerFileName = String(fileName || '').toLowerCase();
        const removeLabels = Array.from(document.querySelectorAll('[aria-label]'))
          .map((el) => el.getAttribute('aria-label') || '')
          .filter((label) => /^remove attachment/i.test(label));
        const blobImgs = Array.from(document.querySelectorAll('img'))
          .filter((img) => (img.src || '').startsWith('blob:')).length;
        return {
          removeCount: removeLabels.length,
          hasFilename: Boolean(lowerFileName && removeLabels.some((label) => label.toLowerCase().includes(lowerFileName))),
          blobImgs
        };
      };

      const waitForInstagramAttachment = async (fileName, beforeSignal, timeoutMs = 4500) => {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
          const signal = getInstagramAttachmentSignal(fileName);
          if (
            signal.hasFilename ||
            signal.removeCount > (beforeSignal?.removeCount || 0) ||
            signal.blobImgs > (beforeSignal?.blobImgs || 0)
          ) {
            return true;
          }
          await sleep(120);
        }
        // Hidden-tab timer throttling can clamp sleep(120) well past the
        // timeout window — never report failure without one last look.
        const finalSignal = getInstagramAttachmentSignal(fileName);
        return finalSignal.hasFilename ||
          finalSignal.removeCount > (beforeSignal?.removeCount || 0) ||
          finalSignal.blobImgs > (beforeSignal?.blobImgs || 0);
      };

      const insertFileOnInstagram = async (file) => {
        const composer = findInstagramComposer();
        const mediaInput = findInstagramMediaInput();
        if (!composer && !mediaInput) {
          return { success: false, error: 'Open a direct message chat first' };
        }
        if (composer) composer.focus();

        // Route 1: hidden media file input (proven live: assignment +
        // input/change events is exactly what the attach button produces)
        if (mediaInput) {
          try {
            const beforeSignal = getInstagramAttachmentSignal(file.name);
            assignFilesToInput(mediaInput, file);
            if (await waitForInstagramAttachment(file.name, beforeSignal)) {
              // Gate background mojifyInputListener before insertNameText
              // types its synthetic `:` (Messenger double-insert note).
              window.__mojifyLastUpload = Date.now();
              return withOptionalNameResult({ success: true, method: 'instagram-file-input' }, composer);
            }
          } catch (inputError) {
            console.warn('[Mojify] Instagram file input route failed:', inputError);
          }
        }

        // Route 2: paste event on the composer ("Type message or paste image...")
        if (composer) {
          try {
            const beforeSignal = getInstagramAttachmentSignal(file.name);
            const dataTransfer = new DataTransfer();
            dataTransfer.items.add(file);
            composer.dispatchEvent(new ClipboardEvent('paste', {
              bubbles: true,
              cancelable: true,
              clipboardData: dataTransfer
            }));
            if (await waitForInstagramAttachment(file.name, beforeSignal)) {
              window.__mojifyLastUpload = Date.now();
              return withOptionalNameResult({ success: true, method: 'instagram-paste-event' }, composer);
            }
          } catch (pasteError) {
            console.warn('[Mojify] Instagram paste route failed:', pasteError);
          }
        }

        // Route 3: drag/drop sequence on the composer
        if (composer) {
          try {
            const beforeSignal = getInstagramAttachmentSignal(file.name);
            const dataTransfer = new DataTransfer();
            dataTransfer.items.add(file);
            const rect = composer.getBoundingClientRect();
            const x = Math.round(rect.left + rect.width / 2);
            const y = Math.round(rect.top + rect.height / 2);
            for (const eventType of ['dragenter', 'dragover', 'drop']) {
              const event = new DragEvent(eventType, {
                bubbles: true,
                cancelable: true,
                dataTransfer,
                clientX: x,
                clientY: y,
                screenX: x,
                screenY: y
              });
              if (eventType !== 'dragenter') event.preventDefault();
              composer.dispatchEvent(event);
              await sleep(80);
            }
            if (await waitForInstagramAttachment(file.name, beforeSignal)) {
              window.__mojifyLastUpload = Date.now();
              return withOptionalNameResult({ success: true, method: 'instagram-drop-event' }, composer);
            }
          } catch (dropError) {
            console.warn('[Mojify] Instagram drop route failed:', dropError);
          }
        }

        return { success: false, error: 'Instagram did not accept the media' };
      };

      // Create File directly from base64 (faster - no blob conversion)
      const base64 = base64Data.split(',')[1];
      const mimeMatch = base64Data.match(/data:([^;]+)/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';

      const byteCharacters = atob(base64);
      const byteNumbers = new Array(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
      }
      const byteArray = new Uint8Array(byteNumbers);

      // Create File object directly from byteArray
      const safeFilename = sanitizeUploadFilename(filename, trigger, mimeType);
      const file = new File([byteArray], safeFilename, { type: mimeType });

      if (/discord(app)?\.com$/i.test(window.location.hostname)) {
        return await insertFileOnDiscord(file);
      }

      if (/instagram\.com$/i.test(window.location.hostname)) {
        return await insertFileOnInstagram(file);
      }

      // Find input field
      const inputSelectors = [
        '[contenteditable="true"][role="textbox"]',
        '[contenteditable="true"]',
        'input[type="text"]',
        'textarea',
        '[data-testid="msg-input"]',
        '.public-DraftEditor-content',
        '#message-input'
      ];

      let inputField = null;
      for (const selector of inputSelectors) {
        const elements = document.querySelectorAll(selector);
        for (const element of elements) {
          if (element.offsetWidth > 0 && element.offsetHeight > 0) {
            inputField = element;
            break;
          }
        }
        if (inputField) break;
      }

      if (!inputField) {
        console.error("[Mojify] No input field found");
        return { success: false, error: 'Could not find input field' };
      }

      // Focus the input field
      inputField.focus();

      const dropTarget = inputField;
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);

      ['dragenter', 'dragover', 'drop'].forEach(eventType => {
        const event = new DragEvent(eventType, {
          bubbles: true,
          cancelable: true,
          dataTransfer
        });
        dropTarget.dispatchEvent(event);
      });

      console.log("[Mojify] File insertion completed for:", trigger);

      // Mark the upload moment so background.js's mojifyInputListener can
      // ignore the synthetic `:` characters that `insertNameText` is about
      // to type. Without this, typing `:name:` after the file drop retriggers
      // detectAndReplaceEmotes, which inserts the same file a second time
      // (Messenger/Facebook double-attach bug).
      window.__mojifyLastUpload = Date.now();

      return withOptionalNameResult({ success: true }, inputField);

    } catch (error) {
      console.error("[Mojify] Error in insertEmoteFromBase64:", error);
      return { success: false, error: error.message };
    }
  }

  // Load emotes from storage
  async function loadEmotes({ renderGrid = true, refreshPanels = true } = {}) {
    try {
      // Initialize IndexedDB if needed
      if (!emoteDB.db) {
        await emoteDB.init();
      }

      // Get metadata from chrome.storage
      const storageData = await new Promise((resolve) => {
        chrome.storage.local.get(['emoteMapping', 'channels'], resolve);
      });

      if (renderGrid) {
        emoteObjectUrlCache.forEach((url) => URL.revokeObjectURL(url));
        emoteObjectUrlCache.clear();
      }

      if (storageData.emoteMapping && Object.keys(storageData.emoteMapping).length > 0) {
        allEmotes = storageData.emoteMapping;
        const storedChannels = dedupeChannelsById(storageData.channels || []);
        // Stamp the resolved type onto each record so every downstream read
        // (grid filter, counts, tree, delete-group) sees the real platform —
        // background's heal owns the stored copy, this is display-side only.
        channels = storedChannels.map((channel) => ({
          ...channel,
          sourceType: resolveChannelSourceType(channel, storedChannels)
        }));
        if ((storageData.channels || []).length !== channels.length) {
          chrome.storage.local.set({ channels });
        }

        // Load metadata only on popup startup; fetch blobs lazily for visible cards.
        const indexedDBEmotes = await emoteDB.getAllEmoteMetadata();

        // Update global emoteDataMap for quick lookup
        emoteDataMap.clear();
        indexedDBEmotes.forEach((emote) => {
          const lookupKey = emote.triggerKey || emote.key;
          emoteDataMap.set(lookupKey, emote);
        });

        emoteLibraryLoaded = true;

        // Process channels using only IndexedDB data
        if (channels.length > 0) {
          channels.forEach(channel => {
            if (channel.emotes) {
              const processedEmotes = {};
              Object.entries(channel.emotes).forEach(([key, emoteInfo]) => {
                const url = typeof emoteInfo === 'string' ? emoteInfo : emoteInfo?.url;
                const emoteData = emoteDataMap.get(key);
                // Only include emotes that exist in IndexedDB
                if (emoteData) {
                  processedEmotes[key] = {
                    url: emoteData.url,
                    hasImageData: true
                  };
                }
              });
              channel.emotes = processedEmotes;
            }
          });
        }

        // If we have emotes but no channels (for backward compatibility)
        if (channels.length === 0) {
          const channelIds = await new Promise((resolve) => {
            chrome.storage.local.get(['channelIds'], (result) => resolve(result.channelIds));
          });

          if (channelIds && channelIds.length > 0) {
            // Create a single channel with emotes from IndexedDB only
            const processedEmotes = {};
            indexedDBEmotes.forEach(emoteData => {
              if (emoteData.key) {
                processedEmotes[emoteData.key] = {
                  url: emoteData.url,
                  hasImageData: true
                };
              }
            });

            channels = [{
              id: 'all',
              username: 'All Emotes',
              emotes: processedEmotes,
              sourceType: 'twitch'
            }];
            console.log('Created fallback channel with all emotes');
          }
        }

        updateEmoteCount();
        const validScopeValues = getValidScopeValuesForChannels(getVisibleChannelsForSource(getActiveLibrarySourceType()));
        if (!validScopeValues.has(activeChannelFilter)) {
          activeChannelFilter = 'all';
        }
        renderChannelFilterBar();
        emoteGridDirty = true;
        if (renderGrid) {
          filterAndDisplayEmotes();
        }
        renderRecentGrid();
        refreshSettingsPanels(refreshPanels);
        noEmotesMessage.style.display = 'none';
      } else {
        allEmotes = {};
        channels = [];
        emoteDataMap.clear();
        emoteLibraryLoaded = true;
        emoteGrid.innerHTML = '';
        noEmotesMessage.style.display = 'flex';
        paginationContainer.classList.add('hidden');
        emoteCount.textContent = '0';
        activeChannelFilter = 'all';
        renderChannelFilterBar();
        renderRecentGrid();
        refreshSettingsPanels(refreshPanels);
      }
    } catch (error) {
      console.error('Error loading emotes:', error);
      emoteGrid.innerHTML = '';
      noEmotesMessage.style.display = 'flex';
      paginationContainer.classList.add('hidden');
      emoteCount.textContent = '0';
    }
  }

  // Update emote count
  function updateEmoteCount() {
    const sourceType = getActiveLibrarySourceType();
    const countFromChannels = channels
      .filter((channel) => {
        const cst = getChannelSourceType(channel);
        return sourceType === 'all'
          ? (cst === 'twitch' || cst === 'discord' || cst === 'telegram')
          : cst === sourceType;
      })
      .reduce((total, channel) => {
        return total + Object.keys(channel?.emotes || {}).length;
      }, 0);

    // Count only what the grid can actually render: local IndexedDB assets.
    // emoteMapping/channels can outlive the blobs, so falling back to them
    // would show a count with an empty grid.
    const count = countFromChannels;
    emoteCount.textContent = count;
    const statLabel = document.querySelector('.stat-label-compact');
    if (statLabel) {
      statLabel.textContent = getActiveLibraryItemUnit();
    }
  }

  // Filter emotes based on search term
  function filterAndDisplayEmotes(resetPage = true) {
    const sortMode = getActiveSortMode();

    if (activeMediaTab === 'giphy') {
      if (resetPage) {
        currentPage = 1;
      }
      searchAndRenderGiphy();
      return;
    }
    if (activeMediaTab === 'klipy') {
      if (resetPage) {
        currentPage = 1;
      }
      searchAndRenderKlipy();
      return;
    }
    if (activeMediaTab === 'pixabay') {
      if (resetPage) {
        currentPage = 1;
      }
      searchAndRenderPixabay();
      return;
    }

    if (resetPage) {
      currentPage = 1;
    }

    if (!emoteLibraryLoaded) {
      emoteGridDirty = true;
      if (isLocalLibraryTab() && isTabActive('emotes')) {
        renderEmoteLoadingState();
        ensureEmoteLibraryLoaded({ renderGrid: true }).catch(() => {});
      }
      return;
    }

    const emoteKeys = isLocalLibraryTab()
      ? Array.from(new Set(
          getScopedChannelEntries(getVisibleChannelsForSource(getActiveLibrarySourceType()), sortMode)
            .flattenedEntries
            .map(({ key }) => key)
        ))
      : Object.keys(allEmotes);
    if (emoteKeys.length === 0) {
      if (isLocalLibraryTab()) {
        renderLibraryEmptyState();
      }
      return;
    }

    // Filter based on search term
    if (searchTerm === '') {
      // If no search term, we'll display by channel in renderEmoteGrid
      displayedEmotes = [];
      // Always hide load more button in channel view
      paginationContainer.classList.add('hidden');
      renderEmoteGrid();
    } else {
      // If searching, filter all emotes
      displayedEmotes = sortEmoteKeys(
        emoteKeys.filter(key => {
          const emoteName = key.replace(/:/g, '').toLowerCase();
          return emoteName.includes(searchTerm.toLowerCase());
        }),
        sortMode
      );

      // Display a subset of emotes for the current page
      renderEmoteGrid();
    }
  }

  function replaceFileExtension(filename, extension) {
    const safeExtension = String(extension || '').replace(/^\./, '') || 'bin';
    const baseName = String(filename || 'media').replace(/\.[^.]+$/, '');
    return `${baseName}.${safeExtension}`;
  }

  function sanitizeDownloadFilename(filename) {
    const safeName = String(filename || 'media')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+/, '')
      .replace(/\.+$/, '');

    return safeName || 'media.bin';
  }

  function fitEmoteTriggerText(triggerElement, {
    maxFontSize = 12,
    minFontSize = 7
  } = {}) {
    if (!triggerElement) return;

    const textElement = triggerElement.querySelector('.emote-trigger-text');
    if (!textElement) return;

    textElement.style.fontSize = `${maxFontSize}px`;
    textElement.style.transform = 'scaleX(1)';

    const availableWidth = triggerElement.clientWidth;
    if (!availableWidth) return;

    let fontSize = maxFontSize;
    while (textElement.scrollWidth > availableWidth && fontSize > minFontSize) {
      fontSize -= 0.5;
      textElement.style.fontSize = `${fontSize}px`;
    }

    if (textElement.scrollWidth > availableWidth) {
      const scale = Math.max(availableWidth / textElement.scrollWidth, 0.78);
      textElement.style.transform = `scaleX(${scale})`;
    }
  }

  function createEmoteItemElement(key, emoteDbData = null) {
    const emoteName = key.replace(/:/g, '');
    const emoteItem = document.createElement('div');
    emoteItem.className = 'emote-item';
    emoteItem.setAttribute('data-emote-key', key);
    const rawUrl = getEmotePreviewUrl(key, emoteDbData);
    const mediaType = String(emoteDbData?.mimeType || emoteDataMap.get(key)?.mimeType || '').toLowerCase();
    const isVideoPreview = mediaType.startsWith('video/');
    const hasLocalAsset = emoteDataMap.has(key);

    if (!hasLocalAsset) return null;

    const needsHydration = !emoteObjectUrlCache.has(key);
    const imageUrl = needsHydration ? PLACEHOLDER_PX : (emoteObjectUrlCache.get(key) || PLACEHOLDER_PX);

    emoteItem.innerHTML = `
      <button class="favorite-toggle ${favoriteEmotes.has(key) ? 'active' : ''}" type="button" aria-label="Toggle favorite">
        <i class="fas fa-star"></i>
      </button>
      <div class="emote-img-container">
        ${isVideoPreview
          ? `<video src="${imageUrl}" class="emote-img" muted loop playsinline preload="metadata" aria-label="${emoteName}"></video>`
          : `<img src="${imageUrl}" alt="${emoteName}" class="emote-img" loading="lazy" decoding="async">`}
      </div>
      <div class="emote-details">
        <div class="emote-trigger" title="${key}">
          <span class="emote-trigger-text">${key}</span>
        </div>
      </div>
    `;

    const favoriteButton = emoteItem.querySelector('.favorite-toggle');
    const imageElement = emoteItem.querySelector('.emote-img');
    const triggerElement = emoteItem.querySelector('.emote-trigger');
    
    if (isVideoPreview && imageElement) {
      // Use intersection observer for lazy video playback
      const observer = initVideoObserver();
      observer.observe(imageElement);
      
      // Set up video for lazy loading
      imageElement.addEventListener('canplay', () => {
        // Don't auto-play, let intersection observer handle it
      }, { once: true });
    }
    
    favoriteButton?.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      await toggleFavoriteEmote(key);
    });

    emoteItem.addEventListener('click', () => {
      insertEmoteIntoActiveTab(key, emoteItem);
    });

    hydrateEmoteImageElement(key, imageElement);
    requestAnimationFrame(() => fitEmoteTriggerText(triggerElement));

    return emoteItem;
  }

  function isWhatsAppAnimatedImage(blob, filename = '') {
    const type = String(blob?.type || '').toLowerCase();
    const lowerName = String(filename || '').toLowerCase();
    return (
      type === 'image/gif' ||
      lowerName.endsWith('.gif')
    );
  }

  function clearGifFrameRect(rgba, frameInfo, canvasWidth) {
    const startX = Math.max(0, frameInfo.x || 0);
    const startY = Math.max(0, frameInfo.y || 0);
    const endX = Math.min(canvasWidth, startX + (frameInfo.width || 0));
    const endY = Math.min(rgba.length / 4 / canvasWidth, startY + (frameInfo.height || 0));

    for (let y = startY; y < endY; y += 1) {
      const rowOffset = (y * canvasWidth) * 4;
      for (let x = startX; x < endX; x += 1) {
        const pixelOffset = rowOffset + (x * 4);
        rgba[pixelOffset] = 0;
        rgba[pixelOffset + 1] = 0;
        rgba[pixelOffset + 2] = 0;
        rgba[pixelOffset + 3] = 0;
      }
    }
  }

  async function getSupportedWhatsAppVideoEncoderConfig(width, height) {
    const evenWidth = width % 2 === 0 ? width : width + 1;
    const evenHeight = height % 2 === 0 ? height : height + 1;
    const candidateCodecs = [
      'avc1.42E01E',
      'avc1.42001E',
      'avc1.4D401E',
      'avc1.64001F'
    ];

    for (const codec of candidateCodecs) {
      try {
        const support = await VideoEncoder.isConfigSupported({
          codec,
          width: evenWidth,
          height: evenHeight,
          bitrate: 2_000_000,
          framerate: 30,
          avc: { format: 'avc' }
        });

        if (support?.supported) {
          return {
            codec,
            width: evenWidth,
            height: evenHeight,
            bitrate: 2_000_000,
            framerate: 30,
            avc: { format: 'avc' }
          };
        }
      } catch (error) {
        // Try the next codec string.
      }
    }

    return null;
  }

  async function convertAnimatedImageForWhatsApp(blob, filename = 'media.gif') {
    if (!(window.GifReader && window.Mp4Muxer && window.VideoEncoder && window.VideoFrame)) {
      throw new Error('Required browser video APIs are not available for GIF conversion');
    }

    const lowerName = String(filename || '').toLowerCase();
    const mimeType = String(blob?.type || '').toLowerCase();
    if (mimeType !== 'image/gif' && !lowerName.endsWith('.gif')) {
      throw new Error('This WhatsApp conversion path currently supports GIF files only');
    }

    const gifBuffer = await blob.arrayBuffer();
    const gifReader = new window.GifReader(new Uint8Array(gifBuffer));
    const videoConfig = await getSupportedWhatsAppVideoEncoderConfig(gifReader.width, gifReader.height);
    if (!videoConfig) {
      throw new Error('H.264 encoding is not supported in this browser');
    }
    const logicalWidth = gifReader.width;
    const logicalHeight = gifReader.height;
    const outputWidth = videoConfig.width;
    const outputHeight = videoConfig.height;
    const frameCount = gifReader.numFrames();

    if (!frameCount) {
      throw new Error('GIF does not contain any frames');
    }

    const rgba = new Uint8ClampedArray(logicalWidth * logicalHeight * 4);
    const restoreStates = new Array(frameCount).fill(null);
    let previousFrameInfo = null;

    const canvas = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(outputWidth, outputHeight)
      : document.createElement('canvas');
    canvas.width = outputWidth;
    canvas.height = outputHeight;

    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      throw new Error('Could not create canvas context for GIF conversion');
    }

    const muxerTarget = new window.Mp4Muxer.ArrayBufferTarget();
    const muxer = new window.Mp4Muxer.Muxer({
      target: muxerTarget,
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
      video: {
        codec: 'avc',
        width: outputWidth,
        height: outputHeight,
        frameRate: 30
      }
    });

    let encoderError = null;
    const encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (error) => {
        encoderError = error;
      }
    });

    encoder.configure(videoConfig);

    let timestampUs = 0;
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
      const frameInfo = gifReader.frameInfo(frameIndex);

      if (previousFrameInfo) {
        if (previousFrameInfo.disposal === 2) {
          clearGifFrameRect(rgba, previousFrameInfo, logicalWidth);
        } else if (previousFrameInfo.disposal === 3 && restoreStates[frameIndex - 1]) {
          rgba.set(restoreStates[frameIndex - 1]);
        }
      }

      if (frameInfo.disposal === 3) {
        restoreStates[frameIndex] = new Uint8ClampedArray(rgba);
      }

      gifReader.decodeAndBlitFrameRGBA(frameIndex, rgba);

      const imageData = new ImageData(rgba, logicalWidth, logicalHeight);
      context.clearRect(0, 0, outputWidth, outputHeight);
      context.putImageData(imageData, 0, 0);

      const durationMs = Math.max(20, ((frameInfo.delay || 10) * 10));
      const durationUs = durationMs * 1000;
      const videoFrame = new VideoFrame(canvas, {
        timestamp: timestampUs,
        duration: durationUs
      });

      encoder.encode(videoFrame, { keyFrame: frameIndex === 0 || frameIndex % 30 === 0 });
      videoFrame.close();

      timestampUs += durationUs;
      previousFrameInfo = frameInfo;
    }

    await encoder.flush();
    encoder.close();

    if (encoderError) {
      throw encoderError;
    }

    muxer.finalize();

    const videoBlob = new Blob([muxerTarget.buffer], { type: 'video/mp4' });
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Failed to encode converted MP4'));
      reader.readAsDataURL(videoBlob);
    });

    return {
      blob: videoBlob,
      dataUrl,
      filename: replaceFileExtension(filename, 'mp4')
    };
  }

  function initMediaTabs() {
    updateSortToolbarVisibility();
    mediaTabButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const selectedTab = button.dataset.mediaTab;
        if (!selectedTab || selectedTab === activeMediaTab) return;

        activeMediaTab = selectedTab;
        scopeDrawerOpen = false;
        mediaTabButtons.forEach(btn => btn.classList.remove('active'));
        button.classList.add('active');
        updateSortToolbarVisibility();
        updateEmoteCount();

        if (searchInput) {
          if (selectedTab === 'all') {
            searchInput.placeholder = 'Search all emotes, stickers, and media';
          } else if (selectedTab === 'discord') {
            searchInput.placeholder = 'Search imported Discord media';
          } else if (selectedTab === 'telegram') {
            searchInput.placeholder = 'Search imported Telegram stickers';
          } else if (selectedTab === 'twitch') {
            searchInput.placeholder = 'Search emotes, GIFs, or reaction media';
          } else {
            searchInput.placeholder = 'Search emotes, GIFs, or reaction media';
          }
          searchInput.focus();
        }

        if (isLocalLibraryTab(selectedTab) && isTabActive('emotes') && !emoteLibraryLoaded) {
          renderEmoteLoadingState();
          ensureEmoteLibraryLoaded({ renderGrid: true }).catch(() => {});
          return;
        }

        filterAndDisplayEmotes(true);
      });
    });
  }

  async function searchAndRenderGiphy() {
    paginationContainer.classList.add('hidden');
    emoteGrid.innerHTML = '';

    if (searchTerm === '') {
      emoteGrid.innerHTML = `
        <div class="no-emotes-message" style="grid-column: 1 / -1;">
          <p>Search for GIFs on Giphy</p>
        </div>
      `;
      return;
    }

    const { apiKeys = {} } = await new Promise((resolve) => {
      chrome.storage.local.get(['apiKeys'], resolve);
    });

    if (!apiKeys.giphy) {
      emoteGrid.innerHTML = `
        <div class="no-emotes-message" style="grid-column: 1 / -1;">
          <p>Add your Giphy API key first in API Key Settings.</p>
        </div>
      `;
      return;
    }

    try {
      const requestUrl = new URL('https://api.giphy.com/v1/gifs/search');
      requestUrl.searchParams.set('api_key', apiKeys.giphy);
      requestUrl.searchParams.set('q', searchTerm);
      requestUrl.searchParams.set('limit', '24');
      requestUrl.searchParams.set('offset', '0');
      requestUrl.searchParams.set('rating', 'pg-13');
      requestUrl.searchParams.set('lang', 'en');

      const response = await fetch(requestUrl.toString());
      if (!response.ok) {
        throw new Error(`Giphy request failed (${response.status})`);
      }

      const payload = await response.json();
      giphyResults = payload.data || [];
      renderGiphyGrid();
    } catch (error) {
      console.error('Giphy search failed:', error);
      emoteGrid.innerHTML = `
        <div class="no-emotes-message" style="grid-column: 1 / -1;">
          <p>Could not load Giphy results.</p>
        </div>
      `;
    }
  }

  async function searchAndRenderKlipy() {
    paginationContainer.classList.add('hidden');
    emoteGrid.innerHTML = '';

    if (searchTerm === '') {
      emoteGrid.innerHTML = `
        <div class="no-emotes-message" style="grid-column: 1 / -1;">
          <p>Search for GIFs on Klipy</p>
        </div>
      `;
      return;
    }

    const { apiKeys = {} } = await new Promise((resolve) => {
      chrome.storage.local.get(['apiKeys'], resolve);
    });

    if (!apiKeys.klipy) {
      emoteGrid.innerHTML = `
        <div class="no-emotes-message" style="grid-column: 1 / -1;">
          <p>Add your Klipy API key first in API Key Settings.</p>
        </div>
      `;
      return;
    }

    try {
      const requestUrl = new URL('https://api.klipy.com/v2/search');
      requestUrl.searchParams.set('key', apiKeys.klipy);
      requestUrl.searchParams.set('q', searchTerm);
      requestUrl.searchParams.set('limit', '24');
      requestUrl.searchParams.set('locale', 'en_US');
      requestUrl.searchParams.set('media_filter', 'gif');

      const response = await fetch(requestUrl.toString());
      if (!response.ok) {
        throw new Error(`Klipy request failed (${response.status})`);
      }

      const payload = await response.json();
      klipyResults = payload.results || payload.data || [];
      renderKlipyGrid();
    } catch (error) {
      console.error('Klipy search failed:', error);
      emoteGrid.innerHTML = `
        <div class="no-emotes-message" style="grid-column: 1 / -1;">
          <p>Could not load Klipy results.</p>
        </div>
      `;
    }
  }

  async function searchAndRenderPixabay() {
    paginationContainer.classList.add('hidden');
    emoteGrid.innerHTML = '';

    if (searchTerm === '') {
      emoteGrid.innerHTML = `
        <div class="no-emotes-message" style="grid-column: 1 / -1;">
          <p>Search for images on Pixabay</p>
        </div>
      `;
      return;
    }

    const { apiKeys = {} } = await new Promise((resolve) => {
      chrome.storage.local.get(['apiKeys'], resolve);
    });

    if (!apiKeys.pixabay) {
      emoteGrid.innerHTML = `
        <div class="no-emotes-message" style="grid-column: 1 / -1;">
          <p>Add your Pixabay API key first in API Key Settings.</p>
        </div>
      `;
      return;
    }

    try {
      const requestUrl = new URL('https://pixabay.com/api/');
      requestUrl.searchParams.set('key', apiKeys.pixabay);
      requestUrl.searchParams.set('q', searchTerm);
      requestUrl.searchParams.set('per_page', '24');
      requestUrl.searchParams.set('safesearch', 'true');
      requestUrl.searchParams.set('image_type', 'photo');

      const response = await fetch(requestUrl.toString());
      if (!response.ok) {
        throw new Error(`Pixabay request failed (${response.status})`);
      }

      const payload = await response.json();
      pixabayResults = payload.hits || [];
      renderPixabayGrid();
    } catch (error) {
      console.error('Pixabay search failed:', error);
      emoteGrid.innerHTML = `
        <div class="no-emotes-message" style="grid-column: 1 / -1;">
          <p>Could not load Pixabay results.</p>
        </div>
      `;
    }
  }

  function renderGiphyGrid() {
    emoteGrid.innerHTML = '';

    if (giphyResults.length === 0) {
      emoteGrid.innerHTML = `
        <div class="no-emotes-message" style="grid-column: 1 / -1;">
          <p>No GIFs found for "${searchTerm}"</p>
        </div>
      `;
      return;
    }

    const section = document.createElement('div');
    section.className = 'channel-section giphy-section';
    section.innerHTML = `
      <div class="channel-header">
        <div class="channel-header-content">
          <span class="channel-name">Giphy Results</span>
          <span class="channel-emote-count">${giphyResults.length} GIFs</span>
        </div>
      </div>
    `;

    const grid = document.createElement('div');
    grid.className = 'giphy-grid';

    giphyResults.forEach((item) => {
      const previewUrl = item?.images?.fixed_height_small?.url || item?.images?.preview_gif?.url;
      const fullGifUrl = item?.images?.original?.url || previewUrl;
      const whatsappVideoUrl =
        item?.images?.original?.mp4 ||
        item?.images?.downsized_large?.mp4 ||
        item?.images?.fixed_height?.mp4 ||
        item?.images?.preview?.mp4 ||
        null;
      if (!previewUrl || !fullGifUrl) return;

      const card = document.createElement('div');
      card.className = 'giphy-item';
      card.innerHTML = `
        <img src="${previewUrl}" alt="${item.title || 'GIF'}">
        <div class="giphy-caption">${item.title || 'Untitled GIF'}</div>
      `;

      card.addEventListener('click', () => {
        insertRemoteMediaIntoActiveTab(fullGifUrl, item.title || 'giphy', {
          whatsappUrl: whatsappVideoUrl
        });
      });

      grid.appendChild(card);
    });

    section.appendChild(grid);

    const attribution = document.createElement('div');
    attribution.className = 'giphy-attribution';
    attribution.innerHTML = `<div class="giphy-attribution-pill"><svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5 7v10h6.5a4.5 4.5 0 0 0 0-9H8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 10h3l-3 7h4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Powered by GIPHY</span></div>`;
    section.appendChild(attribution);

    emoteGrid.appendChild(section);
  }

  function renderKlipyGrid() {
    emoteGrid.innerHTML = '';

    if (klipyResults.length === 0) {
      emoteGrid.innerHTML = `
        <div class="no-emotes-message" style="grid-column: 1 / -1;">
          <p>No GIFs found for "${searchTerm}"</p>
        </div>
      `;
      return;
    }

    const section = document.createElement('div');
    section.className = 'channel-section';
    section.innerHTML = `
      <div class="channel-header">
        <div class="channel-header-content">
          <span class="channel-name">Klipy Results</span>
          <span class="channel-emote-count">${klipyResults.length} GIFs</span>
        </div>
      </div>
    `;

    const grid = document.createElement('div');
    grid.className = 'giphy-grid';

    klipyResults.forEach((item) => {
      const previewUrl =
        item?.media_formats?.tinygif?.url ||
        item?.media_formats?.gif?.url ||
        item?.media?.[0]?.tinygif?.url;
      const fullGifUrl =
        item?.media_formats?.gif?.url ||
        item?.media_formats?.tinygif?.url ||
        item?.media?.[0]?.gif?.url ||
        previewUrl;
      const whatsappVideoUrl =
        item?.media_formats?.mp4?.url ||
        item?.media_formats?.tinymp4?.url ||
        item?.media?.[0]?.mp4?.url ||
        item?.media?.[0]?.tinymp4?.url ||
        null;

      if (!previewUrl || !fullGifUrl) return;

      const card = document.createElement('div');
      card.className = 'giphy-item';
      card.innerHTML = `
        <img src="${previewUrl}" alt="${item.title || 'GIF'}">
        <div class="giphy-caption">${item.title || 'Untitled GIF'}</div>
      `;

      card.addEventListener('click', () => {
        insertRemoteMediaIntoActiveTab(fullGifUrl, item.title || 'klipy', {
          whatsappUrl: whatsappVideoUrl
        });
      });

      grid.appendChild(card);
    });

    section.appendChild(grid);
    emoteGrid.appendChild(section);
  }

  function renderPixabayGrid() {
    emoteGrid.innerHTML = '';

    if (pixabayResults.length === 0) {
      emoteGrid.innerHTML = `
        <div class="no-emotes-message" style="grid-column: 1 / -1;">
          <p>No images found for "${searchTerm}"</p>
        </div>
      `;
      return;
    }

    const section = document.createElement('div');
    section.className = 'channel-section';
    section.innerHTML = `
      <div class="channel-header">
        <div class="channel-header-content">
          <span class="channel-name">Pixabay Results</span>
          <span class="channel-emote-count">${pixabayResults.length} images</span>
        </div>
      </div>
    `;

    const grid = document.createElement('div');
    grid.className = 'giphy-grid';

    pixabayResults.forEach((item) => {
      const previewUrl = item?.webformatURL || item?.previewURL;
      const fullUrl = item?.largeImageURL || item?.webformatURL || item?.previewURL;
      if (!previewUrl || !fullUrl) return;

      const card = document.createElement('div');
      card.className = 'giphy-item';
      card.innerHTML = `
        <img src="${previewUrl}" alt="${item.tags || 'Image'}">
        <div class="giphy-caption">${item.tags || 'Untitled image'}</div>
      `;

      card.addEventListener('click', () => {
        insertRemoteMediaIntoActiveTab(fullUrl, item.tags || 'pixabay');
      });

      grid.appendChild(card);
    });

    section.appendChild(grid);
    emoteGrid.appendChild(section);
  }

  function insertRemoteMediaIntoActiveTab(mediaUrl, title, options = {}) {
    chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
      if (tabs.length === 0) {
        showToast('No active tab found', 'error');
        return;
      }

      const currentTab = tabs[0];
      const currentUrl = currentTab.url || '';
      const isWhatsApp = currentUrl.includes('web.whatsapp.com');
      const resolvedMediaUrl = isWhatsApp && options.whatsappUrl
        ? options.whatsappUrl
        : mediaUrl;

      if (!options.skipRecentTracking) {
        await addRecentItem({
          type: 'remote',
          mediaUrl,
          whatsappUrl: options.whatsappUrl || '',
          previewUrl: options.previewUrl || mediaUrl,
          label: sanitizeRecentLabel(title, 'Media')
        });
      }

      try {
        const response = await fetch(resolvedMediaUrl);
        if (!response.ok) {
          throw new Error('Failed to download media');
        }

        const blob = await response.blob();
        const safeTitle = (title || 'media').replace(/[^a-z0-9-_]/gi, '_').slice(0, 40);
        const emoteNameText = getEmoteNameText(safeTitle, 'MEDIA');
        const extension = (blob.type.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '');
        let base64Data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('Failed to convert media'));
          reader.readAsDataURL(blob);
        });
        let outputFilename = `${safeTitle}.${extension}`;
        let outputMimeType = blob.type || 'application/octet-stream';
        let outputBlob = blob;

        if (isWhatsApp) {
          if (isWhatsAppAnimatedImage(blob, outputFilename)) {
            const converted = await convertAnimatedImageForWhatsApp(blob, outputFilename);
            base64Data = converted.dataUrl;
            outputFilename = converted.filename;
            outputMimeType = converted.blob.type || outputMimeType;
            outputBlob = converted.blob;
          }

          const insertResult = await sendWhatsAppInternalMedia(
            currentTab.id,
            base64Data,
            outputFilename,
            outputMimeType,
            emoteNameText
          );

          if (insertResult?.success) {
            showToast('Media sent through WhatsApp internal sender', 'success');
          } else {
            showToast(insertResult?.error || 'Could not send media on WhatsApp', 'error');
          }
          return;
        }

        chrome.scripting.executeScript({
          target: { tabId: currentTab.id },
          func: insertEmoteFromBase64,
          args: [base64Data, outputFilename, `:${safeTitle}:`, emoteNameText]
        }, (result) => {
          if (chrome.runtime.lastError) {
            showToast('Connection error - refresh the page and retry', 'error');
            return;
          }

          const insertionResponse = result?.[0]?.result;
          if (insertionResponse?.success) {
            showToast('Media inserted successfully', 'success');
          } else {
            showToast(insertionResponse?.error || 'Could not insert media', 'error');
          }
        });
      } catch (error) {
        console.error('Insert media failed:', error);
        showToast('Failed to insert media', 'error');
      }
    });
  }

  // Render the emote grid
  // One place for the "nothing to show" state on the local library tabs.
  // When the emote listing (emoteMapping/channels) is non-empty but IndexedDB
  // holds no assets, say that out loud instead of rendering a blank grid.
  function renderLibraryEmptyState() {
    paginationContainer.classList.add('hidden');

    const listedCount = Object.keys(allEmotes).length;
    if (listedCount > 0 && emoteDataMap.size === 0) {
      emoteGrid.innerHTML = `
        <div class="no-emotes-message library-missing-assets" style="grid-column: 1 / -1;">
          <p>${listedCount} ${getActiveLibraryItemUnit()} listed, but the media files are missing from local storage</p>
          <p class="empty-subtitle wide">Run <strong>Refresh All</strong> on the Emotes tab to re-download them from your saved sources.</p>
        </div>
      `;
      return;
    }

    const emptyMessage = activeMediaTab === 'all'
      ? 'No emotes, stickers, or media imported yet'
      : activeMediaTab === 'discord' ? 'No Discord emojis or stickers imported yet'
      : activeMediaTab === 'telegram' ? 'No Telegram stickers imported yet'
      : 'No emotes loaded';
    emoteGrid.innerHTML = `
      <div class="no-emotes-message" style="grid-column: 1 / -1;">
        <p>${emptyMessage}</p>
      </div>
    `;
  }

  function renderEmoteGrid(force = false) {
    if (!force && !isTabActive('emotes')) {
      emoteGridDirty = true;
      return;
    }

    emoteGridDirty = false;
    const sortMode = getActiveSortMode();
    emoteGrid.innerHTML = '';

    // If no search term, ensure load more button is hidden
    if (searchTerm === '') {
      paginationContainer.classList.add('hidden');
    }

    // If no emotes match the search
    if (displayedEmotes.length === 0 && searchTerm !== '' && Object.keys(allEmotes).length > 0) {
      emoteGrid.innerHTML = `
        <div class="no-emotes-message" style="grid-column: 1 / -1;">
          <p>No emotes found for "${searchTerm}"</p>
        </div>
      `;
      paginationContainer.classList.add('hidden');
      return;
    }

    // If we're searching, show search results in channel format
    if (searchTerm !== '') {
      clampCurrentPageToItemCount(displayedEmotes.length);
      const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
      const endIndex = startIndex + ITEMS_PER_PAGE;
      const emotesToShow = displayedEmotes.slice(startIndex, endIndex);

      // Create a search results section similar to channel format
      const searchSection = document.createElement('div');
      searchSection.className = 'channel-section';

      // Create search header
      const searchHeader = document.createElement('div');
      searchHeader.className = 'channel-header';
      searchHeader.innerHTML = `
        <div class="channel-header-content">
          <span class="channel-name">Search Results</span>
          <span class="channel-emote-count">${emotesToShow.length} emotes</span>
        </div>
      `;

      // Create search emotes container
      const searchEmotes = document.createElement('div');
      searchEmotes.className = 'channel-emotes';

      emotesToShow.forEach(key => {
        const emoteDbData = emoteDataMap.get(key);
        const emoteItem = createEmoteItemElement(key, emoteDbData);
        if (emoteItem) {
          searchEmotes.appendChild(emoteItem);
        }
      });

      searchSection.appendChild(searchHeader);
      searchSection.appendChild(searchEmotes);
      emoteGrid.appendChild(searchSection);

      // Update pagination visibility
      const totalPages = Math.ceil(displayedEmotes.length / ITEMS_PER_PAGE);
      if (totalPages > 1) {
        paginationContainer.classList.remove('hidden');
        paginationPrevBtn.disabled = currentPage <= 1;
        paginationNextBtn.disabled = currentPage >= totalPages;
        paginationInfo.textContent = `Page ${currentPage} of ${totalPages}`;
      } else {
        paginationContainer.classList.add('hidden');
      }
    } else {
      const visibleChannels = getVisibleChannelsForSource();
      const visibleChannelGroups = buildVisibleChannelGroups(visibleChannels);
      renderChannelFilterBar();
      const activeScopeLabel = getScopeLabel(visibleChannels, visibleChannelGroups);
      const { flattenedEntries } = getScopedChannelEntries(visibleChannels, sortMode);

      if (flattenedEntries.length === 0 && isLocalLibraryTab()) {
        renderLibraryEmptyState();
        return;
      }

      clampCurrentPageToItemCount(flattenedEntries.length);
      const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
      const endIndex = startIndex + ITEMS_PER_PAGE;

      const section = document.createElement('div');
      section.className = 'channel-section';

      const emotesToShow = flattenedEntries.slice(startIndex, endIndex);

      const channelEmotes = document.createElement('div');
      channelEmotes.className = 'channel-emotes';

      emotesToShow.forEach(({ key }) => {
        const emoteItem = createEmoteItemElement(key, emoteDataMap.get(key));
        if (emoteItem) {
          channelEmotes.appendChild(emoteItem);
        }
      });

      section.appendChild(channelEmotes);
      emoteGrid.appendChild(section);

      if (endIndex < flattenedEntries.length || currentPage > 1) {
        const totalPages = Math.ceil(flattenedEntries.length / ITEMS_PER_PAGE);
        paginationContainer.classList.remove('hidden');
        paginationPrevBtn.disabled = currentPage <= 1;
        paginationNextBtn.disabled = currentPage >= totalPages;
        paginationInfo.textContent = `Page ${currentPage} of ${totalPages}`;
      } else {
        paginationContainer.classList.add('hidden');
      }
    }
  }

  // Pagination controls
  paginationPrevBtn.addEventListener('click', () => {
    if (!isLocalLibraryTab()) return;
    if (currentPage > 1) {
      currentPage--;
      renderEmoteGrid();
      
      emoteGrid.scrollIntoView({ block: 'start' });
    }
  });

  paginationNextBtn.addEventListener('click', () => {
    if (!isLocalLibraryTab()) return;
    currentPage++;
    renderEmoteGrid();
    
    emoteGrid.scrollIntoView({ block: 'start' });
  });

  // Search functionality
  searchInput.addEventListener('input', (e) => {
    searchTerm = e.target.value.trim();
    if (giphySearchTimeout) {
      clearTimeout(giphySearchTimeout);
    }
    giphySearchTimeout = setTimeout(() => {
      filterAndDisplayEmotes();
    }, 250);
  });

  sortSelect?.addEventListener('change', (event) => {
    activeSortMode = event.target.value || 'source';
    saveSortMode(activeSortMode);
    filterAndDisplayEmotes();
  });

  // Load saved channel IDs
  function loadChannelIds() {
    chrome.storage.local.get(['channelIds'], (result) => {
      if (result.channelIds) {
        channelIdsInput.value = result.channelIds.join('\n');
      }
    });
  }

  // Clear all storage
  clearAllStorageBtn.addEventListener('click', async () => {
    const confirmed = await showConfirmDialog(
      'Clear All Data',
      'This will delete all emote data and channel IDs permanently.',
      'Clear All',
      'Cancel',
      true
    );

    if (!confirmed) {
      return;
    }

    // Clear all storage including channelIds - this will trigger automatic cleanup via storage listener
    chrome.storage.local.clear(() => {
      // Also clear the channel IDs input field
      channelIdsInput.value = '';

      // Hide progress if showing
      downloadProgress.classList.add('hidden');

      // Reset UI
      loadEmotes();
      updateChannelManagement();
      updateStorageInfo();

      showToast('All data cleared successfully');
    });
  });

  // Download/refresh emotes
  downloadButton.addEventListener('click', () => {
    handleRefreshAllSourcesClick();
  });

  refreshAllSourcesButton?.addEventListener('click', (event) => {
    handleRefreshAllSourcesClick(event.currentTarget);
  });

  async function handleRefreshAllSourcesClick(triggerButton = null) {
    const originalHtml = triggerButton?.innerHTML || '';

    try {
      if (triggerButton) {
        triggerButton.disabled = true;
        triggerButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Refreshing</span>';
      }

      const { downloadInProgress } = await new Promise((resolve) => {
        chrome.storage.local.get(['downloadInProgress'], resolve);
      });

      if (downloadInProgress) {
        showToast('Download already in progress', 'error');
        return;
      }

      await refreshAllSavedSources();
      searchInput.value = '';
      searchTerm = '';
    } catch (error) {
      console.error('[Mojify] Refresh all failed:', error);
      finishDownloadFlow({ error: error.message || 'Refresh failed' });
    } finally {
      if (triggerButton) {
        triggerButton.disabled = false;
        triggerButton.innerHTML = originalHtml;
      }
    }
  }

  refreshSourceButton?.addEventListener('click', (event) => {
    handleRefreshSourceClick(event.currentTarget);
  });

  stopDownloadButton?.addEventListener('click', async () => {
    try {
      await chrome.runtime.sendMessage({ action: 'cancelDownload' });
      showToast('Download stopped', 'info');
    } catch (e) {
      showToast('Failed to stop download', 'error');
    }
  });

  async function handleRefreshSourceClick(triggerButton = null) {
    const originalHtml = triggerButton?.innerHTML || '';
    const sourceType = activeMediaTab;

    if (sourceType !== 'twitch' && sourceType !== 'discord' && sourceType !== 'telegram') return;

    try {
      if (triggerButton) {
        triggerButton.disabled = true;
        triggerButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Refreshing</span>';
      }

      const { downloadInProgress } = await new Promise((resolve) => {
        chrome.storage.local.get(['downloadInProgress'], resolve);
      });

      if (downloadInProgress) {
        showToast('Download already in progress', 'error');
        return;
      }

      await refreshSourceByType(sourceType);
      searchInput.value = '';
      searchTerm = '';
    } catch (error) {
      console.error('[Mojify] Source refresh failed:', error);
      showToast(error.message || 'Refresh failed', 'error');
    } finally {
      if (triggerButton) {
        triggerButton.disabled = false;
        triggerButton.innerHTML = originalHtml;
      }
    }
  }

  // Button press effect for all buttons
  function addButtonEffects() {
    const buttons = document.querySelectorAll('button');

    buttons.forEach(button => {
      button.addEventListener('mousedown', () => {
        if (!button.disabled) {
          button.style.transform = 'scale(0.97)';
        }
      });

      button.addEventListener('mouseup', () => {
        button.style.transform = '';
      });

      button.addEventListener('mouseleave', () => {
        button.style.transform = '';
      });
    });
  }

  // Add to the document ready event after initialization code
  function initDebugSection() {
    const toggleDebugBtn = document.getElementById('toggle-debug');
    const debugContent = document.getElementById('debug-content');
    const findFieldBtn = document.getElementById('debug-find-field');
    const insertTextBtn = document.getElementById('debug-insert-text');
    const detectPageBtn = document.getElementById('debug-detect-page');
    const testDragDropBtn = document.getElementById('debug-test-dragdrop');
    const debugResultContent = document.querySelector('.debug-result-content');

    // Toggle debug section visibility
    toggleDebugBtn.addEventListener('click', () => {
      if (debugContent.style.display === 'none') {
        debugContent.style.display = 'block';
        toggleDebugBtn.textContent = 'Hide';
      } else {
        debugContent.style.display = 'none';
        toggleDebugBtn.textContent = 'Show';
      }
    });

    // Find text field debug
    findFieldBtn.addEventListener('click', () => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs.length === 0) {
          setDebugResult('No active tab found', 'error');
          return;
        }

        const currentTab = tabs[0];

        setDebugResult('Finding text field...', 'loading');

        chrome.scripting.executeScript({
          target: { tabId: currentTab.id },
          func: debugFindTextField
        }).then((results) => {
          if (results && results[0] && results[0].result) {
            setDebugResult(results[0].result, results[0].result.includes('Found') ? 'success' : 'error');
          } else {
            setDebugResult('No result returned', 'error');
          }
        }).catch((error) => {
          setDebugResult(`Error: ${error.message}`, 'error');
        });
      });
    });

    // Insert test text
    insertTextBtn.addEventListener('click', () => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs.length === 0) {
          setDebugResult('No active tab found', 'error');
          return;
        }

        const currentTab = tabs[0];

        setDebugResult('Inserting test text...', 'loading');

        chrome.scripting.executeScript({
          target: { tabId: currentTab.id },
          func: debugInsertTestText
        }).then((results) => {
          if (results && results[0] && results[0].result) {
            setDebugResult(results[0].result, results[0].result.includes('Success') ? 'success' : 'error');
          } else {
            setDebugResult('No result returned', 'error');
          }
        }).catch((error) => {
          setDebugResult(`Error: ${error.message}`, 'error');
        });
      });
    });

    // Detect page structure
    detectPageBtn.addEventListener('click', () => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs.length === 0) {
          setDebugResult('No active tab found', 'error');
          return;
        }

        const currentTab = tabs[0];

        setDebugResult('Analyzing page...', 'loading');

        chrome.scripting.executeScript({
          target: { tabId: currentTab.id },
          func: debugAnalyzePage
        }).then((results) => {
          if (results && results[0] && results[0].result) {
            setDebugResult(results[0].result);
          } else {
            setDebugResult('No result returned', 'error');
          }
        }).catch((error) => {
          setDebugResult(`Error: ${error.message}`, 'error');
        });
      });
    });

    // Test drag and drop functionality
    testDragDropBtn.addEventListener('click', () => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs.length === 0) {
          setDebugResult('No active tab found', 'error');
          return;
        }

        const currentTab = tabs[0];

        setDebugResult('Testing drag and drop...', 'loading');

        chrome.tabs.sendMessage(currentTab.id, { action: 'testDragDrop' }, (response) => {
          if (response && response.success) {
            setDebugResult('Drag and drop test completed successfully', 'success');
          } else {
            const error = response && response.error ? response.error : 'Test failed';
            setDebugResult(`Drag and drop test failed: ${error}`, 'error');
          }
        });
      });
    });

    // Test basic functionality
    const testBasicBtn = document.getElementById('debug-test-basic');
    testBasicBtn.addEventListener('click', () => {
      setDebugResult('Testing basic functionality...', 'loading');

      chrome.runtime.sendMessage({ type: 'testBasicFunctionality' }, (response) => {
        if (response && response.success) {
          setDebugResult('Basic functionality test passed: ' + response.message, 'success');
        } else {
          const error = response && response.error ? response.error : response.message || 'Test failed';
          setDebugResult(`Basic functionality test failed: ${error}`, 'error');
        }
      });
    });

    function setDebugResult(text, type) {
      debugResultContent.textContent = text;
      debugResultContent.className = 'debug-result-content';
      if (type) {
        debugResultContent.classList.add(type);
      }
    }
  }

  // Debug functions that will be executed in the page context
  function debugFindTextField() {
    try {
      let log = "DEBUG: Finding Text Field\n";
      log += "-----------------------\n";

      // Target messenger.com input fields with various selectors
      const selectors = [
        '.x78zum5.x13a6bvl',
        '[contenteditable="true"][role="textbox"]',
        'div[contenteditable="true"]',
        '[aria-label*="message" i]',
        '[placeholder*="message" i]',
        '[data-testid="messenger_composer_text"]',
        '[role="textbox"]'
      ];

      log += `Page URL: ${window.location.href}\n`;
      log += `Document Ready: ${document.readyState}\n\n`;

      let foundAny = false;
      for (const selector of selectors) {
        const elements = document.querySelectorAll(selector);
        log += `Selector: ${selector}\n`;
        log += `Found: ${elements.length} elements\n`;

        if (elements.length > 0) {
          foundAny = true;
          for (let i = 0; i < Math.min(elements.length, 3); i++) {
            const el = elements[i];
            log += `- Element ${i + 1}: ${el.tagName}\n`;
            log += `  Visible: ${el.offsetParent !== null}\n`;
            log += `  ContentEditable: ${el.isContentEditable}\n`;

            // Try to focus
            try {
              el.focus();
              log += `  Focus: Success\n`;
              // Check if active
              log += `  Active: ${document.activeElement === el}\n`;
            } catch (e) {
              log += `  Focus: Failed (${e.message})\n`;
            }
            log += '\n';
          }
        } else {
          log += '\n';
        }
      }

      if (foundAny) {
        log += "Found potential text fields";
      } else {
        log += "No text fields found";
      }

      return log;
    } catch (error) {
      return `Error: ${error.message}`;
    }
  }

  function debugInsertTestText() {
    try {
      let log = "DEBUG: Insert Test Text\n";
      log += "---------------------\n";

      const activeElement = document.activeElement;
      log += `Active Element: ${activeElement ? activeElement.tagName : 'None'}\n`;

      if (!activeElement) {
        log += "No active element found. Finding text field...\n";

        // Try to find and focus the text field
        const selector = '.x78zum5.x13a6bvl, [contenteditable="true"], [role="textbox"]';
        const elements = document.querySelectorAll(selector);

        if (elements.length > 0) {
          for (const el of elements) {
            if (el.offsetParent !== null) {
              el.focus();
              log += `Found and focused: ${el.tagName}\n`;
              break;
            }
          }
        } else {
          log += "No input fields found\n";
          return log + "Failed to insert test text";
        }
      }

      // Now try to insert text into the active element
      const testText = "🧪 Mojify Test Text 🧪";

      if (document.activeElement.isContentEditable) {
        log += "Using contentEditable method\n";

        // Try execCommand
        if (document.queryCommandSupported('insertText')) {
          document.execCommand('insertText', false, testText);
          log += "Used execCommand\n";
        }
        // Fallback to Selection API
        else {
          const selection = window.getSelection();
          if (selection.rangeCount > 0) {
            const range = selection.getRangeAt(0);
            const textNode = document.createTextNode(testText);
            range.insertNode(textNode);
            range.collapse(false);
            log += "Used Selection API\n";
          } else {
            log += "No selection range\n";
          }
        }

        document.activeElement.dispatchEvent(new Event('input', { bubbles: true }));
        return log + "Success: Text inserted into contentEditable element";
      }
      // For input or textarea
      else if (document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'INPUT') {
        log += "Using input/textarea method\n";

        const pos = document.activeElement.selectionStart || 0;
        const value = document.activeElement.value || '';
        document.activeElement.value = value.slice(0, pos) + testText + value.slice(pos);
        document.activeElement.dispatchEvent(new Event('input', { bubbles: true }));

        return log + "Success: Text inserted into input/textarea";
      }
      else {
        return log + "Failed: Element is not editable";
      }
    } catch (error) {
      return `Error: ${error.message}`;
    }
  }

  function debugAnalyzePage() {
    try {
      let log = "DEBUG: Page Analysis\n";
      log += "-------------------\n";

      log += `URL: ${window.location.href}\n`;
      log += `Is Messenger: ${window.location.href.includes('messenger.com')}\n\n`;

      // Check for various Messenger elements
      const containers = [
        { name: "Main content", selector: '[role="main"]' },
        { name: "Complementary section", selector: '[role="complementary"]' },
        { name: "Form", selector: '[role="form"]' },
        { name: "Navigation", selector: '[role="navigation"]' }
      ];

      log += "Page Structure:\n";
      containers.forEach(container => {
        const elements = document.querySelectorAll(container.selector);
        log += `${container.name}: ${elements.length} found\n`;
      });

      // Check for editable elements
      const editables = document.querySelectorAll('[contenteditable="true"]');
      log += `\nEditable elements: ${editables.length}\n`;

      // Check for focus handling
      log += "\nFocus Test:\n";
      const activeBeforeTest = document.activeElement;
      log += `Active element before test: ${activeBeforeTest ? activeBeforeTest.tagName : 'None'}\n`;

      try {
        // Try to create a temporary input
        const tempInput = document.createElement('input');
        tempInput.style.position = 'absolute';
        tempInput.style.opacity = '0';
        document.body.appendChild(tempInput);
        tempInput.focus();
        log += `Focus test result: ${document.activeElement === tempInput ? 'Success' : 'Failed'}\n`;
        document.body.removeChild(tempInput);
      } catch (e) {
        log += `Focus test error: ${e.message}\n`;
      }

      // List potential text entry fields
      log += "\nPotential Message Fields:\n";
      const messageSelectors = [
        '[placeholder*="message" i]',
        '[aria-label*="message" i]',
        '[aria-label*="type" i]',
        '.x78zum5.x13a6bvl'
      ];

      let found = false;
      for (const selector of messageSelectors) {
        const fields = document.querySelectorAll(selector);
        if (fields.length > 0) {
          found = true;
          log += `${selector}: ${fields.length} found\n`;
          // Detail the first found field
          const field = fields[0];
          log += `  Tag: ${field.tagName}\n`;
          log += `  Classes: ${field.className}\n`;
          log += `  Content Editable: ${field.isContentEditable}\n`;
          log += `  Visible: ${field.offsetParent !== null}\n`;
          break;
        }
      }

      if (!found) {
        log += "No message fields found with common selectors\n";
      }

      return log;
    } catch (error) {
      return `Error: ${error.message}`;
    }
  }

  // Storage and channel management functions
  function updateStorageInfo() {
    const localStorageUsed = document.getElementById('local-storage-used');
    const indexedDBStorageUsed = document.getElementById('indexeddb-storage-used');

    chrome.storage.local.get(['emoteMapping', 'channels'], (result) => {
      const emoteCount = channels.reduce((total, channel) => {
        return total + Object.keys(channel?.emotes || {}).length;
      }, 0) || emoteDataMap.size || (result.emoteMapping ? Object.keys(result.emoteMapping).length : 0);
      const channelCount = result.channels ? result.channels.length : 0;

      if (totalEmotesCount) totalEmotesCount.textContent = emoteCount;
      if (channelsCount) channelsCount.textContent = channelCount;

      const storageString = JSON.stringify(result);
      if (localStorageUsed) {
        localStorageUsed.textContent = formatSize(new Blob([storageString]).size);
      }

      const indexedDBSize = Array.from(emoteDataMap.values()).reduce((total, emote) => {
        return total + Number(emote?.size || emote?.blob?.size || 0);
      }, 0);

      if (indexedDBStorageUsed) {
        indexedDBStorageUsed.textContent = formatSize(indexedDBSize);
      }
    });
  }

  // Helper function to format size in B, KB, or MB
  function formatSize(bytes) {
    if (bytes === 0) return '0 B';

    if (bytes < 1024) {
      return `${bytes} B`;
    } else if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    } else {
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function sendBackgroundMessage(message) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }

        resolve(response);
      });
    });
  }

  function renderSetPreviewImages(set) {
    const previews = (set?.previewImages || []).slice(0, 4);
    if (previews.length === 0) {
      return '<span class="set-preview-empty"><i class="fas fa-layer-group"></i></span>';
    }

    return previews
      .map((url) => `<img src="${escapeHtml(url)}" alt="" loading="lazy">`)
      .join('');
  }

  function renderChannelSetRows(panel, channel, sets) {
    const activeSetId = channel.activeSetId || channel.emoteSetId || '';
    const parentChannelKey = normalizeChannelIdentifier(channel.id || channel.platformChannelId);
    const downloadedSetIds = new Set(
      (channels || [])
        .filter((candidate) => {
          const candidateParentKey = normalizeChannelIdentifier(candidate.platformChannelId || candidate.parentChannelId);
          const candidateIdKey = normalizeChannelIdentifier(candidate.id);
          return candidateParentKey === parentChannelKey || candidateIdKey === parentChannelKey;
        })
        .map((candidate) => candidate.emoteSetId)
        .filter(Boolean)
    );

    if (activeSetId) downloadedSetIds.add(activeSetId);

    panel.innerHTML = `
      <div class="channel-set-header">
        <div>
          <span class="channel-set-kicker">7TV Emote Sets</span>
          <strong>${escapeHtml(getChannelDisplayName(channel))}</strong>
        </div>
        <a href="https://7tv.app/users/${escapeHtml(channel.sevenTvUserId || activeSetId)}/emote-sets" target="_blank" rel="noreferrer">Open on 7TV</a>
      </div>
      <div class="channel-set-list">
        ${sets.map((set) => {
          const isActive = set.id === activeSetId || set.isActive;
          const isDownloaded = downloadedSetIds.has(set.id);
          const buttonText = isDownloaded ? 'Refresh' : 'Download';
          return `
            <div class="channel-set-card ${isActive ? 'active-set' : ''}">
              <div class="set-preview">${renderSetPreviewImages(set)}</div>
              <div class="set-meta">
                <div class="set-title-row">
                  <span class="set-name">${escapeHtml(set.name)}</span>
                  ${isActive ? '<span class="set-pill">Active</span>' : ''}
                  ${!isActive && isDownloaded ? '<span class="set-pill downloaded">Saved</span>' : ''}
                </div>
                <div class="set-details">${Number(set.totalCount || 0)} emotes | ${escapeHtml(set.kind || 'NORMAL')} | cap ${Number(set.capacity || 0)}</div>
              </div>
              <button class="download-set-btn" type="button"
                data-set-id="${escapeHtml(set.id)}"
                data-set-name="${escapeHtml(set.name)}">
                <i class="fas fa-cloud-arrow-down"></i>
                <span>${buttonText}</span>
              </button>
            </div>
          `;
        }).join('')}
      </div>
    `;

    panel.querySelectorAll('.download-set-btn').forEach((button) => {
      button.addEventListener('click', async () => {
        await downloadChannelEmoteSet(channel, {
          id: button.dataset.setId,
          name: button.dataset.setName
        }, button);
      });
    });
  }

  async function loadChannelEmoteSets(channel, panel, toggleButton) {
    const lookupKey = getChannelSetsLookupKey(channel);
    if (!lookupKey) {
      panel.innerHTML = '<div class="channel-set-state error">No 7TV user ID saved for this channel yet. Refresh this channel once, then try again.</div>';
      return;
    }

    panel.innerHTML = '<div class="channel-set-state"><i class="fas fa-spinner fa-spin"></i> Loading 7TV emote sets...</div>';
    toggleButton.disabled = true;

    try {
      let response = channelEmoteSetCache.get(lookupKey);
      if (!response) {
        response = await sendBackgroundMessage({
          action: 'get7TVChannelEmoteSets',
          channelId: channel.platformChannelId || channel.id,
          sevenTvUserId: channel.sevenTvUserId || channel.activeSetId || channel.emoteSetId,
          activeSetId: channel.activeSetId || channel.emoteSetId
        });

        if (!response?.success) {
          throw new Error(response?.error || 'Could not load 7TV emote sets');
        }

        channelEmoteSetCache.set(lookupKey, response);
      }

      if (!response.sets || response.sets.length === 0) {
        panel.innerHTML = '<div class="channel-set-state">No extra emote sets found for this channel.</div>';
        return;
      }

      renderChannelSetRows(panel, {
        ...channel,
        username: response.username || channel.username,
        baseUsername: response.username || channel.baseUsername,
        sevenTvUserId: response.sevenTvUserId || channel.sevenTvUserId,
        activeSetId: response.activeSetId || channel.activeSetId
      }, response.sets);
    } catch (error) {
      panel.innerHTML = `<div class="channel-set-state error">${escapeHtml(error.message)}</div>`;
    } finally {
      toggleButton.disabled = false;
    }
  }

  async function downloadChannelEmoteSet(channel, set, button) {
    if (!set?.id) return;

    const originalHtml = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Starting</span>';

    try {
      setDownloadUiActive(`Downloading ${set.name || '7TV emote set'}...`);
      const response = await sendBackgroundMessage({
        action: 'download7TVEmoteSet',
        channelId: channel.platformChannelId || channel.id,
        setId: set.id,
        setName: set.name,
        username: channel.baseUsername || channel.username,
        sevenTvUserId: channel.sevenTvUserId || channel.activeSetId || channel.emoteSetId,
        activeSetId: channel.activeSetId || channel.emoteSetId
      });

      if (!response?.success) {
        throw new Error(response?.error || 'Download failed');
      }

      showToast(`Downloaded ${set.name || 'emote set'}`, 'success');
      channelEmoteSetCache.clear();
      await loadEmotes({ renderGrid: false, refreshPanels: true });
    } catch (error) {
      finishDownloadFlow({ error: error.message });
    } finally {
      button.disabled = false;
      button.innerHTML = originalHtml;
    }
  }

  async function refreshSources({ includeTwitch = false, includeTelegram = false, includeDiscord = false } = {}) {
    const result = await new Promise((resolve) => chrome.storage.local.get(['channels', 'channelIds'], resolve));
    const channels = result.channels || [];
    const channelIds = result.channelIds || [];

    const allTwitchChannels = [];
    const allSevenTvSets = [];
    const allTelegramSets = [];
    const allDiscordServers = [];

    const channelListing = Array.isArray(channels) ? channels : Object.values(channels || {});
    for (const channel of channelListing) {
      const source = getRefreshSourceForChannel(channel, channelListing);
      if (!source) continue;
      if (source.site === 'twitch' && source.type === 'channel') {
        allTwitchChannels.push(source);
      } else if (source.site === '7tv' && source.type === 'emote-set') {
        allSevenTvSets.push(source);
      } else if (source.site === 'telegram' && source.type === 'sticker-set') {
        allTelegramSets.push(source);
      } else if (source.site === 'discord' && source.type === 'server') {
        allDiscordServers.push(source);
      }
    }

    if (includeTwitch && allTwitchChannels.length === 0 && allSevenTvSets.length === 0 && channelIds.length > 0) {
      // Guild snowflakes leaked into channelIds alongside the real Twitch ids —
      // they belong to Discord/Telegram records and 404 on the 7TV API.
      const nonTwitchOwnedIds = new Set();
      channelListing.forEach((channel) => {
        if (resolveChannelSourceType(channel, channelListing) === 'twitch') return;
        [channel.id, channel.platformChannelId].forEach((value) => {
          const id = cleanString(value);
          if (id) nonTwitchOwnedIds.add(id);
        });
      });

      channelIds.filter(Boolean)
        .filter((id) => !nonTwitchOwnedIds.has(cleanString(id)))
        .forEach((id) => {
          allTwitchChannels.push({ type: 'twitch-channel', channelId: String(id).trim() });
        });
    }

    const twitchChannels = includeTwitch ? allTwitchChannels : [];
    const sevenTvSets = includeTwitch ? allSevenTvSets : [];
    const telegramSets = includeTelegram
      ? Array.from(new Map(allTelegramSets.filter((s) => s.setName).map((s) => [s.setName, s])).values())
      : [];
    // Every record of a Discord server (parent + Emojis set + Stickers set)
    // resolves to the same server id, so refresh would import it three times.
    const discordServers = includeDiscord
      ? Array.from(
          new Map(allDiscordServers.filter((s) => s.serverId).map((s) => [s.serverId, s])).values()
        )
      : [];

    const autoRefreshCount = twitchChannels.length + sevenTvSets.length + telegramSets.length;

    let refreshResult = { twitchChannels: 0, sevenTvSets: 0, telegramSets: 0, errors: [] };

    if (autoRefreshCount > 0) {
      refreshResult = await applySourceBackupSources({ twitchChannels, sevenTvSets, telegramSets, discordServers: [] }, { verb: 'Refreshing' });
    }

    let discordResult = { refreshed: 0, skipped: 0, errors: [] };

    if (discordServers.length > 0) {
      const serverIds = discordServers.map((s) => s.serverId).filter(Boolean);
      if (serverIds.length > 0) {
        try {
          const response = await sendBackgroundMessage({
            action: 'batchRefreshDiscordServers',
            serverIds
          });
          if (response?.success) {
            discordResult = { refreshed: response.refreshed || 0, skipped: response.skipped || 0, errors: response.errors || [] };
          } else {
            discordResult = { refreshed: 0, skipped: serverIds.length, errors: [response?.error || 'Batch Discord refresh failed'] };
          }
        } catch {
          discordResult = { refreshed: 0, skipped: serverIds.length, errors: ['Could not reach background script'] };
        }
      }
    }

    await refreshLocalLibraryAfterSourceUpdate();

    return { refreshResult, discordResult };
  }

  function showRefreshToast(refreshResult, discordResult) {
    const parts = [];
    if (refreshResult.twitchChannels > 0) {
      parts.push(`${refreshResult.twitchChannels} Twitch channel${refreshResult.twitchChannels === 1 ? '' : 's'}`);
    }
    if (refreshResult.sevenTvSets > 0) {
      parts.push(`${refreshResult.sevenTvSets} 7TV set${refreshResult.sevenTvSets === 1 ? '' : 's'}`);
    }
    if (refreshResult.telegramSets > 0) {
      parts.push(`${refreshResult.telegramSets} Telegram pack${refreshResult.telegramSets === 1 ? '' : 's'}`);
    }
    if (discordResult.refreshed > 0) {
      parts.push(`${discordResult.refreshed} Discord server${discordResult.refreshed === 1 ? '' : 's'}`);
    }

    const discordNote = discordResult.skipped > 0
      ? `; ${discordResult.skipped} Discord server${discordResult.skipped === 1 ? '' : 's'} skipped`
      : '';

    const message = `Refreshed ${parts.join(', ') || 'sources'}${discordNote}`;

    if (parts.length === 0 && discordResult.skipped === 0) {
      showToast('No sources to refresh. Add channel IDs in Settings first.', 'info');
    } else if (parts.length === 0 && discordResult.skipped > 0) {
      showToast(`Discord refresh skipped — are you logged into Discord in this browser?`, 'info');
    } else if (refreshResult.errors.length > 0) {
      showToast(`${message}; ${refreshResult.errors.length} failed`, 'error');
    } else {
      showToast(message, discordNote ? 'info' : 'success');
    }
  }

  async function refreshAllSavedSources() {
    const { refreshResult, discordResult } = await refreshSources({
      includeTwitch: true,
      includeTelegram: true,
      includeDiscord: true
    });
    showRefreshToast(refreshResult, discordResult);
  }

  async function refreshSourceByType(sourceType) {
    const flags = {
      twitch: { includeTwitch: true },
      discord: { includeDiscord: true },
      telegram: { includeTelegram: true }
    };
    const { refreshResult, discordResult } = await refreshSources(flags[sourceType] || {});
    showRefreshToast(refreshResult, discordResult);
  }

  async function refreshChannelSource(channel, button) {
    if (!channel) return;

    const originalHtml = button?.innerHTML || '';
    const source = getRefreshSourceForChannel(channel);
    const label = getChannelDisplayName(channel);

    try {
      if (!source) {
        throw new Error('This source cannot be refreshed automatically');
      }

      if (button) {
        button.disabled = true;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Refreshing</span>';
      }

      if (source.site === 'discord') {
        await refreshDiscordChannelSource(channel);
      } else {        const restoreSources = {
          twitchChannels: source.site === 'twitch' && source.type === 'channel' ? [source] : [],
          sevenTvSets: source.site === '7tv' && source.type === 'emote-set' ? [source] : [],
          telegramSets: source.site === 'telegram' && source.type === 'sticker-set' ? [source] : [],
          discordServers: []
        };
        const result = await applySourceBackupSources(restoreSources, { verb: 'Refreshing' });
        if (result.errors.length > 0) {
          throw new Error(result.errors[0]);
        }
      }

      await refreshLocalLibraryAfterSourceUpdate();
      showToast(`Refreshed ${label}`, 'success');
    } catch (error) {
      console.error('[Mojify] Source refresh failed:', error);
      showToast(error.message || `Could not refresh ${label}`, 'error');
    } finally {
      if (button) {
        button.disabled = false;
        button.innerHTML = originalHtml;
      }
    }
  }

  async function refreshDiscordChannelSource(channel) {
    const serverId = cleanString(channel.discordGuildId || channel.guildId || channel.id);
    const serverName = channel.discordGuildName || channel.guildName || channel.username || serverId || 'Discord server';

    if (!serverId) {
      throw new Error('This Discord record has no server id saved — delete and re-import the server');
    }

    discordImportCompletionHandled = false;
    setDiscordImportUiActive(`Refreshing Discord media from ${serverName}...`);
    startDiscordImportPolling();

    // The background finds ANY open tab with this server (active or not) and
    // opens one in the background if none exists — no manual "open it first".
    const response = await sendBackgroundMessage({
      action: 'refreshDiscordServer',
      serverId,
      serverName
    });

    if (!response?.success) {
      // Claim the completion slot before throwing: the polling loop would
      // otherwise keep running and could surface a stale success toast.
      stopDiscordImportPolling();
      resetDiscordImportUi();
      discordImportCompletionHandled = true;
      throw new Error(response?.error || `Discord refresh failed for ${serverName}`);
    }
  }

  async function refreshLocalLibraryAfterSourceUpdate() {
    channelEmoteSetCache.clear();
    await ensureEmoteLibraryLoaded({ renderGrid: false, refreshPanels: true });
    await loadEmotes({ renderGrid: isLocalLibraryTab(activeMediaTab), refreshPanels: true });
    updateChannelManagement();
    updateStorageInfo();
  }

  function getRefreshSourceForChannel(channel, channelList = channels) {
    const sourceType = resolveChannelSourceType(channel, channelList);

    if (sourceType === 'telegram') {
      const setName = cleanTelegramSetName(
        channel.telegramStickerSetName ||
        String(channel.id || '').replace(/^telegram:/i, '')
      );
      return {
        site: 'telegram',
        type: 'sticker-set',
        setName,
        title: channel.telegramStickerSetTitle || channel.username || setName,
        link: channel.telegramStickerSetLink || (setName ? `https://t.me/addstickers/${setName}` : '')
      };
    }

    if (sourceType === 'discord') {
      const serverId = cleanString(channel.discordGuildId || channel.guildId || channel.id);
      return {
        site: 'discord',
        type: 'server',
        serverId,
        serverName: channel.discordGuildName || channel.guildName || channel.username || serverId,
        link: channel.discordGuildLink || (serverId ? `https://discord.com/channels/${serverId}` : '')
      };
    }

    if (sourceType === 'twitch' && is7TVSetChannel(channel)) {
      const setId = cleanString(channel.emoteSetId || String(channel.id || '').replace(/^7tv-set:/i, ''));
      return {
        site: '7tv',
        type: 'emote-set',
        setId,
        setName: channel.emoteSetName || channel.username || setId,
        channelId: channel.parentChannelId || channel.platformChannelId || '',
        username: channel.baseUsername || channel.username || '',
        sevenTvUserId: channel.sevenTvUserId || '',
        activeSetId: channel.activeSetId || '',
        link: setId ? `https://7tv.app/emote-sets/${setId}` : ''
      };
    }

    if (sourceType === 'twitch') {
      return {
        site: 'twitch',
        type: 'channel',
        id: channel.platformChannelId || channel.id,
        username: channel.baseUsername || channel.username || '',
        link: channel.baseUsername || channel.username
          ? `https://www.twitch.tv/${channel.baseUsername || channel.username}`
          : ''
      };
    }

    return null;
  }

  function updateChannelManagement() {
    const renderToken = ++channelManagementRenderToken;
    const managedChannels = dedupeChannelsById(channels || []);
    if (renderToken !== channelManagementRenderToken) return;

    if (managedChannels.length > 0) {
      channelManagement.style.display = 'block';
      channelList.innerHTML = '';

      // ── Tree: source > channel/server > emote set ──
      // Set-like records (7tv-set:*, discord:*:emojis, …) attach under their
      // parent channel; plain records are the parent nodes themselves.
      const parentRecords = new Map();
      const childrenByKey = new Map();
      managedChannels.forEach((channel) => {
        const ownKey = normalizeChannelIdentifier(channel.id);
        const parentKey = normalizeChannelIdentifier(channel.parentChannelId || channel.platformChannelId);
        const isChildNode = is7TVSetChannel(channel) || (Boolean(parentKey) && parentKey !== ownKey);
        if (isChildNode && parentKey) {
          if (!childrenByKey.has(parentKey)) childrenByKey.set(parentKey, []);
          childrenByKey.get(parentKey).push(channel);
        } else {
          parentRecords.set(normalizeChannelIdentifier(channel.platformChannelId || channel.id), channel);
        }
      });

      const treeNodes = [];
      const claimedKeys = new Set();
      childrenByKey.forEach((children, key) => {
        claimedKeys.add(key);
        treeNodes.push({ key, record: parentRecords.get(key) || null, children });
      });
      parentRecords.forEach((record, key) => {
        if (!claimedKeys.has(key)) treeNodes.push({ key, record, children: [] });
      });

      const countEmotes = (channel) => Object.keys(channel?.emotes || {}).length;
      // Childless parents used to display their mediaCounts aggregate (old flat
      // list) — keep that; parents WITH children count only their own records
      // so the aggregate can't double up with the rows below it.
      const nodeOwnCount = (node) => {
        const record = node.record;
        if (!record) return 0;
        const raw = countEmotes(record);
        if (raw > 0 || node.children.length > 0 || !record.mediaCounts) return raw;
        return Object.values(record.mediaCounts).reduce((sum, n) => sum + (Number(n) || 0), 0);
      };
      const nodeTotal = (node) => node.children.reduce(
        (sum, child) => sum + countEmotes(child),
        nodeOwnCount(node)
      );
      // Discord server parents carry sourceType 'twitch' in storage, so the
      // children decide which source group a branch lives in.
      const nodeSource = (node) => resolveChannelSourceType(node.children[0] || node.record, [
        ...node.children,
        ...(node.record ? [node.record] : [])
      ]);

      const sourceGroups = new Map();
      treeNodes.forEach((node) => {
        const sourceType = nodeSource(node);
        if (!sourceGroups.has(sourceType)) sourceGroups.set(sourceType, []);
        sourceGroups.get(sourceType).push(node);
      });

      const escapeRegExpLiteral = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // Parent name = the part its children share ("xQc - Halloween…" → "xQc").
      const deriveBranchName = (node) => {
        const names = node.children.map((child) => String(child.username || '').trim()).filter(Boolean);
        if (names.length === 0) return '';
        if (names.length === 1) {
          const dashIndex = names[0].indexOf(' - ');
          return (dashIndex > 0 ? names[0].slice(0, dashIndex) : names[0]).trim();
        }
        let prefix = names[0];
        names.slice(1).forEach((name) => {
          let i = 0;
          while (i < prefix.length && i < name.length &&
            prefix[i].toLowerCase() === name[i].toLowerCase()) i += 1;
          prefix = prefix.slice(0, i);
        });
        return prefix.replace(/[\s-]+$/, '').trim();
      };
      const getBranchName = (node) => {
        const stored = node.record ? getChannelDisplayName(node.record) : '';
        const storedIsId = !stored || /^\d{6,}$/.test(stored) ||
          normalizeChannelIdentifier(stored) === normalizeChannelIdentifier(node.record?.id);
        const derived = deriveBranchName(node);
        if (derived && (!node.record || storedIsId)) return derived;
        return stored || derived || 'Unknown channel';
      };
      const getChildLabel = (node, child, branchName) => {
        if (child.emoteSetName) return String(child.emoteSetName);
        const username = String(child.username || getChannelDisplayName(child));
        if (branchName) {
          const stripped = username.replace(new RegExp(`^${escapeRegExpLiteral(branchName)}\\s*-\\s*`, 'i'), '');
          if (stripped && stripped !== username) return stripped;
        }
        return username;
      };

      const branchAnimKey = pendingBranchAnimKey;
      pendingBranchAnimKey = '';

      const sourceOrder = ['twitch', 'discord', 'telegram'];
      const sourceLabels = { twitch: 'Twitch', discord: 'Discord', telegram: 'Telegram' };
      const sourceIcons = { twitch: 'fa-twitch', discord: 'fa-discord', telegram: 'fa-telegram' };

      for (const sourceType of sourceOrder) {
        const groupNodes = sourceGroups.get(sourceType);
        if (!groupNodes || groupNodes.length === 0) continue;

        const groupTotal = groupNodes.reduce((sum, node) => sum + nodeTotal(node), 0);
        const groupSets = groupNodes.reduce((sum, node) => sum + node.children.length, 0);
        const unit = sourceType === 'twitch' ? 'emotes' : 'items';
        const noun = sourceType === 'discord' ? 'server' : 'channel';
        const metaParts = [`${groupNodes.length} ${noun}${groupNodes.length === 1 ? '' : 's'}`];
        if (groupSets > 0) metaParts.push(`${groupSets} set${groupSets === 1 ? '' : 's'}`);
        metaParts.push(`${groupTotal} ${unit}`);

        const group = document.createElement('div');
        group.className = 'channel-tree-group';

        group.innerHTML = `
          <div class="channel-tree-source" data-source="${escapeHtml(sourceType)}">
            <i class="fas fa-chevron-down channel-tree-toggle-icon"></i>
            <i class="fas ${sourceIcons[sourceType] || 'fa-folder'} channel-tree-source-icon"></i>
            <span class="channel-tree-source-name">${escapeHtml(sourceLabels[sourceType] || sourceType)}</span>
            <span class="channel-tree-source-meta">${metaParts.join(' &middot; ')}</span>
            <button class="delete-source-btn" type="button" data-source="${escapeHtml(sourceType)}" title="Delete all ${escapeHtml(sourceLabels[sourceType] || sourceType)} emotes">
              <i class="fas fa-trash"></i>
            </button>
          </div>
          <div class="channel-tree-source-children"></div>
        `;

        const sourceRow = group.querySelector('.channel-tree-source');
        const childrenContainer = group.querySelector('.channel-tree-source-children');

        sourceRow.addEventListener('click', () => {
          const isOpen = group.classList.toggle('open');
          sourceRow.querySelector('.channel-tree-toggle-icon').className = `fas fa-chevron-${isOpen ? 'down' : 'right'} channel-tree-toggle-icon`;
        });

        groupNodes.forEach((node) => {
          const record = node.record;
          const hasChildren = node.children.length > 0;
          const branchOpen = hasChildren && !collapsedChannelTreeNodes.has(node.key);
          const branchName = hasChildren ? getBranchName(node) : '';
          const emoteCount = nodeTotal(node);
          const isChildRecord = Boolean(record) && is7TVSetChannel(record);
          const canBrowseSets = Boolean(record) && sourceType === 'twitch' && !isChildRecord;
          const setsKey = record ? getChannelSetsLookupKey(record) : '';
          const isExpanded = Boolean(setsKey && expandedChannelSetsKey === setsKey);
          const showBadge = Boolean(record) && !hasChildren && !isChildRecord && record.emoteSetName;
          const iconName = hasChildren || !isChildRecord
            ? (sourceType === 'discord' ? 'fa-server' : 'fa-user')
            : 'fa-cube';
          const displayName = hasChildren
            ? branchName
            : (isChildRecord
              ? getChildLabel(node, record, getBranchName(node))
              : getChannelDisplayName(record));
          const animateIn = hasChildren && branchOpen && branchAnimKey === node.key;

          const channelNode = document.createElement('div');
          channelNode.className = `channel-tree-node${hasChildren ? ' has-children' : ''}${branchOpen ? ' open' : ''}`;
          channelNode.innerHTML = `
            <div class="channel-tree-channel channel-tree-row">
              <div class="channel-tree-channel-main">
                ${hasChildren ? `<i class="fas fa-chevron-${branchOpen ? 'down' : 'right'} channel-tree-channel-toggle"></i>` : ''}
                <i class="fas ${iconName} channel-tree-node-icon"></i>
                <span class="channel-tree-channel-name">${escapeHtml(displayName)}</span>
                <span class="channel-tree-channel-count">${emoteCount} ${unit}</span>
              </div>
              ${record ? `
              <div class="channel-tree-channel-actions">
                <button class="refresh-channel-btn" type="button" data-channel-id="${escapeHtml(record.id)}" title="Refresh">
                  <i class="fas fa-sync-alt"></i>
                </button>
                ${canBrowseSets ? `
                <button class="view-channel-sets-btn" type="button" data-channel-id="${escapeHtml(record.id)}" title="Browse Sets">
                  <i class="fas fa-layer-group"></i>
                </button>` : ''}
                <button class="delete-channel-btn" type="button" data-channel-id="${escapeHtml(record.id)}" title="Remove">
                  <i class="fas fa-trash"></i>
                </button>
              </div>` : ''}
            </div>
            ${showBadge ? `
            <div class="channel-tree-set">
              <i class="fas fa-cube channel-tree-set-icon"></i>
              <span class="channel-tree-set-name">${escapeHtml(record.emoteSetName)}</span>
              <span class="channel-tree-set-count">${emoteCount} ${unit}</span>
              <span class="channel-tree-set-badge">Active</span>
            </div>` : ''}
            ${hasChildren ? `
            <div class="channel-tree-children${animateIn ? ' animate-in' : ''}">
              ${node.children.map((child) => `
              <div class="channel-tree-node channel-tree-leaf">
                <div class="channel-tree-channel channel-tree-row">
                  <div class="channel-tree-channel-main">
                    <i class="fas fa-cube channel-tree-node-icon"></i>
                    <span class="channel-tree-channel-name">${escapeHtml(getChildLabel(node, child, branchName))}</span>
                    <span class="channel-tree-channel-count">${countEmotes(child)} ${unit}</span>
                  </div>
                  <div class="channel-tree-channel-actions">
                    <button class="refresh-channel-btn" type="button" data-channel-id="${escapeHtml(child.id)}" title="Refresh">
                      <i class="fas fa-sync-alt"></i>
                    </button>
                    <button class="delete-channel-btn" type="button" data-channel-id="${escapeHtml(child.id)}" title="Remove">
                      <i class="fas fa-trash"></i>
                    </button>
                  </div>
                </div>
              </div>`).join('')}
            </div>` : ''}
            <div class="channel-set-panel ${isExpanded ? '' : 'hidden'}"></div>
          `;

          const channelMain = channelNode.querySelector('.channel-tree-channel-main');
          channelMain.addEventListener('click', () => {
            if (hasChildren) {
              if (collapsedChannelTreeNodes.has(node.key)) collapsedChannelTreeNodes.delete(node.key);
              else collapsedChannelTreeNodes.add(node.key);
              pendingBranchAnimKey = collapsedChannelTreeNodes.has(node.key) ? '' : node.key;
              updateChannelManagement();
              return;
            }
            if (!canBrowseSets) return;
            const lookupKey2 = getChannelSetsLookupKey(record);
            expandedChannelSetsKey = expandedChannelSetsKey === lookupKey2 ? '' : lookupKey2;
            updateChannelManagement();
          });

          if (isExpanded && canBrowseSets) {
            const panel = channelNode.querySelector('.channel-set-panel');
            const toggleButton = channelNode.querySelector('.view-channel-sets-btn');
            loadChannelEmoteSets(record, panel, toggleButton);
          }

          childrenContainer.appendChild(channelNode);
        });

        channelList.appendChild(group);

        group.classList.add('open');
      }

      channelList.querySelectorAll('.delete-channel-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const channelId = e.target.closest('.delete-channel-btn').dataset.channelId;
          deleteChannel(channelId);
        });
      });

      channelList.querySelectorAll('.delete-source-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const sourceType = e.target.closest('.delete-source-btn').dataset.source;
          deleteSourceGroup(sourceType);
        });
      });

      channelList.querySelectorAll('.refresh-channel-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const channelId = e.target.closest('.refresh-channel-btn').dataset.channelId;
          const channel = managedChannels.find((candidate) => normalizeChannelIdentifier(candidate.id) === normalizeChannelIdentifier(channelId));
          refreshChannelSource(channel, e.target.closest('.refresh-channel-btn'));
        });
      });

      channelList.querySelectorAll('.view-channel-sets-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const channelId = e.target.closest('.view-channel-sets-btn').dataset.channelId;
          const channel = managedChannels.find((candidate) => normalizeChannelIdentifier(candidate.id) === normalizeChannelIdentifier(channelId));
          if (!channel) return;

          const lookupKey = getChannelSetsLookupKey(channel);
          expandedChannelSetsKey = expandedChannelSetsKey === lookupKey ? '' : lookupKey;
          updateChannelManagement();
        });
      });
    } else {
      channelManagement.style.display = 'none';
    }
  }

  async function deleteChannel(channelId) {
    const confirmed = await showConfirmDialog(
      'Delete Channel',
      'Are you sure you want to delete this channel and all its emotes? This action cannot be undone.',
      'Delete',
      'Cancel',
      true
    );

    if (!confirmed) {
      return;
    }

    chrome.storage.local.get(['channels', 'emoteMapping', 'emoteImageData', 'channelIds'], (result) => {
      const channels = dedupeChannelsById(result.channels || []);
      const emoteMapping = result.emoteMapping || {};
      const emoteImageData = result.emoteImageData || {};
      const channelIds = dedupeChannelIds(result.channelIds || []);

      const targetId = normalizeChannelIdentifier(channelId);
      const targetChannel = channels.find(c => normalizeChannelIdentifier(c.id) === targetId);
      if (!targetChannel) return;
      const targetChannels = channels.filter((channel) => {
        const id = normalizeChannelIdentifier(channel.id);
        const parentId = normalizeChannelIdentifier(channel.parentChannelId || channel.platformChannelId);
        return id === targetId || (!is7TVSetChannel(targetChannel) && parentId === targetId);
      });
      const removedEmoteKeys = Array.from(new Set(
        targetChannels.flatMap((channel) => Object.keys(channel.emotes || {}))
      ));

      // Remove all matching channel entries (in case of previous duplicates)
      const targetChannelIds = new Set(targetChannels.map((channel) => normalizeChannelIdentifier(channel.id)));
      const cleanedChannels = channels.filter(c => !targetChannelIds.has(normalizeChannelIdentifier(c.id)));
      const stillReferencedKeys = new Set();
      cleanedChannels.forEach((channel) => {
        Object.keys(channel.emotes || {}).forEach((key) => stillReferencedKeys.add(key));
      });
      const emoteKeysSafeToDelete = removedEmoteKeys.filter((key) => !stillReferencedKeys.has(key));

      // Remove emotes from global mappings only if no remaining channel/set uses them.
      emoteKeysSafeToDelete.forEach(emoteKey => {
        delete emoteMapping[emoteKey];
        delete emoteImageData[emoteKey];
      });

      const targetUsername = normalizeChannelIdentifier(targetChannel.username);
      const cleanedChannelIds = channelIds.filter((id) => {
        const normalized = normalizeChannelIdentifier(id);
        return normalized !== targetId && normalized !== targetUsername;
      });

      // Save updated data
      chrome.storage.local.set({
        channels: cleanedChannels,
        channelIds: cleanedChannelIds,
        emoteMapping,
        emoteImageData
      }, async () => {
        try {
          if (emoteKeysSafeToDelete.length > 0) {
            await chrome.runtime.sendMessage({ action: 'deleteStoredEmotes', keys: emoteKeysSafeToDelete });
          }
        } catch (error) {
          console.warn('[Mojify] Failed to delete stored emote blobs:', error);
        }
        showToast(`Channel "${targetChannel.username}" deleted successfully`);
        channelIdsInput.value = cleanedChannelIds.join('\n');
        updateChannelManagement();
        loadEmotes();
      });
    });
  }

  async function deleteSourceGroup(sourceType) {
    const sourceLabels = { twitch: 'Twitch', discord: 'Discord', telegram: 'Telegram' };
    const label = sourceLabels[sourceType] || sourceType;

    const confirmed = await showConfirmDialog(
      `Delete all ${label} emotes`,
      `This will delete ALL ${label} channels and their emotes. This action cannot be undone.`,
      'Delete all',
      'Cancel',
      true
    );

    if (!confirmed) return;

    chrome.storage.local.get(['channels', 'emoteMapping', 'emoteImageData', 'channelIds', 'triggerToStorageKey'], (result) => {
      const channels = dedupeChannelsById(result.channels || []);
      const emoteMapping = result.emoteMapping || {};
      const emoteImageData = result.emoteImageData || {};
      const channelIds = dedupeChannelIds(result.channelIds || []);
      const triggerToStorageKey = result.triggerToStorageKey || {};

      const targetChannels = channels.filter((c) => resolveChannelSourceType(c, channels) === sourceType);
      const targetChannelIds = new Set(targetChannels.map((c) => normalizeChannelIdentifier(c.id)));
      const targetRawIds = targetChannels.map(c => c.id).filter(Boolean);

      // Collect all trigger keys from target channels' emotes
      const removedEmoteKeys = Array.from(new Set(
        targetChannels.flatMap((channel) => Object.keys(channel.emotes || {}))
      ));

      // Also collect trigger keys whose storage key contains a target channel ID
      const allTriggerKeys = Object.keys(triggerToStorageKey);
      for (const triggerKey of allTriggerKeys) {
        const storageKey = triggerToStorageKey[triggerKey] || '';
        for (const cid of targetRawIds) {
          if (storageKey.includes(cid)) {
            removedEmoteKeys.push(triggerKey);
            break;
          }
        }
      }

      // Also include emoteMapping keys that don't have a storage mapping (old format)
      // Only if there are target channels being deleted
      if (targetChannels.length > 0 && sourceType === 'twitch') {
        const mappingKeys = Object.keys(emoteMapping);
        for (const key of mappingKeys) {
          if (!removedEmoteKeys.includes(key)) {
            // Check if this mapping entry's URL belongs to a deleted channel
            // Old-format keys are :name: — include them for twitch deletion
            if (key.startsWith(':') && !key.includes('discord') && !key.includes('telegram')) {
              removedEmoteKeys.push(key);
            }
          }
        }
      }

      const cleanedChannels = channels.filter((c) => !targetChannelIds.has(normalizeChannelIdentifier(c.id)));
      const stillReferencedKeys = new Set();
      cleanedChannels.forEach((channel) => {
        Object.keys(channel.emotes || {}).forEach((key) => stillReferencedKeys.add(key));
      });
      const emoteKeysSafeToDelete = removedEmoteKeys.filter((key) => !stillReferencedKeys.has(key));

      emoteKeysSafeToDelete.forEach((emoteKey) => {
        delete emoteMapping[emoteKey];
        delete emoteImageData[emoteKey];
        delete triggerToStorageKey[emoteKey];
      });

      // Deleting Discord/Telegram must also drop their ids from channelIds —
      // a leftover guild snowflake gets fed to the 7TV API on the next refresh.
      const cleanedChannelIds = channelIds.filter((id) => !targetRawIds.some(
        (rawId) => normalizeChannelIdentifier(rawId) === normalizeChannelIdentifier(id)
      ));

      chrome.storage.local.set({
        channels: cleanedChannels,
        channelIds: cleanedChannelIds,
        emoteMapping,
        emoteImageData,
        triggerToStorageKey
      }, async () => {
        channelIdsInput.value = cleanedChannelIds.join('\n');
        try {
          // Delete blobs by channel IDs (reliable) + trigger keys (fallback)
          const targetChannelIdValues = targetChannels.map(c => c.id).filter(Boolean);
          if (emoteKeysSafeToDelete.length > 0 || targetChannelIdValues.length > 0) {
            await chrome.runtime.sendMessage({
              action: 'deleteStoredEmotes',
              keys: emoteKeysSafeToDelete,
              channelIds: targetChannelIdValues
            });
          }
        } catch (error) {
          console.warn('[Mojify] Failed to delete stored emote blobs:', error);
        }
        showToast(`All ${label} emotes deleted`);
        updateChannelManagement();
        loadEmotes();
      });
    });
  }
  clearAllStorageBtn.addEventListener('click', async () => {
    const confirmed = await showConfirmDialog(
      'Delete All Emote Data',
      'This will permanently delete all emote data.',
      'Delete All',
      'Cancel',
      true
    );

    if (!confirmed) {
      return;
    }

    chrome.storage.local.clear(() => {
      showToast('All emote data cleared');
      loadEmotes();
    });
  });

  cleanOrphansBtn?.addEventListener('click', async () => {
    try {
      cleanOrphansBtn.disabled = true;
      cleanOrphansBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> <span>Scanning...</span>';

      const response = await chrome.runtime.sendMessage({ action: 'cleanOrphanedEmotes' });
      const deleted = response?.deleted || 0;

      if (deleted > 0) {
        showToast(`Deleted ${deleted} orphaned emote${deleted === 1 ? '' : 's'}`, 'success');
      } else {
        showToast('No orphaned emotes found', 'info');
      }
      loadEmotes();
    } catch (e) {
      showToast('Failed to clean orphans: ' + (e.message || e), 'error');
    } finally {
      cleanOrphansBtn.disabled = false;
      cleanOrphansBtn.innerHTML = '<i class="fas fa-broom"></i> <span>Clean Orphaned Emotes</span>';
    }
  });

  function setDownloadUiActive(statusText = 'Downloading emotes...') {
    downloadCompletionHandled = false;
    downloadButton.disabled = true;
    downloadButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> <span>Downloading...</span>';
    downloadProgress.classList.remove('hidden');
    refreshSourceButton?.classList.add('hidden');
    stopDownloadButton?.classList.remove('hidden');

    if (!progressText.textContent || progressText.textContent === 'Starting download...') {
      progressText.textContent = statusText;
    }
  }

  function resetDownloadUi() {
    downloadButton.disabled = false;
    downloadButton.innerHTML = '<i class="fas fa-sync-alt"></i> <span>Refresh All</span>';
    downloadProgress.classList.add('hidden');
    stopDownloadButton?.classList.add('hidden');
    updateRefreshSourceButton();
    progressFill.style.width = '0%';
    progressText.textContent = '';
    progressCount.textContent = '0/0';
  }

  function maybeRefreshChannelManagement(force = false) {
    const settingsTab = document.getElementById('settings-tab');
    if (!settingsTab?.classList.contains('active')) {
      return;
    }

    const now = Date.now();
    if (!force && now - lastChannelManagementRefreshAt < 2500) {
      return;
    }

    lastChannelManagementRefreshAt = now;
    updateChannelManagement();
  }

  function applyDownloadProgressState(progressData = {}) {
    const current = Number(progressData.current || 0);
    const total = Number(progressData.total || 0);
    const percentage = total > 0 ? (current / total) * 100 : 0;

    setDownloadUiActive(progressData.currentEmote || 'Downloading emotes...');
    progressFill.style.width = `${percentage}%`;
    progressCount.textContent = `${current}/${total}`;
    progressText.textContent = progressData.currentEmote
      ? `Downloading: ${progressData.currentEmote}`
      : 'Downloading emotes...';
  }

  function stopProgressPolling() {
    if (progressPollInterval) {
      clearInterval(progressPollInterval);
      progressPollInterval = null;
    }
  }

  function finishDownloadFlow({ completed = false, error = '', toastMessage = '' } = {}) {
    if (downloadCompletionHandled) {
      return;
    }

    downloadCompletionHandled = true;
    stopProgressPolling();
    resetDownloadUi();

    if (completed) {
      loadEmotes();
      if (toastMessage) {
        showToast(toastMessage, 'success');
      }
    } else if (error) {
      showToast(`Download failed: ${error}`, 'error');
    }

    chrome.storage.local.remove(['downloadProgress']);
  }

  function checkDownloadStatus() {
    chrome.storage.local.get(['downloadInProgress', 'downloadProgress'], (result) => {
      const downloadInProgress = result.downloadInProgress;
      const downloadProgressData = result.downloadProgress;

      if (downloadInProgress && downloadProgressData) {
        applyDownloadProgressState(downloadProgressData);
        startProgressPolling();
        return;
      }

      if (downloadProgressData?.reset) {
        stopProgressPolling();
        resetDownloadUi();
        chrome.storage.local.set({
          downloadProgress: {
            current: 0,
            total: 0,
            completed: false,
            reset: false
          }
        });
        return;
      }

      if (downloadProgressData?.completed) {
        finishDownloadFlow({
          completed: true,
          toastMessage: 'Download completed successfully'
        });
        return;
      }

      if (downloadProgressData?.error) {
        finishDownloadFlow({ error: downloadProgressData.error });
        return;
      }

      stopProgressPolling();
      resetDownloadUi();
    });
  }

  function startProgressPolling() {
    if (progressPollInterval) {
      return;
    }

    progressPollInterval = setInterval(() => {
      chrome.storage.local.get(['downloadInProgress', 'downloadProgress'], (result) => {
        if (result.downloadInProgress && result.downloadProgress) {
          applyDownloadProgressState(result.downloadProgress);
          maybeRefreshChannelManagement();
          return;
        }

        if (result.downloadProgress?.completed) {
          finishDownloadFlow({
            completed: true,
            toastMessage: 'Download completed successfully'
          });
          return;
        }

        if (result.downloadProgress?.error) {
          finishDownloadFlow({ error: result.downloadProgress.error });
          return;
        }

        stopProgressPolling();
      });
    }, 1200);
  }

  function setDiscordImportUiActive(statusText = 'Importing Discord media...') {
    discordImportCompletionHandled = false;
    if (discordImportButton) {
      discordImportButton.disabled = true;
      discordImportButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Importing...</span>';
    }
    if (discordImportProgress) {
      discordImportProgress.classList.remove('hidden');
    }
    if (discordImportProgressText) {
      discordImportProgressText.textContent = statusText;
    }
  }

  function resetDiscordImportUi() {
    if (discordImportButton) {
      discordImportButton.disabled = false;
      discordImportButton.innerHTML = '<i class="fab fa-discord"></i><span>Import Open Server</span>';
    }
    if (discordImportProgress) {
      discordImportProgress.classList.add('hidden');
    }
    if (discordImportProgressFill) {
      discordImportProgressFill.style.width = '0%';
    }
    if (discordImportProgressText) {
      discordImportProgressText.textContent = 'Importing Discord media...';
    }
    if (discordImportProgressCount) {
      discordImportProgressCount.textContent = '0/0';
    }
  }

  function applyDiscordImportProgressState(progressData = {}) {
    const current = Number(progressData.current || 0);
    const total = Number(progressData.total || 0);
    const percentage = total > 0 ? Math.min((current / total) * 100, 100) : 0;
    const guildName = progressData.guildName || 'Discord server';
    const currentItem = progressData.currentItem || progressData.currentEmoji || '';
    const statusText = currentItem
      ? `Importing ${currentItem} from ${guildName}`
      : progressData.statusText || `Importing Discord media from ${guildName}`;

    setDiscordImportUiActive(statusText);
    if (discordImportProgressFill) {
      discordImportProgressFill.style.width = `${percentage}%`;
    }
    if (discordImportProgressCount) {
      discordImportProgressCount.textContent = `${current}/${total}`;
    }
    if (discordImportProgressText) {
      discordImportProgressText.textContent = statusText;
    }
  }

  function createDiscordImportToast(progressData = {}) {
    if (progressData.toastMessage) {
      return progressData.toastMessage;
    }

    const guildName = progressData.guildName || 'Discord server';
    const emojiCount = Number(progressData.importedEmojiCount || 0);
    const stickerCount = Number(progressData.importedStickerCount || 0);
    const parts = [];

    if (emojiCount > 0) {
      parts.push(`${emojiCount} emoji${emojiCount === 1 ? '' : 's'}`);
    }
    if (stickerCount > 0) {
      parts.push(`${stickerCount} sticker${stickerCount === 1 ? '' : 's'}`);
    }
    if (parts.length === 0) {
      const total = Number(progressData.importedCount || 0);
      parts.push(`${total} Discord item${total === 1 ? '' : 's'}`);
    }

    return `Imported ${parts.join(' and ')} from ${guildName}`;
  }

  function stopDiscordImportPolling() {
    if (discordImportPollInterval) {
      clearInterval(discordImportPollInterval);
      discordImportPollInterval = null;
    }
  }

  async function finishDiscordImportFlow({
    completed = false,
    error = '',
    toastMessage = '',
    channelId = 'all'
  } = {}) {
    if (discordImportCompletionHandled) {
      return;
    }

    discordImportCompletionHandled = true;
    stopDiscordImportPolling();
    resetDiscordImportUi();

    if (completed) {
      await ensureEmoteLibraryLoaded({ renderGrid: activeMediaTab === 'discord', refreshPanels: true });
      await loadEmotes({ renderGrid: activeMediaTab === 'discord', refreshPanels: true });
      activeChannelFilter = channelId || 'all';
      renderChannelFilterBar();
      if (activeMediaTab === 'discord') {
        filterAndDisplayEmotes(true);
      }
      if (toastMessage) {
        showToast(toastMessage, 'success');
      }
    } else if (error) {
      showToast(error, 'error');
    }

    chrome.storage.local.remove(['discordImportProgress']);
  }

  function checkDiscordImportStatus() {
    chrome.storage.local.get(['discordImportInProgress', 'discordImportProgress'], (result) => {
      const importInProgress = result.discordImportInProgress;
      const importProgressData = result.discordImportProgress;

      if (importInProgress && importProgressData) {
        applyDiscordImportProgressState(importProgressData);
        startDiscordImportPolling();
        return;
      }

      if (importProgressData?.completed) {
        finishDiscordImportFlow({
          completed: true,
          channelId: importProgressData.channelId || 'all',
          toastMessage: createDiscordImportToast(importProgressData)
        });
        return;
      }

      if (importProgressData?.error) {
        finishDiscordImportFlow({ error: importProgressData.error });
        return;
      }

      stopDiscordImportPolling();
      resetDiscordImportUi();
    });
  }

  function startDiscordImportPolling() {
    if (discordImportPollInterval) {
      return;
    }

    discordImportPollInterval = setInterval(() => {
      chrome.storage.local.get(['discordImportInProgress', 'discordImportProgress'], (result) => {
        if (result.discordImportInProgress && result.discordImportProgress) {
          applyDiscordImportProgressState(result.discordImportProgress);
          return;
        }

        if (result.discordImportProgress?.completed) {
          finishDiscordImportFlow({
            completed: true,
            channelId: result.discordImportProgress.channelId || 'all',
            toastMessage: createDiscordImportToast(result.discordImportProgress)
          });
          return;
        }

        if (result.discordImportProgress?.error) {
          finishDiscordImportFlow({ error: result.discordImportProgress.error });
          return;
        }

        stopDiscordImportPolling();
      });
    }, 1000);
  }

  function setTelegramImportUiActive(statusText = 'Importing Telegram stickers...') {
    telegramImportCompletionHandled = false;
    if (telegramImportButton) {
      telegramImportButton.disabled = true;
      telegramImportButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Importing...</span>';
    }
    if (telegramImportProgress) {
      telegramImportProgress.classList.remove('hidden');
    }
    if (telegramImportProgressText) {
      telegramImportProgressText.textContent = statusText;
    }
  }

  function resetTelegramImportUi() {
    if (telegramImportButton) {
      telegramImportButton.disabled = false;
      telegramImportButton.innerHTML = '<i class="fas fa-paper-plane"></i><span>Import Set</span>';
    }
    if (telegramImportProgress) {
      telegramImportProgress.classList.add('hidden');
    }
    if (telegramImportProgressFill) {
      telegramImportProgressFill.style.width = '0%';
    }
    if (telegramImportProgressText) {
      telegramImportProgressText.textContent = 'Importing Telegram stickers...';
    }
    if (telegramImportProgressCount) {
      telegramImportProgressCount.textContent = '0/0';
    }
  }

  function applyTelegramImportProgressState(progressData = {}) {
    const current = Number(progressData.current || 0);
    const total = Number(progressData.total || 0);
    const percentage = total > 0 ? Math.min((current / total) * 100, 100) : 0;
    const setTitle = progressData.setTitle || progressData.setName || 'Telegram set';
    const currentItem = progressData.currentItem || '';
    const statusText = currentItem
      ? `Importing ${currentItem} from ${setTitle}`
      : progressData.statusText || `Importing Telegram stickers from ${setTitle}`;

    setTelegramImportUiActive(statusText);
    if (telegramImportProgressFill) {
      telegramImportProgressFill.style.width = `${percentage}%`;
    }
    if (telegramImportProgressCount) {
      telegramImportProgressCount.textContent = `${current}/${total}`;
    }
    if (telegramImportProgressText) {
      telegramImportProgressText.textContent = statusText;
    }
    scheduleTelegramImportLibraryRefresh(progressData);
  }

  function createTelegramImportToast(progressData = {}) {
    if (progressData.toastMessage) {
      return progressData.toastMessage;
    }

    const setTitle = progressData.setTitle || progressData.setName || 'Telegram set';
    const stickerCount = Number(progressData.importedStickerCount || 0);
    const animatedCount = Number(progressData.importedAnimatedCount || 0);
    const videoCount = Number(progressData.importedVideoCount || 0);
    const previewCount = Number(progressData.importedPreviewCount || 0);
    const parts = [];

    if (stickerCount > 0) {
      parts.push(`${stickerCount} sticker${stickerCount === 1 ? '' : 's'}`);
    }
    if (animatedCount > 0) {
      parts.push(`${animatedCount} animated sticker${animatedCount === 1 ? '' : 's'}`);
    }
    if (videoCount > 0) {
      parts.push(`${videoCount} video sticker${videoCount === 1 ? '' : 's'}`);
    }
    if (previewCount > 0) {
      parts.push(`${previewCount} animated preview${previewCount === 1 ? '' : 's'}`);
    }
    if (parts.length === 0) {
      const total = Number(progressData.importedCount || 0);
      parts.push(`${total} Telegram item${total === 1 ? '' : 's'}`);
    }

    return `Imported ${parts.join(' and ')} from ${setTitle}`;
  }

  function stopTelegramImportPolling() {
    if (telegramImportPollInterval) {
      clearInterval(telegramImportPollInterval);
      telegramImportPollInterval = null;
    }
    telegramImportPollingInFlight = false;
    if (telegramImportLibraryRefreshTimer) {
      clearTimeout(telegramImportLibraryRefreshTimer);
      telegramImportLibraryRefreshTimer = null;
    }
  }

  function getTelegramProgressImportedCount(progressData = {}) {
    return Number(progressData.importedCount || 0) ||
      Number(progressData.importedStickerCount || 0) +
      Number(progressData.importedAnimatedCount || 0) +
      Number(progressData.importedVideoCount || 0) +
      Number(progressData.importedPreviewCount || 0);
  }

  function markTelegramLibraryDirty() {
    emoteLibraryLoaded = false;
    emoteGridDirty = true;
    settingsPanelsDirty = true;
  }

  function scheduleTelegramImportLibraryRefresh(progressData = {}) {
    const importedCount = getTelegramProgressImportedCount(progressData);
    if (importedCount <= 0 || importedCount <= lastTelegramImportRenderedCount) {
      return;
    }

    lastTelegramImportRenderedCount = importedCount;

    if (activeMediaTab !== 'telegram' || !isTabActive('emotes')) {
      markTelegramLibraryDirty();
      return;
    }

    if (telegramImportLibraryRefreshTimer || telegramImportLibraryRefreshInFlight) {
      return;
    }

    telegramImportLibraryRefreshTimer = setTimeout(async () => {
      telegramImportLibraryRefreshTimer = null;
      telegramImportLibraryRefreshInFlight = true;

      try {
        await loadEmotes({ renderGrid: false, refreshPanels: false });

        if (progressData.channelId) {
          activeChannelFilter = progressData.channelId;
          renderChannelFilterBar();
        }

        if (activeMediaTab === 'telegram' && isTabActive('emotes')) {
          filterAndDisplayEmotes(false);
        } else {
          emoteGridDirty = true;
        }
      } catch (error) {
        console.warn('[Mojify] Failed to refresh Telegram import grid:', error);
        markTelegramLibraryDirty();
      } finally {
        telegramImportLibraryRefreshInFlight = false;
      }
    }, 350);
  }

  async function finishTelegramImportFlow({
    completed = false,
    error = '',
    toastMessage = '',
    channelId = 'all'
  } = {}) {
    if (telegramImportCompletionHandled) {
      return;
    }

    telegramImportCompletionHandled = true;
    stopTelegramImportPolling();
    resetTelegramImportUi();
    lastTelegramImportRenderedCount = 0;

    if (completed) {
      await ensureEmoteLibraryLoaded({ renderGrid: activeMediaTab === 'telegram', refreshPanels: true });
      await loadEmotes({ renderGrid: activeMediaTab === 'telegram', refreshPanels: true });
      activeChannelFilter = channelId || 'all';
      renderChannelFilterBar();
      if (activeMediaTab === 'telegram') {
        filterAndDisplayEmotes(true);
      }
      if (toastMessage) {
        showToast(toastMessage, 'success');
      }
    } else if (error) {
      showToast(error, 'error');
    }

    chrome.storage.local.remove(['telegramImportProgress']);
  }

  function requestTelegramImportStatus() {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ action: 'getTelegramImportStatus' }, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }

        resolve(response || { success: false, error: 'No Telegram import status returned' });
      });
    });
  }

  function applyTelegramImportStorageStatus(result = {}) {
    const importInProgress = result.telegramImportInProgress;
    const importProgressData = result.telegramImportProgress;

    if (importInProgress && importProgressData) {
      applyTelegramImportProgressState(importProgressData);
      startTelegramImportPolling();
      return;
    }

    if (importProgressData?.completed) {
      finishTelegramImportFlow({
        completed: true,
        channelId: importProgressData.channelId || 'all',
        toastMessage: createTelegramImportToast(importProgressData)
      });
      return;
    }

    if (importProgressData?.error) {
      finishTelegramImportFlow({ error: importProgressData.error });
      return;
    }

    stopTelegramImportPolling();
    resetTelegramImportUi();
  }

  function applyTelegramImportStatus(status = {}) {
    if (!status.success) {
      throw new Error(status.error || 'Telegram import status check failed');
    }

    const progressData = status.progress || {};

    if (status.stale) {
      stopTelegramImportPolling();
      resetTelegramImportUi();
      showToast('Cleared stale Telegram import state. Try Import Set again.', 'success');
      return;
    }

    if (status.inProgress && progressData) {
      applyTelegramImportProgressState(progressData);
      startTelegramImportPolling();
      return;
    }

    if (progressData.completed) {
      finishTelegramImportFlow({
        completed: true,
        channelId: progressData.channelId || 'all',
        toastMessage: createTelegramImportToast(progressData)
      });
      return;
    }

    if (progressData.error) {
      finishTelegramImportFlow({ error: progressData.error });
      return;
    }

    stopTelegramImportPolling();
    resetTelegramImportUi();
  }

  async function checkTelegramImportStatus() {
    try {
      applyTelegramImportStatus(await requestTelegramImportStatus());
    } catch (error) {
      console.warn('[Mojify] Telegram status check fell back to storage:', error?.message || error);
      chrome.storage.local.get(['telegramImportInProgress', 'telegramImportProgress'], applyTelegramImportStorageStatus);
    }
  }

  function startTelegramImportPolling() {
    if (telegramImportPollInterval) {
      return;
    }

    telegramImportPollInterval = setInterval(async () => {
      if (telegramImportPollingInFlight) {
        return;
      }

      telegramImportPollingInFlight = true;

      try {
        applyTelegramImportStatus(await requestTelegramImportStatus());
      } catch (error) {
        console.warn('[Mojify] Telegram polling status check failed:', error?.message || error);
        chrome.storage.local.get(['telegramImportInProgress', 'telegramImportProgress'], applyTelegramImportStorageStatus);
      } finally {
        telegramImportPollingInFlight = false;
      }
    }, 1000);
  }

  chrome.runtime.onMessage.addListener((message) => {
    try {
      if (message.type === 'downloadProgress') {
        if (message.completed) {
          finishDownloadFlow({
            completed: true,
            toastMessage: 'Download completed successfully'
          });
          return;
        }

        applyDownloadProgressState(message);
      }

      if (message.type === 'discordImportProgress') {
        if (message.completed) {
          finishDiscordImportFlow({
            completed: true,
            channelId: message.channelId || 'all',
            toastMessage: createDiscordImportToast(message)
          });
          return;
        }

        if (message.error) {
          finishDiscordImportFlow({ error: message.error });
          return;
        }

        applyDiscordImportProgressState(message);
      }

      if (message.type === 'telegramImportProgress') {
        if (message.completed) {
          finishTelegramImportFlow({
            completed: true,
            channelId: message.channelId || 'all',
            toastMessage: createTelegramImportToast(message)
          });
          return;
        }

        if (message.error) {
          finishTelegramImportFlow({ error: message.error });
          return;
        }

        applyTelegramImportProgressState(message);
      }

      if (message.type === 'showToast') {
        showToast(message.message, message.toastType || 'success');
      }
    } catch (error) {
      console.error('[Mojify] Error in message listener:', error);
    }
  });

  // Show platform-specific warnings
  function showPlatformWarning(platform, url) {
    // Remove any existing warning
    const existingWarning = document.querySelector('.platform-warning');
    if (existingWarning) {
      existingWarning.remove();
    }

    if (platform === 'whatsapp') {
      return;
    }
  }

  // Initialize
  function init() {
    runPopupTask('tabs', initTabs);
    runPopupTask('media tabs', initMediaTabs);
    runPopupTask('scope drawer', initScopeDrawer);
    runPopupTask('recent items', loadRecentItems);
    runPopupTask('favorites', loadFavoriteEmotes);
    runPopupTask('saved sort mode', loadSavedSortMode);
    runPopupTask('emote name setting', initSendEmoteNameSetting);
    runPopupTask('channel ids', loadChannelIds);
    runPopupTask('button effects', addButtonEffects);
    runPopupTask('debug section', initDebugSection);
    runPopupTask('download status', checkDownloadStatus);
    runPopupTask('discord import status', checkDiscordImportStatus);
    runPopupTask('telegram import status', checkTelegramImportStatus);
    runPopupTask('se7tv import status', check7TVImportStatus);
    runPopupTask('save button', initSaveButton);
    runPopupTask('discord import button', initDiscordImportButton);
    runPopupTask('telegram import button', initTelegramImportButton);
    runPopupTask('se7tv import button', init7TVImportButton);
    runPopupTask('emote library warmup', scheduleEmoteLibraryWarmup);

    // Check current platform and show warnings
    runPopupTask('platform warning', () => chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs.length > 0) {
        const currentTab = tabs[0];
        const currentUrl = currentTab.url || '';
        let currentPlatform = null;
        if (currentUrl.includes('messenger.com')) currentPlatform = 'messenger';
        else if (currentUrl.includes('discord.com') || currentUrl.includes('discordapp.com')) currentPlatform = 'discord';
        else if (currentUrl.includes('facebook.com')) currentPlatform = 'facebook';
        else if (currentUrl.includes('telegram.org')) currentPlatform = 'telegram';
        else if (currentUrl.includes('web.whatsapp.com')) currentPlatform = 'whatsapp';
        else if (currentUrl.includes('instagram.com')) currentPlatform = 'instagram';

        showPlatformWarning(currentPlatform, currentUrl);
      }
    }));

    // the popup opens on recents — focus its search bar so typing works
    // immediately, no click needed (#4). same rAF pattern as the tab switch.
    requestAnimationFrame(focusSearchInputIfVisible);
  }

  runPopupTask('api keys page button', initApiKeysPageButton);
  init();
  async function writeTextToClipboard(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (error) {
        console.warn('[Mojify] navigator.clipboard.writeText failed, using fallback:', error);
      }
    }

    const temp = document.createElement('textarea');
    temp.value = text;
    temp.setAttribute('readonly', '');
    temp.style.position = 'fixed';
    temp.style.left = '-9999px';
    temp.style.top = '0';
    document.body.appendChild(temp);
    temp.focus();
    temp.select();
    const copied = document.execCommand('copy');
    temp.remove();

    if (!copied) {
      throw new Error('Clipboard copy failed');
    }
  }

  async function readTextFromClipboard() {
    if (!navigator.clipboard?.readText) {
      return '';
    }

    try {
      return await navigator.clipboard.readText();
    } catch (error) {
      console.warn('[Mojify] Clipboard read failed:', error);
      return '';
    }
  }

  function initDiscordImportButton() {
    if (!discordImportButton) return;

    discordImportButton.addEventListener('click', async () => {
      try {
        discordImportCompletionHandled = false;
        setDiscordImportUiActive('Starting Discord import...');
        if (discordImportProgressFill) {
          discordImportProgressFill.style.width = '0%';
        }
        if (discordImportProgressCount) {
          discordImportProgressCount.textContent = '0/0';
        }
        startDiscordImportPolling();

        const tabs = await new Promise((resolve) => {
          chrome.tabs.query({ active: true, currentWindow: true }, resolve);
        });
        const activeTab = tabs[0];

        if (!activeTab?.id || !/discord(app)?\.com/.test(activeTab.url || '')) {
          throw new Error('Open a Discord server tab first');
        }

        const response = await new Promise((resolve, reject) => {
          chrome.runtime.sendMessage({
            action: 'importDiscordServerEmojis',
            tabId: activeTab.id
          }, (result) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
              return;
            }
            resolve(result);
          });
        });

        if (!response?.success) {
          finishDiscordImportFlow({ error: response?.error || 'Discord import failed' });
          return;
        }
      } catch (error) {
        console.error('[Mojify] Discord import failed:', error);
        finishDiscordImportFlow({ error: error.message || 'Discord import failed' });
      }
    });
  }

  function initTelegramImportButton() {
    if (!telegramImportButton || !telegramStickerSetInput) return;

    telegramImportButton.addEventListener('click', async () => {
      const stickerSet = telegramStickerSetInput.value.trim();

      try {
        telegramImportCompletionHandled = false;
        lastTelegramImportRenderedCount = 0;
        if (!stickerSet) {
          throw new Error('Paste a Telegram sticker set link or short name first');
        }

        setTelegramImportUiActive('Starting Telegram import...');
        if (telegramImportProgressFill) {
          telegramImportProgressFill.style.width = '0%';
        }
        if (telegramImportProgressCount) {
          telegramImportProgressCount.textContent = '0/0';
        }
        startTelegramImportPolling();

        const response = await new Promise((resolve, reject) => {
          chrome.runtime.sendMessage({
            action: 'importTelegramStickerSet',
            stickerSet
          }, (result) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
              return;
            }
            resolve(result);
          });
        });

        if (!response?.success) {
          finishTelegramImportFlow({ error: response?.error || 'Telegram import failed' });
        }
      } catch (error) {
        console.error('[Mojify] Telegram import failed:', error);
        finishTelegramImportFlow({ error: error.message || 'Telegram import failed' });
      }
    });

    telegramStickerSetInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        telegramImportButton.click();
      }
    });
  }

  // 7TV Import
  const se7tvImportPanel = document.getElementById('se7tv-import-panel');
  const se7tvImportButton = document.getElementById('se7tv-import-button');
  const se7tvUserInput = document.getElementById('se7tv-user-input');
  const se7tvImportProgress = document.getElementById('se7tv-import-progress');
  const se7tvImportProgressText = document.getElementById('se7tv-import-progress-text');
  const se7tvImportProgressCount = document.getElementById('se7tv-import-progress-count');
  const se7tvImportProgressFill = document.getElementById('se7tv-import-progress-fill');
  let se7tvImportPollingTimer = null;
  let se7tvImportCompletionHandled = false;

  function extract7TVUserId(value) {
    const urlMatch = value.match(/7tv\.app\/users\/([a-zA-Z0-9]+)/i);
    if (urlMatch) return urlMatch[1];
    if (/^[a-zA-Z0-9]{20,}$/.test(value.trim())) return value.trim();
    return '';
  }

  function set7TVImportUiActive(statusText) {
    if (se7tvImportPanel) se7tvImportPanel.classList.remove('hidden');
    if (se7tvImportProgress) se7tvImportProgress.classList.remove('hidden');
    if (se7tvImportProgressText) se7tvImportProgressText.textContent = statusText || 'Importing 7TV emotes...';
    if (se7tvImportButton) {
      se7tvImportButton.disabled = true;
      se7tvImportButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> <span>Importing...</span>';
    }
  }

  function finish7TVImportFlow(result = {}) {
    se7tvImportCompletionHandled = true;
    if (se7tvImportPollingTimer) {
      clearInterval(se7tvImportPollingTimer);
      se7tvImportPollingTimer = null;
    }
    if (se7tvImportButton) {
      se7tvImportButton.disabled = false;
      se7tvImportButton.innerHTML = '<i class="fas fa-download"></i> <span>Import User</span>';
    }
    if (se7tvImportProgressFill) {
      se7tvImportProgressFill.style.width = '100%';
    }
    if (result.error) {
      if (se7tvImportProgressText) se7tvImportProgressText.textContent = `Failed: ${result.error}`;
      showToast(result.error, 'error');
    } else {
      if (se7tvImportProgressText) {
        se7tvImportProgressText.textContent = result.message || 'Import completed';
      }
      showToast(result.message || '7TV import completed', 'success');
      setTimeout(() => {
        if (se7tvImportProgress) se7tvImportProgress.classList.add('hidden');
        refreshLocalLibraryAfterSourceUpdate();
      }, 2000);
    }
  }

  function start7TVImportPolling() {
    if (se7tvImportPollingTimer) clearInterval(se7tvImportPollingTimer);
    se7tvImportCompletionHandled = false;
    se7tvImportPollingTimer = setInterval(async () => {
      if (se7tvImportCompletionHandled) {
        clearInterval(se7tvImportPollingTimer);
        se7tvImportPollingTimer = null;
        return;
      }
      try {
        const status = await new Promise((resolve) => {
          chrome.runtime.sendMessage({ action: 'get7TVImportStatus' }, (result) => {
            resolve(result || {});
          });
        });
        if (status.isImporting) {
          if (se7tvImportProgressText) se7tvImportProgressText.textContent = `Importing emotes for ${status.username || '7TV user'}...`;
        }
      } catch (e) { /* ignore */ }
    }, 1000);
  }

  function check7TVImportStatus() {
    if (!se7tvImportPanel) return;
    chrome.runtime.sendMessage({ action: 'get7TVImportStatus' }, (status) => {
      if (chrome.runtime.lastError || !status) return;
      if (status.isImporting) {
        se7tvImportPanel.classList.remove('hidden');
        set7TVImportUiActive(`Importing emotes for ${status.username || '7TV user'}...`);
        start7TVImportPolling();
      }
    });
  }

  function init7TVImportButton() {
    if (!se7tvImportButton) return;

    se7tvImportButton.addEventListener('click', async () => {
      const rawValue = se7tvUserInput?.value?.trim() || '';
      try {
        se7tvImportCompletionHandled = false;
        const userId = extract7TVUserId(rawValue);
        if (!userId) {
          throw new Error('Enter a 7TV user ID or paste a 7TV user page URL');
        }

        set7TVImportUiActive('Starting 7TV import...');
        if (se7tvImportProgressFill) se7tvImportProgressFill.style.width = '0%';
        if (se7tvImportProgressCount) se7tvImportProgressCount.textContent = '0/0';
        start7TVImportPolling();

        const response = await new Promise((resolve, reject) => {
          chrome.runtime.sendMessage({
            action: 'import7TVChannelEmotes',
            userId
          }, (result) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
              return;
            }
            resolve(result);
          });
        });

        if (!response?.success) {
          finish7TVImportFlow({ error: response?.error || '7TV import failed' });
          return;
        }

        finish7TVImportFlow({
          message: `Imported ${response.importedCount} emote${response.importedCount === 1 ? '' : 's'} from ${response.username}`
        });
      } catch (error) {
        console.error('[Mojify] 7TV import failed:', error);
        finish7TVImportFlow({ error: error.message || '7TV import failed' });
      }
    });

    if (se7tvUserInput) {
      se7tvUserInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          se7tvImportButton.click();
        }
      });
    }
  }

  function initApiKeysPageButton() {
    const openApiKeysPageButton = document.getElementById('open-api-keys-page');
    if (!openApiKeysPageButton) return;

    openApiKeysPageButton.addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });
  }

  function initTwitchTranslator() {
    const translateButton = document.getElementById('translate-twitch-button');
    const addChannelButton = document.getElementById('add-translated-channel');
    const resultElement = document.getElementById('twitch-translate-result');

    if (!translateButton || !addChannelButton || !resultElement) return;

    translateButton.addEventListener('click', async () => {
      const valueInput = document.getElementById('twitch-translate-value');
      const rawValue = valueInput?.value?.trim() || '';
      const type = /^\d+$/.test(rawValue) ? 'userid' : 'username';

      translatedTwitchUserId = '';
      addChannelButton.classList.add('hidden');
      resultElement.textContent = '';

      if (!rawValue) {
        resultElement.textContent = 'Enter a username or user ID first.';
        return;
      }

      try {
        translateButton.disabled = true;
        translateButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> <span>Translating...</span>';

        const { apiKeys = {} } = await new Promise((resolve) => {
          chrome.storage.local.get(['apiKeys'], resolve);
        });

        const clientId = apiKeys.twitchClientId;
        const clientSecret = apiKeys.twitchClientSecret;
        if (!clientId || !clientSecret) {
          resultElement.textContent = 'Missing Twitch Client ID/Secret. Add them in API Key Settings.';
          return;
        }

        const tokenResponse = await fetch(`https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(clientSecret)}&grant_type=client_credentials`, {
          method: 'POST'
        });

        if (!tokenResponse.ok) {
          throw new Error('Could not get Twitch app token');
        }

        const tokenPayload = await tokenResponse.json();
        const accessToken = tokenPayload.access_token;

        const usersUrl = new URL('https://api.twitch.tv/helix/users');
        if (type === 'username') {
          usersUrl.searchParams.set('login', rawValue);
        } else {
          usersUrl.searchParams.set('id', rawValue);
        }

        const userResponse = await fetch(usersUrl.toString(), {
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Client-Id': clientId
          }
        });

        if (!userResponse.ok) {
          throw new Error('Twitch lookup failed');
        }

        const userPayload = await userResponse.json();
        const user = userPayload?.data?.[0];
        if (!user) {
          resultElement.textContent = 'No Twitch user found.';
          return;
        }

        translatedTwitchUserId = user.id;
        if (type === 'username') {
          resultElement.textContent = `User ID: ${user.id} (username: ${user.login})`;
        } else {
          resultElement.textContent = `Username: ${user.login} (user id: ${user.id})`;
        }
        addChannelButton.classList.remove('hidden');
      } catch (error) {
        console.error('Twitch translate failed:', error);
        resultElement.textContent = 'Translation failed. Verify credentials and try again.';
      } finally {
        translateButton.disabled = false;
        translateButton.innerHTML = '<i class="fas fa-exchange-alt"></i> <span>Translate</span>';
      }
    });

    addChannelButton.addEventListener('click', () => {
      if (!translatedTwitchUserId) {
        showToast('No translated user ID available', 'error');
        return;
      }

      const channelIdsInput = document.getElementById('channel-ids');
      if (!channelIdsInput) return;

      const existing = channelIdsInput.value
        .split(/[,\n]/)
        .map((item) => item.trim())
        .filter((item) => item.length > 0);

      if (existing.includes(translatedTwitchUserId)) {
        showToast('User ID already exists in Channel IDs', 'info');
        return;
      }

      existing.push(translatedTwitchUserId);
      channelIdsInput.value = existing.join('\n');
      showToast('Added translated user ID to Channel IDs', 'success');
    });
  }

// Save button functionality
function initSaveButton() {
  const saveButton = document.getElementById('save-button');
  const channelIdsInput = document.getElementById('channel-ids');
  const clearStorageButton = document.getElementById('clear-all-storage');

  if (saveButton) {
    saveButton.addEventListener('click', saveChannelIds);
  }

  if (clearStorageButton) {
    clearStorageButton.addEventListener('click', clearAllStorage);
  }
}

function startTwitchDownloadFromSavedChannels() {
  downloadCompletionHandled = false;
  setDownloadUiActive('Starting download...');
  progressFill.style.width = '0%';
  progressCount.textContent = '0/0';
  startProgressPolling();

  chrome.runtime.sendMessage({ action: 'downloadEmotes' }, (response) => {
    if (chrome.runtime.lastError) {
      finishDownloadFlow({ error: chrome.runtime.lastError.message });
      return;
    }

    if (!response) {
      return;
    }

    if (!response.success) {
      finishDownloadFlow({ error: response.error || 'Unknown error' });
      return;
    }

    if (response.inProgress || response.message === 'Download already in progress') {
      checkDownloadStatus();
      startProgressPolling();
      return;
    }

    if (response.skipped || response.message === 'All emotes up to date') {
      finishDownloadFlow({
        completed: true,
        toastMessage: response.message === 'All emotes up to date'
          ? 'All emotes are up to date - no new downloads needed'
          : response.message
      });
    }
  });
}

async function saveChannelIds() {
  const saveButton = document.getElementById('save-button');
  const channelIdsInput = document.getElementById('channel-ids');

  if (!channelIdsInput || !saveButton) return;

  const input = channelIdsInput.value.trim();
  if (!input) {
    showToast('Please enter at least one Twitch username or ID', 'error');
    return;
  }

  try {
    saveButton.disabled = true;
    saveButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> <span>Saving...</span>';

    // Parse channel IDs/usernames (support both newline and comma separation)
    const rawIdentifiers = input
      .split(/[,\n]/)
      .map(id => id.trim())
      .filter(id => id.length > 0);
    const usernameCount = rawIdentifiers.filter((id) => !/^\d+$/.test(id)).length;

    if (usernameCount > 0) {
      saveButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> <span>Resolving...</span>';
    }

    const resolvedIdentifiers = await resolveTwitchIdentifiers(rawIdentifiers);
    const uniqueChannelIds = dedupeChannelIds(resolvedIdentifiers);

    if (uniqueChannelIds.length === 0) {
      showToast('Please enter valid Twitch usernames or IDs', 'error');
      return;
    }

    // Check if emotes were recently restored
    const { skipNextDownload, lastRestoreTime } = await new Promise((resolve) => {
      chrome.storage.local.get(['skipNextDownload', 'lastRestoreTime'], resolve);
    });

    const tenMinutesAgo = Date.now() - (10 * 60 * 1000);
    const shouldSkipDownload = skipNextDownload || (lastRestoreTime && lastRestoreTime > tenMinutesAgo);

    // Save channel IDs
    await new Promise((resolve) => {
      chrome.storage.local.set({ channelIds: uniqueChannelIds }, resolve);
    });
    channelIdsInput.value = uniqueChannelIds.join('\n');

    showToast(`Saved ${uniqueChannelIds.length} channel${uniqueChannelIds.length === 1 ? '' : 's'}`, 'success');

    if (shouldSkipDownload) {
      showToast('Skipping download - emotes recently restored', 'info');
    } else {
      showToast('Saved channels. Download starting...', 'success');
      startTwitchDownloadFromSavedChannels();
    }

    // Update UI
    updateChannelManagement();
    updateStorageInfo();

  } catch (error) {
    console.error('Save failed:', error);
    showToast('Save failed: ' + error.message, 'error');
  } finally {
    saveButton.disabled = false;
    saveButton.innerHTML = '<i class="fas fa-save"></i> <span>Save Channels</span>';
  }
}

async function resolveTwitchIdentifiers(identifiers) {
  if (!identifiers || identifiers.length === 0) return [];

  const { apiKeys = {} } = await new Promise((resolve) => {
    chrome.storage.local.get(['apiKeys'], resolve);
  });

  const clientId = apiKeys.twitchClientId;
  const clientSecret = apiKeys.twitchClientSecret;
  const numericIds = [];
  const usernames = [];
  identifiers.forEach((value) => {
    if (/^\d+$/.test(value)) {
      numericIds.push(value);
    } else if (/^[0-9A-Z]{26}$/.test(value)) {
      // 7TV user ID — pass through as-is
      numericIds.push(value);
    } else {
      usernames.push(value.toLowerCase());
    }
  });

  if (!clientId || !clientSecret) {
    if (usernames.length > 0) {
      throw new Error('Usernames require Twitch Client ID and Client Secret in API Key Settings. Add credentials or use numeric channel IDs.');
    }
    return numericIds;
  }

  if (usernames.length === 0) {
    return numericIds;
  }

  const tokenResponse = await fetch(
    `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(clientSecret)}&grant_type=client_credentials`,
    { method: 'POST' }
  );
  if (!tokenResponse.ok) {
    throw new Error('Could not get Twitch token for username conversion');
  }

  const { access_token: accessToken } = await tokenResponse.json();
  const convertedIds = [...numericIds];
  const resolvedUsernames = new Set();

  for (let i = 0; i < usernames.length; i += 100) {
    const chunk = usernames.slice(i, i + 100);
    const usersUrl = new URL('https://api.twitch.tv/helix/users');
    chunk.forEach((name) => usersUrl.searchParams.append('login', name));

    const response = await fetch(usersUrl.toString(), {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Client-Id': clientId
      }
    });
    if (!response.ok) {
      throw new Error('Failed to convert usernames to IDs');
    }

    const payload = await response.json();
    (payload?.data || []).forEach((user) => {
      if (user?.id) {
        convertedIds.push(user.id);
        if (user.login) {
          resolvedUsernames.add(user.login.toLowerCase());
        }
      }
    });
  }

  const unresolved = usernames.filter((name) => !resolvedUsernames.has(name));
  if (unresolved.length > 0) {
    const preview = unresolved.slice(0, 3).join(', ');
    throw new Error(`Could not resolve Twitch username${unresolved.length > 1 ? 's' : ''}: ${preview}`);
  }

  return convertedIds;
}

async function clearAllStorage() {
  const clearButton = document.getElementById('clear-all-storage');

  const confirmed = await showConfirmDialog(
    'Clear All Data',
    'This will permanently delete ALL emotes, channels, settings, and minibar positions. This action cannot be undone.',
    'Delete All',
    'Cancel',
    true
  );

  if (!confirmed) {
    return;
  }

  try {
    clearButton.disabled = true;
    clearButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> <span>Clearing...</span>';

    // Clear Chrome storage
    await new Promise((resolve) => {
      chrome.storage.local.clear(resolve);
    });

    // Clear IndexedDB
    if (emoteDB.db) {
      await emoteDB.clearAll();
    }

    // Clear localStorage positions
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('mojify-suggestion-pos-')) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach(key => localStorage.removeItem(key));

    showToast('All data cleared successfully', 'success');

    // Reset UI
    document.getElementById('channel-ids').value = '';
    loadEmotes();
    updateChannelManagement();
    updateStorageInfo();
  } catch (error) {
    console.error('Clear storage failed:', error);
    showToast('Clear failed: ' + error.message, 'error');
  } finally {
    clearButton.disabled = false;
    clearButton.innerHTML = '<i class="fas fa-trash"></i> <span>Clear All Data</span>';
  }
}

/* ═══════════════════════════════════════════════
   Source refresh helpers (kept in popup since they use UI state)
   ═══════════════════════════════════════════════ */
async function applySourceBackupSources(restoreSources, { verb = 'Restoring' } = {}) {
  const result = {
    twitchChannels: 0,
    sevenTvSets: 0,
    telegramSets: 0,
    discordServers: 0,
    errors: []
  };

  const stored = await new Promise((resolve) => {
    chrome.storage.local.get(['channelIds', 'mojifySourceBackupDiscordServers'], resolve);
  });

  const rawTwitchIds = dedupeChannelIds(
    restoreSources.twitchChannels
      .map((source) => source.id || source.channelId || source.username)
      .filter(Boolean)
  );
  let resolvedTwitchIds = [];

  if (rawTwitchIds.length > 0) {
    try {
      resolvedTwitchIds = await resolveTwitchIdentifiers(rawTwitchIds);
    } catch (error) {
      // Keep numeric IDs and 7TV-style IDs (26 char alphanumeric)
      resolvedTwitchIds = rawTwitchIds.filter((value) => /^\d+$/.test(value) || /^[0-9A-Z]{26}$/.test(value));
      if (resolvedTwitchIds.length < rawTwitchIds.length) {
        result.errors.push(error.message || 'Some Twitch usernames could not be resolved');
      }
    }
  }

  // A stored `channelIds` list can carry Discord/Telegram ids from older runs.
  // They are not Twitch sources and must not be merged back into the Twitch
  // list (or fed to the 7TV API) on every refresh — drop them for good here.
  const { channels: storedChannelsForIds } = await new Promise((resolve) => {
    chrome.storage.local.get(['channels'], resolve);
  });
  const channelListing = Array.isArray(storedChannelsForIds) ? storedChannelsForIds : [];
  const nonTwitchOwnedIds = new Set();
  channelListing.forEach((channel) => {
    if (resolveChannelSourceType(channel, channelListing) === 'twitch') return;
    [channel.id, channel.platformChannelId].forEach((value) => {
      const id = cleanString(value);
      if (id) nonTwitchOwnedIds.add(id);
    });
  });

  const mergedChannelIds = dedupeChannelIds([...(stored.channelIds || []), ...resolvedTwitchIds])
    .filter((id) => !nonTwitchOwnedIds.has(cleanString(id)));
  const storedDiscordServers = mergeDiscordSourceLinks(
    stored.mojifySourceBackupDiscordServers || [],
    restoreSources.discordServers
  );

  await new Promise((resolve) => {
    chrome.storage.local.set({
      channelIds: mergedChannelIds,
      mojifySourceBackupDiscordServers: storedDiscordServers
    }, resolve);
  });

  if (channelIdsInput) {
    channelIdsInput.value = mergedChannelIds.join('\n');
  }

  result.twitchChannels = resolvedTwitchIds.length;
  result.discordServers = restoreSources.discordServers.length;

  const downloadSources = [
    ...resolvedTwitchIds.map((channelId) => ({
      type: 'twitch-channel',
      channelId
    })),
    ...restoreSources.sevenTvSets.map((source) => ({
      type: '7tv-set',
      channelId: source.channelId || '',
      setId: source.setId,
      setName: source.setName || '',
      username: source.username || '',
      sevenTvUserId: source.sevenTvUserId || '',
      activeSetId: source.activeSetId || ''
    }))
  ];

  if (downloadSources.length > 0) {
    try {
      downloadCompletionHandled = false;
      setDownloadUiActive(`${verb} ${downloadSources.length} source${downloadSources.length === 1 ? '' : 's'}...`);
      startProgressPolling();
      const response = await sendBackgroundMessage({
        action: 'downloadEmotes',
        options: { sources: downloadSources }
      });

      if (!response?.success) {
        throw new Error(response?.error || '7TV restore failed');
      }

      result.sevenTvSets = restoreSources.sevenTvSets.length;
    } catch (error) {
      stopProgressPolling();
      resetDownloadUi();
      result.errors.push(error.message || '7TV restore failed');
    }
  }

  for (const source of restoreSources.telegramSets) {
    try {
      const stickerSet = source.link || source.setName;
      setTelegramImportUiActive(`Restoring ${source.title || source.setName}...`);
      startTelegramImportPolling();
      const response = await sendBackgroundMessage({
        action: 'importTelegramStickerSet',
        stickerSet
      });

      if (!response?.success) {
        throw new Error(response?.error || `Telegram restore failed for ${source.setName}`);
      }

      result.telegramSets += 1;
    } catch (error) {
      stopTelegramImportPolling();
      resetTelegramImportUi();
      result.errors.push(error.message || `Telegram restore failed for ${source.setName}`);
    }
  }

  return result;
}

function mergeDiscordSourceLinks(existingServers, restoredServers) {
  const byId = new Map();

  [...(existingServers || []), ...(restoredServers || [])].forEach((server) => {
    const serverId = cleanString(server.serverId || server.discordGuildId || server.id);
    if (!serverId) return;
    byId.set(serverId, {
      serverId,
      serverName: cleanString(server.serverName || server.discordGuildName || server.name),
      link: server.link || `https://discord.com/channels/${serverId}`
    });
  });

  return Array.from(byId.values());
}

function cleanString(value) {
  return String(value || '').trim();
}

function cleanTelegramSetName(value) {
  const text = cleanString(value);
  const linkMatch = text.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/add(?:stickers|emoji)\/([A-Za-z][A-Za-z0-9_]{0,63})/i);
  if (linkMatch) return linkMatch[1];
  return text.replace(/^telegram:/i, '');
}
});


