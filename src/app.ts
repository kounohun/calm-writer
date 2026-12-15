import {
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  type AppSettings,
  type DocumentItem,
  type ExportFormat,
  type FolderFilter,
  type FolderItem,
  type ResolvedTheme,
  type SaveStatus,
  type ThemeMode,
} from './types';
import {
  exportTextFile,
  exportVaultZip,
  isTauriRuntime,
  openTextFile,
  readBrowserFile,
  saveLinkedLocalFile,
} from './services/fileIO';
import {
  createBlankDocument,
  createStarterDocument,
  loadAllDocuments,
  loadAllFolders,
  loadSettings,
  persistAllDocuments,
  persistDocument,
  persistFolder,
  removeDocument,
  removeFolder,
  saveSettings,
  sortDocuments,
  sortFolders,
} from './services/storage';
import {
  createDocumentId,
  extractSnippet,
  formatCharacterCount,
  formatTimestamp,
  parseFilename,
} from './utils/text';
import {
  applyThemeToDocument,
  clampFontSize,
  formatHourLabel,
  resolveTheme,
} from './utils/theme';
import {
  countDocumentsByFolder,
  createFolderItem,
  deleteFolderSafely,
  filterDocuments,
  moveDocumentToFolder,
  renameFolderInList,
  toggleDocumentPin,
} from './utils/vault';

const AUTOSAVE_DELAY_MS = 400;
const THEME_CHECK_INTERVAL_MS = 60_000;
const MOBILE_BREAKPOINT_PX = 860;

export class CalmWriterApp {
  private root: HTMLElement;
  private settings: AppSettings;
  private docs: DocumentItem[] = [];
  private folders: FolderItem[] = [];
  private activeDocId: string = '';
  private activeFolderId: FolderFilter = 'all';
  private searchQuery: string = '';
  private resolvedTheme: ResolvedTheme = 'day';

  private pendingDeleteId: string | null = null;
  private pendingDeleteFolderId: string | null = null;
  private renamingFolderId: string | null = null;
  private isCreatingFolder: boolean = false;
  private isSidebarCollapsed: boolean = false;

  private autosaveTimer: number | null = null;
  private themeTimer: number | null = null;
  private toastTimer: number | null = null;
  private timestampTimer: number | null = null;
  private dirtyDocId: string | null = null;
  private dragCounter = 0;

  // Cached DOM references
  private shellEl!: HTMLElement;
  private searchInputEl!: HTMLInputElement;
  private clearSearchBtn!: HTMLButtonElement;
  private folderListEl!: HTMLElement;
  private folderCreateRowEl!: HTMLElement;
  private folderCreateInputEl!: HTMLInputElement;
  private docListEl!: HTMLElement;
  private docCountEl!: HTMLElement;
  private titleInputEl!: HTMLInputElement;
  private bodyTextareaEl!: HTMLTextAreaElement;
  private filePillEl!: HTMLElement;
  private charCountEl!: HTMLElement;
  private saveStatusEl!: HTMLElement;
  private saveStatusTextEl!: HTMLElement;
  private sidebarToggleBtn!: HTMLButtonElement;
  private docFolderBtn!: HTMLButtonElement;
  private docFolderNameEl!: HTMLElement;
  private folderPopoverEl!: HTMLElement;
  private themeOptionBtns: HTMLButtonElement[] = [];
  private exportBtn!: HTMLButtonElement;
  private exportPopover!: HTMLElement;
  private settingsBtn!: HTMLButtonElement;
  private settingsPopover!: HTMLElement;
  private fontDecBtn!: HTMLButtonElement;
  private fontIncBtn!: HTMLButtonElement;
  private fontValueEl!: HTMLElement;
  private dayStartSelect!: HTMLSelectElement;
  private nightStartSelect!: HTMLSelectElement;
  private scheduleHintEl!: HTMLElement;
  private toastEl!: HTMLElement;
  private dropOverlayEl!: HTMLElement;

  constructor(root: HTMLElement) {
    this.root = root;
    this.settings = loadSettings();
    const isNarrow = window.innerWidth <= MOBILE_BREAKPOINT_PX;
    this.isSidebarCollapsed = isNarrow ? true : this.settings.sidebarCollapsed;
    this.activeFolderId = this.settings.activeFolderId || 'all';
  }

  public async init(): Promise<void> {
    this.renderShell();
    this.bindEvents();
    this.syncTheme(true);
    this.syncSettingsControls();
    this.syncSidebarVisibility();

    const [loadedDocs, loadedFolders] = await Promise.all([
      loadAllDocuments(),
      loadAllFolders(),
    ]);

    this.folders = sortFolders(loadedFolders);
    const validFolderIds = new Set(this.folders.map((f) => f.id));

    if (
      this.activeFolderId !== 'all' &&
      this.activeFolderId !== 'unfiled' &&
      !validFolderIds.has(this.activeFolderId)
    ) {
      this.activeFolderId = 'all';
    }

    if (loadedDocs.length === 0) {
      const starter = createStarterDocument();
      this.docs = [starter];
      this.activeDocId = starter.id;
      await persistDocument(starter, this.docs);
    } else {
      this.docs = sortDocuments(loadedDocs);
      const preferred = this.docs.find((d) => d.id === this.settings.lastActiveDocId);
      this.activeDocId = preferred ? preferred.id : this.docs[0].id;
    }

    this.settings.lastActiveDocId = this.activeDocId;
    this.settings.activeFolderId = this.activeFolderId;
    saveSettings(this.settings);

    this.renderFolders();
    this.renderDocList();
    this.loadActiveDocumentIntoEditor();
    this.updateSaveStatus('saved');

    // Periodically re-evaluate time-based auto theme and relative timestamps
    this.themeTimer = window.setInterval(() => {
      this.syncTheme(false);
    }, THEME_CHECK_INTERVAL_MS);

    this.timestampTimer = window.setInterval(() => {
      this.renderDocList();
    }, 60_000);
  }

  private getActiveDoc(): DocumentItem | undefined {
    return this.docs.find((d) => d.id === this.activeDocId);
  }

  private getFolderById(folderId: string | null | undefined): FolderItem | undefined {
    if (!folderId) return undefined;
    return this.folders.find((f) => f.id === folderId);
  }

  private renderShell(): void {
    const hourOptions = Array.from({ length: 24 }, (_, hour) => {
      return `<option value="${hour}">${formatHourLabel(hour)}</option>`;
    }).join('');

    this.root.innerHTML = `
      <div class="app-shell" id="app-shell">
        <aside class="sidebar" id="sidebar" aria-label="내 저장소">
          <div class="sidebar-header">
            <div class="sidebar-brand">
              <h1 class="sidebar-title">내 저장소</h1>
              <span class="sidebar-count" id="sidebar-count">0</span>
            </div>
            <button type="button" class="btn-new-doc" id="btn-new-doc" title="새 글 만들기 (Ctrl+N)">
              <span>+ 새 글</span>
            </button>
          </div>

          <div class="sidebar-search">
            <svg class="sidebar-search-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
              <circle cx="7.2" cy="7.2" r="4.6" />
              <path d="m10.7 10.7 2.8 2.8" />
            </svg>
            <input
              type="search"
              id="sidebar-search-input"
              class="sidebar-search-input"
              placeholder="제목·내용 검색"
              autocomplete="off"
              spellcheck="false"
              aria-label="문서 검색"
            />
            <button
              type="button"
              id="btn-clear-search"
              class="sidebar-search-clear"
              aria-label="검색어 지우기"
              title="검색어 지우기"
              hidden
            >×</button>
          </div>

          <section class="folder-section" aria-label="폴더 목록">
            <div class="folder-section-header">
              <span class="folder-section-label">폴더</span>
              <button type="button" class="btn-add-folder" id="btn-new-folder" title="새 폴더 만들기">
                + 폴더
              </button>
            </div>

            <div class="folder-create-row" id="folder-create-row" hidden>
              <input
                type="text"
                id="folder-create-input"
                class="folder-inline-input"
                placeholder="폴더 이름 (예: 기사, 메모)"
                maxlength="32"
                autocomplete="off"
                aria-label="새 폴더 이름"
              />
              <button type="button" class="folder-inline-btn is-primary" id="btn-folder-create-save">추가</button>
              <button type="button" class="folder-inline-btn" id="btn-folder-create-cancel">취소</button>
            </div>

            <div class="folder-list" id="folder-list" role="list"></div>
          </section>

          <div class="sidebar-divider" aria-hidden="true"></div>

          <div class="doc-list" id="doc-list" role="list"></div>

          <div class="sidebar-footer">
            <button type="button" class="btn-vault-backup" id="btn-backup-zip" title="모든 폴더와 문서를 ZIP 파일로 백업">
              <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3.5 5.25A1.75 1.75 0 0 1 5.25 3.5h7.5a1.75 1.75 0 0 1 1.75 1.75v7.5a1.75 1.75 0 0 1-1.75 1.75h-7.5A1.75 1.75 0 0 1 3.5 12.75v-7.5Z"/>
                <path d="M9 3.5v5.25M7.25 7l1.75 1.75L10.75 7"/>
                <path d="M6.5 12h5"/>
              </svg>
              <span>전체 백업 (.zip)</span>
            </button>
          </div>
        </aside>

        <div class="sidebar-scrim" id="sidebar-scrim" aria-hidden="true"></div>

        <main class="workspace">
          <header class="topbar">
            <div class="topbar-left">
              <button
                type="button"
                class="topbar-btn"
                id="btn-toggle-sidebar"
                aria-label="내 저장소 열기/닫기"
                title="목록 숨기기 / 열기 (Ctrl+\\)"
              >
                <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
                  <path d="M3 4.5h12M3 9h12M3 13.5h12" />
                </svg>
                <span class="topbar-btn-label">목록</span>
              </button>

              <div class="save-status" id="save-status" data-state="saved" role="status" aria-live="polite">
                <span class="save-status-dot" aria-hidden="true"></span>
                <span id="save-status-text">자동저장됨</span>
              </div>

              <div class="popover-anchor topbar-folder-anchor">
                <button
                  type="button"
                  class="topbar-folder-pill"
                  id="btn-doc-folder"
                  aria-haspopup="true"
                  aria-expanded="false"
                  title="현재 문서의 폴더 지정 / 이동"
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M2.2 4.8A1.3 1.3 0 0 1 3.5 3.5h2.8l1.3 1.4h4.9a1.3 1.3 0 0 1 1.3 1.3v5.2a1.3 1.3 0 0 1-1.3 1.3h-9A1.3 1.3 0 0 1 2.2 11.4V4.8Z"/>
                  </svg>
                  <span class="topbar-folder-name" id="doc-folder-name">미분류</span>
                  <svg class="topbar-folder-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M3.2 4.8 6 7.4l2.8-2.6" />
                  </svg>
                </button>
                <div class="popover popover-folder" id="folder-popover" role="menu" hidden></div>
              </div>
            </div>

            <div class="topbar-right">
              <div class="theme-switcher" role="group" aria-label="테마 선택">
                <button type="button" class="theme-option" data-theme-mode="auto">자동</button>
                <button type="button" class="theme-option" data-theme-mode="day">웜 스톤</button>
                <button type="button" class="theme-option" data-theme-mode="night">소프트 차콜</button>
              </div>

              <span class="topbar-divider" aria-hidden="true"></span>

              <button type="button" class="topbar-btn" id="btn-open-file" title="로컬 .txt / .md 파일 열기">
                <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h3.2l1.6 1.8h5.2a1.5 1.5 0 0 1 1.5 1.5v6.2a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5V5.5Z"/>
                </svg>
                <span class="topbar-btn-label">열기</span>
              </button>

              <div class="popover-anchor">
                <button
                  type="button"
                  class="topbar-btn"
                  id="btn-export"
                  aria-haspopup="true"
                  aria-expanded="false"
                  title="문서 내보내기 / 저장 (Ctrl+S)"
                >
                  <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M9 3v8.5M5.75 8.25 9 11.5l3.25-3.25M3.5 13.75v.75A1 1 0 0 0 4.5 15.5h9a1 1 0 0 0 1-1v-.75"/>
                  </svg>
                  <span class="topbar-btn-label">내보내기</span>
                </button>

                <div class="popover popover-export" id="export-popover" role="menu" hidden>
                  <button type="button" class="popover-action" data-export-format="txt" role="menuitem">
                    <span>텍스트 파일로 저장</span>
                    <span class="popover-action-ext">.txt</span>
                  </button>
                  <button type="button" class="popover-action" data-export-format="md" role="menuitem">
                    <span>마크다운으로 저장</span>
                    <span class="popover-action-ext">.md</span>
                  </button>
                  <div class="popover-divider" aria-hidden="true"></div>
                  <button type="button" class="popover-action" data-export-action="zip" role="menuitem">
                    <span>전체 저장소 백업</span>
                    <span class="popover-action-ext">.zip</span>
                  </button>
                </div>
              </div>

              <div class="popover-anchor">
                <button
                  type="button"
                  class="topbar-btn"
                  id="btn-settings"
                  aria-haspopup="true"
                  aria-expanded="false"
                  aria-label="글자 크기 및 테마 시간 설정"
                  title="글자 크기 및 자동 테마 시간 설정"
                >
                  <span>Aa</span>
                </button>

                <div class="popover" id="settings-popover" role="dialog" aria-label="편집기 설정" hidden>
                  <div class="popover-section">
                    <span class="popover-label">본문 글자 크기</span>
                    <div class="font-size-control">
                      <button type="button" class="font-step-btn" id="btn-font-dec" aria-label="글자 작게">A-</button>
                      <span class="font-size-value" id="font-size-value">19px</span>
                      <button type="button" class="font-step-btn" id="btn-font-inc" aria-label="글자 크게">A+</button>
                    </div>
                  </div>

                  <div class="popover-section">
                    <span class="popover-label">자동 테마 전환 시간</span>
                    <div class="schedule-row">
                      <label for="select-day-start">웜 스톤 시작</label>
                      <select id="select-day-start" class="schedule-select">${hourOptions}</select>
                    </div>
                    <div class="schedule-row">
                      <label for="select-night-start">소프트 차콜 시작</label>
                      <select id="select-night-start" class="schedule-select">${hourOptions}</select>
                    </div>
                    <span class="schedule-hint" id="schedule-hint"></span>
                  </div>
                </div>
              </div>
            </div>
          </header>

          <div class="editor-scroll" id="editor-scroll">
            <div class="editor-column">
              <div class="editor-file-pill" id="editor-file-pill" hidden></div>
              <input
                type="text"
                id="editor-title"
                class="editor-title"
                placeholder="제목 없는 글"
                autocomplete="off"
                spellcheck="false"
                aria-label="문서 제목"
              />
              <textarea
                id="editor-body"
                class="editor-body"
                placeholder="여기에 조용히 글을 써 내려가세요…"
                spellcheck="false"
                aria-label="문서 본문"
              ></textarea>
            </div>
          </div>

          <footer class="editor-footer">
            <div class="editor-footer-inner">
              <span class="char-count" id="char-count">공백 포함 0자 · 공백 제외 0자</span>
              <span class="footer-hint" id="footer-hint">여백 · Calm Writer v1.1</span>
            </div>
          </footer>
        </main>

        <div class="toast" id="toast" role="status" aria-live="polite"></div>
        <div class="drop-overlay" id="drop-overlay" hidden>여기에 .txt 또는 .md 파일을 놓아 열기</div>
      </div>
    `;

    this.shellEl = this.query('#app-shell');
    this.searchInputEl = this.query('#sidebar-search-input');
    this.clearSearchBtn = this.query('#btn-clear-search');
    this.folderListEl = this.query('#folder-list');
    this.folderCreateRowEl = this.query('#folder-create-row');
    this.folderCreateInputEl = this.query('#folder-create-input');
    this.docListEl = this.query('#doc-list');
    this.docCountEl = this.query('#sidebar-count');
    this.titleInputEl = this.query('#editor-title');
    this.bodyTextareaEl = this.query('#editor-body');
    this.filePillEl = this.query('#editor-file-pill');
    this.charCountEl = this.query('#char-count');
    this.saveStatusEl = this.query('#save-status');
    this.saveStatusTextEl = this.query('#save-status-text');
    this.sidebarToggleBtn = this.query('#btn-toggle-sidebar');
    this.docFolderBtn = this.query('#btn-doc-folder');
    this.docFolderNameEl = this.query('#doc-folder-name');
    this.folderPopoverEl = this.query('#folder-popover');
    this.themeOptionBtns = Array.from(
      this.root.querySelectorAll<HTMLButtonElement>('[data-theme-mode]')
    );
    this.exportBtn = this.query('#btn-export');
    this.exportPopover = this.query('#export-popover');
    this.settingsBtn = this.query('#btn-settings');
    this.settingsPopover = this.query('#settings-popover');
    this.fontDecBtn = this.query('#btn-font-dec');
    this.fontIncBtn = this.query('#btn-font-inc');
    this.fontValueEl = this.query('#font-size-value');
    this.dayStartSelect = this.query('#select-day-start');
    this.nightStartSelect = this.query('#select-night-start');
    this.scheduleHintEl = this.query('#schedule-hint');
    this.toastEl = this.query('#toast');
    this.dropOverlayEl = this.query('#drop-overlay');
  }

  private query<T extends HTMLElement>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) {
      throw new Error(`Missing required element: ${selector}`);
    }
    return el;
  }

  private bindEvents(): void {
    // New document
    this.query('#btn-new-doc').addEventListener('click', () => {
      void this.createAndSelectNewDocument();
    });

    // Quick search
    this.searchInputEl.addEventListener('input', () => {
      this.searchQuery = this.searchInputEl.value;
      this.clearSearchBtn.hidden = this.searchQuery.length === 0;
      this.renderDocList();
    });

    this.clearSearchBtn.addEventListener('click', () => {
      this.clearSearch();
      this.searchInputEl.focus();
    });

    // Folder creation inline UI
    this.query('#btn-new-folder').addEventListener('click', () => {
      this.openFolderCreator();
    });

    this.query('#btn-folder-create-save').addEventListener('click', () => {
      void this.commitCreateFolder();
    });

    this.query('#btn-folder-create-cancel').addEventListener('click', () => {
      this.closeFolderCreator();
    });

    this.folderCreateInputEl.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void this.commitCreateFolder();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.closeFolderCreator();
      }
    });

    // Full Vault ZIP backup button in sidebar footer
    this.query('#btn-backup-zip').addEventListener('click', () => {
      this.closeAllPopovers();
      void this.handleVaultBackupZip();
    });

    // Sidebar toggle / scrim close
    this.sidebarToggleBtn.addEventListener('click', () => {
      this.toggleSidebar();
    });
    this.query('#sidebar-scrim').addEventListener('click', () => {
      this.setSidebarCollapsed(true);
    });

    // Top bar 1-tap document folder popover
    this.docFolderBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const willOpen = this.folderPopoverEl.hidden;
      this.closeAllPopovers();
      if (willOpen) {
        this.renderDocFolderPopover();
        this.folderPopoverEl.hidden = false;
        this.docFolderBtn.setAttribute('aria-expanded', 'true');
        this.docFolderBtn.classList.add('is-active');
      }
    });

    this.folderPopoverEl.addEventListener('click', (event) => {
      event.stopPropagation();
    });

    // Theme mode switcher
    for (const btn of this.themeOptionBtns) {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.themeMode as ThemeMode;
        if (mode === 'auto' || mode === 'day' || mode === 'night') {
          this.settings.themeMode = mode;
          saveSettings(this.settings);
          this.syncTheme(true);
        }
      });
    }

    // File open
    this.query('#btn-open-file').addEventListener('click', () => {
      this.closeAllPopovers();
      void this.handleOpenFile();
    });

    // Export popover
    this.exportBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const willOpen = this.exportPopover.hidden;
      this.closeAllPopovers();
      if (willOpen) {
        this.exportPopover.hidden = false;
        this.exportBtn.setAttribute('aria-expanded', 'true');
        this.exportBtn.classList.add('is-active');
      }
    });

    this.exportPopover.addEventListener('click', (event) => {
      const zipBtn = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-export-action="zip"]');
      if (zipBtn) {
        this.closeAllPopovers();
        void this.handleVaultBackupZip();
        return;
      }
      const target = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-export-format]');
      if (!target) return;
      const format = target.dataset.exportFormat as ExportFormat;
      this.closeAllPopovers();
      void this.handleExport(format);
    });

    // Settings popover
    this.settingsBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const willOpen = this.settingsPopover.hidden;
      this.closeAllPopovers();
      if (willOpen) {
        this.settingsPopover.hidden = false;
        this.settingsBtn.setAttribute('aria-expanded', 'true');
        this.settingsBtn.classList.add('is-active');
      }
    });

    this.settingsPopover.addEventListener('click', (event) => {
      event.stopPropagation();
    });

    this.fontDecBtn.addEventListener('click', () => this.adjustFontSize(-1));
    this.fontIncBtn.addEventListener('click', () => this.adjustFontSize(1));

    this.dayStartSelect.addEventListener('change', () => {
      this.settings.dayStartHour = Number(this.dayStartSelect.value);
      saveSettings(this.settings);
      this.syncSettingsControls();
      this.syncTheme(true);
    });

    this.nightStartSelect.addEventListener('change', () => {
      this.settings.nightStartHour = Number(this.nightStartSelect.value);
      saveSettings(this.settings);
      this.syncSettingsControls();
      this.syncTheme(true);
    });

    // Close popovers on outside click
    document.addEventListener('click', () => {
      this.closeAllPopovers();
    });

    // Editor typing & autosave
    this.titleInputEl.addEventListener('input', () => {
      this.handleEditorEdit();
    });

    this.titleInputEl.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.bodyTextareaEl.focus();
      }
    });

    this.bodyTextareaEl.addEventListener('input', () => {
      this.resizeTextarea();
      this.handleEditorEdit();
    });

    // Clicking empty breathing space below textarea focuses end of text
    this.query('#editor-scroll').addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target === this.titleInputEl || target === this.bodyTextareaEl || target.closest('.editor-file-pill')) {
        return;
      }
      this.bodyTextareaEl.focus();
    });

    // Global keyboard shortcuts
    window.addEventListener('keydown', (event) => {
      const mod = event.ctrlKey || event.metaKey;

      if (event.key === 'Escape') {
        this.closeAllPopovers();
        if (this.isCreatingFolder) {
          this.closeFolderCreator();
        }
        if (this.pendingDeleteId || this.pendingDeleteFolderId || this.renamingFolderId) {
          this.pendingDeleteId = null;
          this.pendingDeleteFolderId = null;
          this.renamingFolderId = null;
          this.renderFolders();
          this.renderDocList();
        }
        return;
      }

      if (!mod) return;

      if (event.key === '\\' || event.code === 'Backslash') {
        event.preventDefault();
        this.toggleSidebar();
      } else if (event.key.toLowerCase() === 'n') {
        event.preventDefault();
        void this.createAndSelectNewDocument();
      } else if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        void this.handleQuickSave();
      }
    });

    // Flush pending autosave & re-evaluate theme when app visibility changes
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        void this.flushPendingSave();
      } else {
        this.syncTheme(false);
      }
    });

    window.addEventListener('pagehide', () => {
      void this.flushPendingSave();
    });

    window.addEventListener('beforeunload', () => {
      void this.flushPendingSave();
    });

    window.addEventListener('resize', () => {
      this.resizeTextarea();
    });

    // Drag-and-drop .txt / .md support
    window.addEventListener('dragenter', (event) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      this.dragCounter += 1;
      this.dropOverlayEl.hidden = false;
    });

    window.addEventListener('dragover', (event) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
    });

    window.addEventListener('dragleave', () => {
      this.dragCounter = Math.max(0, this.dragCounter - 1);
      if (this.dragCounter === 0) {
        this.dropOverlayEl.hidden = true;
      }
    });

    window.addEventListener('drop', (event) => {
      event.preventDefault();
      this.dragCounter = 0;
      this.dropOverlayEl.hidden = true;
      const file = event.dataTransfer?.files?.[0];
      if (!file) return;
      if (!/\.(txt|md|markdown)$/i.test(file.name) && !file.type.startsWith('text/')) {
        this.showToast('.txt 또는 .md 파일만 열 수 있습니다');
        return;
      }
      void this.openDroppedFile(file);
    });
  }

  private closeAllPopovers(): void {
    this.exportPopover.hidden = true;
    this.exportBtn.setAttribute('aria-expanded', 'false');
    this.exportBtn.classList.remove('is-active');

    this.settingsPopover.hidden = true;
    this.settingsBtn.setAttribute('aria-expanded', 'false');
    this.settingsBtn.classList.remove('is-active');

    this.folderPopoverEl.hidden = true;
    this.docFolderBtn.setAttribute('aria-expanded', 'false');
    this.docFolderBtn.classList.remove('is-active');
  }

  private clearSearch(): void {
    this.searchQuery = '';
    this.searchInputEl.value = '';
    this.clearSearchBtn.hidden = true;
    this.renderDocList();
  }

  private openFolderCreator(): void {
    this.isCreatingFolder = true;
    this.renamingFolderId = null;
    this.pendingDeleteFolderId = null;
    this.folderCreateRowEl.hidden = false;
    this.folderCreateInputEl.value = '';
    this.renderFolders();
    this.folderCreateInputEl.focus();
  }

  private closeFolderCreator(): void {
    this.isCreatingFolder = false;
    this.folderCreateRowEl.hidden = true;
    this.folderCreateInputEl.value = '';
  }

  private async commitCreateFolder(): Promise<void> {
    const rawName = this.folderCreateInputEl.value.trim();
    if (!rawName) {
      this.closeFolderCreator();
      return;
    }

    const duplicate = this.folders.find(
      (f) => f.name.toLowerCase() === rawName.toLowerCase()
    );
    if (duplicate) {
      this.showToast(`'${duplicate.name}' 폴더가 이미 있습니다`);
      this.folderCreateInputEl.select();
      return;
    }

    const folder = createFolderItem(rawName);
    if (!folder) return;

    this.folders = sortFolders([...this.folders, folder]);
    await persistFolder(folder, this.folders);

    this.closeFolderCreator();
    this.renderFolders();
    this.updateActiveDocFolderPill();
    this.showToast(`'${folder.name}' 폴더를 만들었습니다`);
  }

  private async commitRenameFolder(folderId: string, nextName: string): Promise<void> {
    const trimmed = nextName.trim();
    if (!trimmed) {
      this.renamingFolderId = null;
      this.renderFolders();
      return;
    }

    const duplicate = this.folders.find(
      (f) => f.id !== folderId && f.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      this.showToast(`'${duplicate.name}' 폴더가 이미 있습니다`);
      return;
    }

    this.folders = renameFolderInList(this.folders, folderId, trimmed);
    const updated = this.folders.find((f) => f.id === folderId);
    this.renamingFolderId = null;

    if (updated) {
      await persistFolder(updated, this.folders);
    }

    this.renderFolders();
    this.renderDocList();
    this.updateActiveDocFolderPill();
    this.showToast(`폴더 이름을 '${trimmed}'(으)로 변경했습니다`);
  }

  private async confirmDeleteFolder(folderId: string): Promise<void> {
    const targetFolder = this.getFolderById(folderId);
    const { folders, docs, movedCount } = deleteFolderSafely(this.folders, this.docs, folderId);

    this.folders = folders;
    this.docs = docs;
    this.pendingDeleteFolderId = null;

    if (this.activeFolderId === folderId) {
      this.activeFolderId = 'all';
      this.settings.activeFolderId = 'all';
      saveSettings(this.settings);
    }

    await removeFolder(folderId, this.folders);
    if (movedCount > 0) {
      await persistAllDocuments(this.docs);
    }

    this.renderFolders();
    this.renderDocList();
    this.updateActiveDocFolderPill();

    const name = targetFolder?.name ?? '폴더';
    if (movedCount > 0) {
      this.showToast(`'${name}' 삭제됨 · 문서 ${movedCount}건을 미분류로 이동했습니다`);
    } else {
      this.showToast(`'${name}' 폴더를 삭제했습니다`);
    }
  }

  private selectFolderFilter(filter: FolderFilter): void {
    this.activeFolderId = filter;
    this.pendingDeleteFolderId = null;
    this.renamingFolderId = null;
    this.settings.activeFolderId = filter;
    saveSettings(this.settings);
    this.renderFolders();
    this.renderDocList();
  }

  private async assignDocumentFolder(docId: string, folderId: string | null): Promise<void> {
    await this.flushPendingSave();
    const doc = this.docs.find((d) => d.id === docId);
    if (!doc) return;

    const prevFolderId = doc.folderId ?? null;
    if (prevFolderId === folderId) return;

    this.docs = moveDocumentToFolder(this.docs, docId, folderId);
    const updatedDoc = this.docs.find((d) => d.id === docId);
    if (updatedDoc) {
      await persistDocument(updatedDoc, this.docs);
    }

    this.renderFolders();
    this.renderDocList();
    this.updateActiveDocFolderPill();

    const folderName = folderId ? this.getFolderById(folderId)?.name || '폴더' : '미분류';
    this.showToast(`'${folderName}'(으)로 이동했습니다`);
  }

  private async handleTogglePin(docId: string): Promise<void> {
    await this.flushPendingSave();
    this.docs = toggleDocumentPin(this.docs, docId);
    const updatedDoc = this.docs.find((d) => d.id === docId);
    if (updatedDoc) {
      await persistDocument(updatedDoc, this.docs);
      this.showToast(updatedDoc.pinned ? '상단에 고정했습니다' : '고정을 해제했습니다');
    }
    this.renderDocList();
  }

  private syncTheme(forceApply: boolean): void {
    const nextResolved = resolveTheme(
      this.settings.themeMode,
      this.settings.dayStartHour,
      this.settings.nightStartHour,
      new Date()
    );

    if (forceApply || nextResolved !== this.resolvedTheme) {
      this.resolvedTheme = nextResolved;
      applyThemeToDocument(nextResolved, this.settings.fontSize);
    }

    for (const btn of this.themeOptionBtns) {
      const selected = btn.dataset.themeMode === this.settings.themeMode;
      btn.classList.toggle('is-selected', selected);
      btn.setAttribute('aria-pressed', String(selected));
    }
  }

  private syncSettingsControls(): void {
    this.fontValueEl.textContent = `${this.settings.fontSize}px`;
    this.fontDecBtn.disabled = this.settings.fontSize <= FONT_SIZE_MIN;
    this.fontIncBtn.disabled = this.settings.fontSize >= FONT_SIZE_MAX;
    this.dayStartSelect.value = String(this.settings.dayStartHour);
    this.nightStartSelect.value = String(this.settings.nightStartHour);

    const dayLabel = formatHourLabel(this.settings.dayStartHour);
    const nightLabel = formatHourLabel(this.settings.nightStartHour);
    this.scheduleHintEl.textContent = `${dayLabel}–${nightLabel} 웜 스톤 · ${nightLabel}–${dayLabel} 소프트 차콜`;
  }

  private adjustFontSize(delta: number): void {
    const nextSize = clampFontSize(this.settings.fontSize + delta);
    if (nextSize === this.settings.fontSize) return;
    this.settings.fontSize = nextSize;
    saveSettings(this.settings);
    applyThemeToDocument(this.resolvedTheme, nextSize);
    this.syncSettingsControls();
    this.resizeTextarea();
  }

  private toggleSidebar(): void {
    this.setSidebarCollapsed(!this.isSidebarCollapsed);
  }

  private setSidebarCollapsed(collapsed: boolean): void {
    this.isSidebarCollapsed = collapsed;
    // Persist sidebar preference for desktop widths
    if (window.innerWidth > MOBILE_BREAKPOINT_PX) {
      this.settings.sidebarCollapsed = collapsed;
      saveSettings(this.settings);
    }
    this.syncSidebarVisibility();
  }

  private syncSidebarVisibility(): void {
    this.shellEl.classList.toggle('sidebar-collapsed', this.isSidebarCollapsed);
    this.sidebarToggleBtn.setAttribute('aria-expanded', String(!this.isSidebarCollapsed));
    this.sidebarToggleBtn.classList.toggle('is-active', !this.isSidebarCollapsed);
  }

  private loadActiveDocumentIntoEditor(): void {
    const doc = this.getActiveDoc();
    if (!doc) return;

    this.titleInputEl.value = doc.title;
    this.bodyTextareaEl.value = doc.content;
    this.updateCharCount(doc.content);
    this.updateFilePill(doc);
    this.updateActiveDocFolderPill();
    this.resizeTextarea();

    // Reset scroll to top gently when switching documents
    const scroller = this.query('#editor-scroll');
    scroller.scrollTop = 0;
  }

  private updateActiveDocFolderPill(): void {
    const doc = this.getActiveDoc();
    const folder = this.getFolderById(doc?.folderId);
    if (folder) {
      this.docFolderNameEl.textContent = folder.name;
      this.docFolderBtn.classList.add('has-folder');
    } else {
      this.docFolderNameEl.textContent = '미분류';
      this.docFolderBtn.classList.remove('has-folder');
    }
  }

  private renderDocFolderPopover(): void {
    const doc = this.getActiveDoc();
    const currentFolderId = doc?.folderId ?? null;
    const fragment = document.createDocumentFragment();

    const makeOption = (label: string, folderId: string | null) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'popover-action';
      btn.setAttribute('role', 'menuitem');
      const isSelected = currentFolderId === folderId;
      if (isSelected) {
        btn.classList.add('is-selected');
      }

      const nameSpan = document.createElement('span');
      nameSpan.className = 'popover-folder-label';
      nameSpan.textContent = label;

      const markSpan = document.createElement('span');
      markSpan.className = 'popover-action-ext';
      markSpan.textContent = isSelected ? '✓' : '';

      btn.append(nameSpan, markSpan);
      btn.addEventListener('click', () => {
        this.closeAllPopovers();
        if (doc) {
          void this.assignDocumentFolder(doc.id, folderId);
        }
      });
      return btn;
    };

    fragment.append(makeOption('미분류', null));

    for (const folder of this.folders) {
      fragment.append(makeOption(folder.name, folder.id));
    }

    const divider = document.createElement('div');
    divider.className = 'popover-divider';
    divider.setAttribute('aria-hidden', 'true');
    fragment.append(divider);

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'popover-action popover-action-muted';
    addBtn.setAttribute('role', 'menuitem');
    addBtn.textContent = '+ 새 폴더 만들기';
    addBtn.addEventListener('click', () => {
      this.closeAllPopovers();
      if (this.isSidebarCollapsed) {
        this.setSidebarCollapsed(false);
      }
      this.openFolderCreator();
    });
    fragment.append(addBtn);

    this.folderPopoverEl.replaceChildren(fragment);
  }

  private updateFilePill(doc: DocumentItem): void {
    if (doc.filePath) {
      const { basename } = parseFilename(doc.filePath);
      this.filePillEl.textContent = `연결된 파일 · ${basename}`;
      this.filePillEl.title = doc.filePath;
      this.filePillEl.hidden = false;
    } else {
      this.filePillEl.hidden = true;
      this.filePillEl.textContent = '';
      this.filePillEl.title = '';
    }
  }

  private resizeTextarea(): void {
    const textarea = this.bodyTextareaEl;
    const scroller = this.query('#editor-scroll');
    const prevScrollTop = scroller.scrollTop;
    textarea.style.height = 'auto';
    const minHeight = Math.max(320, Math.floor(window.innerHeight * 0.52));
    textarea.style.height = `${Math.max(minHeight, textarea.scrollHeight)}px`;
    scroller.scrollTop = prevScrollTop;
  }

  private updateCharCount(content: string): void {
    this.charCountEl.textContent = formatCharacterCount(content);
  }

  private updateSaveStatus(state: SaveStatus): void {
    this.saveStatusEl.dataset.state = state;
    const activeDoc = this.getActiveDoc();

    if (state === 'saving') {
      this.saveStatusTextEl.textContent = '저장 중…';
    } else if (state === 'error') {
      this.saveStatusTextEl.textContent = '저장 확인 필요';
    } else if (activeDoc?.filePath && isTauriRuntime()) {
      this.saveStatusTextEl.textContent = '파일에 자동저장됨';
    } else {
      this.saveStatusTextEl.textContent = '자동저장됨';
    }
  }

  private handleEditorEdit(): void {
    const doc = this.getActiveDoc();
    if (!doc) return;

    doc.title = this.titleInputEl.value;
    doc.content = this.bodyTextareaEl.value;
    doc.updatedAt = Date.now();

    this.updateCharCount(doc.content);
    this.docs = sortDocuments(this.docs);
    this.renderDocList();

    this.dirtyDocId = doc.id;
    this.updateSaveStatus('saving');

    if (this.autosaveTimer !== null) {
      window.clearTimeout(this.autosaveTimer);
    }

    this.autosaveTimer = window.setTimeout(() => {
      this.autosaveTimer = null;
      void this.flushPendingSave();
    }, AUTOSAVE_DELAY_MS);
  }

  private async flushPendingSave(): Promise<void> {
    if (this.autosaveTimer !== null) {
      window.clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }

    const docId = this.dirtyDocId;
    if (!docId) return;

    const doc = this.docs.find((d) => d.id === docId);
    this.dirtyDocId = null;
    if (!doc) return;

    try {
      await persistDocument(doc, this.docs);
      if (doc.filePath && isTauriRuntime()) {
        await saveLinkedLocalFile(doc.filePath, doc.content);
      }
      if (!this.dirtyDocId) {
        this.updateSaveStatus('saved');
      }
    } catch {
      this.updateSaveStatus('error');
    }
  }

  private async selectDocument(docId: string): Promise<void> {
    if (docId === this.activeDocId) {
      if (window.innerWidth <= MOBILE_BREAKPOINT_PX) {
        this.setSidebarCollapsed(true);
      }
      return;
    }

    await this.flushPendingSave();
    this.pendingDeleteId = null;
    this.activeDocId = docId;
    this.settings.lastActiveDocId = docId;
    saveSettings(this.settings);

    this.renderDocList();
    this.loadActiveDocumentIntoEditor();
    this.updateSaveStatus('saved');

    if (window.innerWidth <= MOBILE_BREAKPOINT_PX) {
      this.setSidebarCollapsed(true);
    }
  }

  private async createAndSelectNewDocument(): Promise<void> {
    await this.flushPendingSave();
    this.pendingDeleteId = null;

    if (this.searchQuery.trim()) {
      this.searchQuery = '';
      this.searchInputEl.value = '';
      this.clearSearchBtn.hidden = true;
    }

    const targetFolderId =
      this.activeFolderId !== 'all' && this.activeFolderId !== 'unfiled'
        ? this.activeFolderId
        : null;

    const newDoc = createBlankDocument(targetFolderId);
    this.docs = sortDocuments([newDoc, ...this.docs]);
    this.activeDocId = newDoc.id;
    this.settings.lastActiveDocId = newDoc.id;
    saveSettings(this.settings);

    await persistDocument(newDoc, this.docs);

    this.renderFolders();
    this.renderDocList();
    this.loadActiveDocumentIntoEditor();
    this.updateSaveStatus('saved');

    if (window.innerWidth <= MOBILE_BREAKPOINT_PX) {
      this.setSidebarCollapsed(true);
    }

    this.titleInputEl.focus();
  }

  private async deleteDocument(docId: string): Promise<void> {
    if (this.dirtyDocId === docId) {
      this.dirtyDocId = null;
      if (this.autosaveTimer !== null) {
        window.clearTimeout(this.autosaveTimer);
        this.autosaveTimer = null;
      }
    }

    this.pendingDeleteId = null;
    const remaining = this.docs.filter((d) => d.id !== docId);

    if (remaining.length === 0) {
      const fresh = createBlankDocument(null);
      this.docs = [fresh];
      this.activeDocId = fresh.id;
      await removeDocument(docId, this.docs);
      await persistDocument(fresh, this.docs);
    } else {
      this.docs = sortDocuments(remaining);
      if (this.activeDocId === docId) {
        const visibleAfterDelete = filterDocuments(
          this.docs,
          this.activeFolderId,
          this.searchQuery
        );
        this.activeDocId = visibleAfterDelete[0]?.id ?? this.docs[0].id;
      }
      await removeDocument(docId, this.docs);
    }

    this.settings.lastActiveDocId = this.activeDocId;
    saveSettings(this.settings);

    this.renderFolders();
    this.renderDocList();
    this.loadActiveDocumentIntoEditor();
    this.updateSaveStatus('saved');
    this.showToast('문서를 삭제했습니다');
  }

  private renderFolders(): void {
    const counts = countDocumentsByFolder(this.docs, this.folders);
    const fragment = document.createDocumentFragment();

    // 1. Default '전체' (All documents)
    fragment.append(this.buildVirtualFolderRow('all', '전체', counts.all));

    // 2. Custom user folders
    for (const folder of this.folders) {
      const rowEl = document.createElement('div');
      rowEl.className = 'folder-item';
      rowEl.setAttribute('role', 'listitem');
      if (this.activeFolderId === folder.id) {
        rowEl.classList.add('is-active');
      }

      if (this.pendingDeleteFolderId === folder.id) {
        const confirmBox = document.createElement('div');
        confirmBox.className = 'doc-item-confirm folder-confirm';

        const prompt = document.createElement('div');
        prompt.className = 'doc-item-confirm-text';
        const count = counts.byFolder[folder.id] ?? 0;
        prompt.textContent =
          count > 0
            ? `'${folder.name}' 폴더를 삭제할까요? 문서 ${count}건은 삭제되지 않고 미분류로 이동합니다.`
            : `'${folder.name}' 폴더를 삭제할까요?`;

        const actions = document.createElement('div');
        actions.className = 'doc-item-confirm-actions';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn-confirm-cancel';
        cancelBtn.textContent = '취소';
        cancelBtn.addEventListener('click', () => {
          this.pendingDeleteFolderId = null;
          this.renderFolders();
        });

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'btn-confirm-delete';
        deleteBtn.textContent = '폴더 삭제';
        deleteBtn.addEventListener('click', () => {
          void this.confirmDeleteFolder(folder.id);
        });

        actions.append(cancelBtn, deleteBtn);
        confirmBox.append(prompt, actions);
        rowEl.append(confirmBox);
        fragment.append(rowEl);
        continue;
      }

      if (this.renamingFolderId === folder.id) {
        const renameRow = document.createElement('div');
        renameRow.className = 'folder-rename-row';

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'folder-inline-input';
        input.value = folder.name;
        input.maxLength = 32;
        input.setAttribute('aria-label', `${folder.name} 폴더 이름 변경`);

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'folder-inline-btn is-primary';
        saveBtn.textContent = '저장';
        saveBtn.addEventListener('click', () => {
          void this.commitRenameFolder(folder.id, input.value);
        });

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'folder-inline-btn';
        cancelBtn.textContent = '취소';
        cancelBtn.addEventListener('click', () => {
          this.renamingFolderId = null;
          this.renderFolders();
        });

        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            void this.commitRenameFolder(folder.id, input.value);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            this.renamingFolderId = null;
            this.renderFolders();
          }
        });

        renameRow.append(input, saveBtn, cancelBtn);
        rowEl.append(renameRow);
        fragment.append(rowEl);

        queueMicrotask(() => {
          input.focus();
          input.select();
        });
        continue;
      }

      const selectBtn = document.createElement('button');
      selectBtn.type = 'button';
      selectBtn.className = 'folder-item-btn';
      selectBtn.addEventListener('click', () => {
        this.selectFolderFilter(folder.id);
      });

      selectBtn.innerHTML = `
        <svg class="folder-item-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M2.2 4.8A1.3 1.3 0 0 1 3.5 3.5h2.8l1.3 1.4h4.9a1.3 1.3 0 0 1 1.3 1.3v5.2a1.3 1.3 0 0 1-1.3 1.3h-9A1.3 1.3 0 0 1 2.2 11.4V4.8Z"/>
        </svg>
      `;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'folder-item-name';
      nameSpan.textContent = folder.name;

      const countSpan = document.createElement('span');
      countSpan.className = 'folder-item-count';
      countSpan.textContent = String(counts.byFolder[folder.id] ?? 0);

      selectBtn.append(nameSpan, countSpan);

      const actions = document.createElement('div');
      actions.className = 'folder-item-actions';

      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'folder-action-btn';
      renameBtn.setAttribute('aria-label', `${folder.name} 폴더 이름 변경`);
      renameBtn.title = '이름 변경';
      renameBtn.innerHTML = `
        <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M8.8 2.8 11.2 5.2 4.9 11.5H2.5V9.1L8.8 2.8Z"/>
        </svg>
      `;
      renameBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        this.isCreatingFolder = false;
        this.folderCreateRowEl.hidden = true;
        this.pendingDeleteFolderId = null;
        this.renamingFolderId = folder.id;
        this.renderFolders();
      });

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'folder-action-btn is-danger';
      deleteBtn.setAttribute('aria-label', `${folder.name} 폴더 삭제`);
      deleteBtn.title = '폴더 삭제';
      deleteBtn.textContent = '×';
      deleteBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        this.renamingFolderId = null;
        this.pendingDeleteFolderId = folder.id;
        this.renderFolders();
      });

      actions.append(renameBtn, deleteBtn);
      rowEl.append(selectBtn, actions);
      fragment.append(rowEl);
    }

    // 3. '미분류' virtual view when custom folders exist
    if (this.folders.length > 0) {
      fragment.append(this.buildVirtualFolderRow('unfiled', '미분류', counts.unfiled));
    }

    this.folderListEl.replaceChildren(fragment);
  }

  private buildVirtualFolderRow(filter: 'all' | 'unfiled', label: string, count: number): HTMLElement {
    const rowEl = document.createElement('div');
    rowEl.className = 'folder-item is-virtual';
    rowEl.setAttribute('role', 'listitem');
    if (this.activeFolderId === filter) {
      rowEl.classList.add('is-active');
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'folder-item-btn';
    btn.addEventListener('click', () => {
      this.selectFolderFilter(filter);
    });

    btn.innerHTML =
      filter === 'all'
        ? `<svg class="folder-item-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="2.5" y="2.8" width="11" height="10.4" rx="1.8"/>
            <path d="M5.2 6h5.6M5.2 8.4h5.6M5.2 10.8h3.4"/>
          </svg>`
        : `<svg class="folder-item-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M2.5 5.2h11v6.2a1.4 1.4 0 0 1-1.4 1.4H3.9a1.4 1.4 0 0 1-1.4-1.4V5.2Z"/>
            <path d="M2.5 5.2 4 3.2h8l1.5 2"/>
          </svg>`;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'folder-item-name';
    nameSpan.textContent = label;

    const countSpan = document.createElement('span');
    countSpan.className = 'folder-item-count';
    countSpan.textContent = String(count);

    btn.append(nameSpan, countSpan);
    rowEl.append(btn);
    return rowEl;
  }

  private renderDocList(): void {
    this.docCountEl.textContent = String(this.docs.length);
    const visibleDocs = filterDocuments(this.docs, this.activeFolderId, this.searchQuery);
    const fragment = document.createDocumentFragment();
    const now = Date.now();

    if (visibleDocs.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'doc-list-empty';

      const msgEl = document.createElement('p');
      msgEl.className = 'doc-list-empty-text';

      if (this.searchQuery.trim()) {
        msgEl.textContent = '검색 결과가 없습니다.';
        emptyEl.append(msgEl);

        if (this.activeFolderId !== 'all') {
          const allMatches = filterDocuments(this.docs, 'all', this.searchQuery);
          if (allMatches.length > 0) {
            const allBtn = document.createElement('button');
            allBtn.type = 'button';
            allBtn.className = 'doc-list-empty-btn';
            allBtn.textContent = `전체에서 ${allMatches.length}건 보기`;
            allBtn.addEventListener('click', () => {
              this.selectFolderFilter('all');
            });
            emptyEl.append(allBtn);
          }
        }

        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'doc-list-empty-btn';
        clearBtn.textContent = '검색어 지우기';
        clearBtn.addEventListener('click', () => {
          this.clearSearch();
        });
        emptyEl.append(clearBtn);
      } else {
        msgEl.textContent = '이 폴더에 아직 문서가 없습니다.';
        emptyEl.append(msgEl);

        const newBtn = document.createElement('button');
        newBtn.type = 'button';
        newBtn.className = 'doc-list-empty-btn';
        newBtn.textContent = '+ 새 글 쓰기';
        newBtn.addEventListener('click', () => {
          void this.createAndSelectNewDocument();
        });
        emptyEl.append(newBtn);
      }

      fragment.append(emptyEl);
      this.docListEl.replaceChildren(fragment);
      return;
    }

    for (const doc of visibleDocs) {
      const itemEl = document.createElement('div');
      itemEl.className = 'doc-item';
      itemEl.setAttribute('role', 'listitem');
      if (doc.id === this.activeDocId) {
        itemEl.classList.add('is-active');
      }
      if (doc.pinned) {
        itemEl.classList.add('is-pinned');
      }

      if (this.pendingDeleteId === doc.id) {
        const confirmBox = document.createElement('div');
        confirmBox.className = 'doc-item-confirm';

        const prompt = document.createElement('div');
        prompt.className = 'doc-item-confirm-text';
        const displayTitle = doc.title.trim() || '제목 없는 글';
        prompt.textContent = `'${displayTitle}'을(를) 삭제할까요?`;

        const actions = document.createElement('div');
        actions.className = 'doc-item-confirm-actions';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn-confirm-cancel';
        cancelBtn.textContent = '취소';
        cancelBtn.addEventListener('click', () => {
          this.pendingDeleteId = null;
          this.renderDocList();
        });

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'btn-confirm-delete';
        deleteBtn.textContent = '삭제';
        deleteBtn.addEventListener('click', () => {
          void this.deleteDocument(doc.id);
        });

        actions.append(cancelBtn, deleteBtn);
        confirmBox.append(prompt, actions);
        itemEl.append(confirmBox);
        fragment.append(itemEl);
        continue;
      }

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'doc-item-main';
      mainBtn.addEventListener('click', () => {
        void this.selectDocument(doc.id);
      });

      const titleRow = document.createElement('div');
      titleRow.className = 'doc-item-title-row';

      if (doc.pinned) {
        const pinBadge = document.createElement('span');
        pinBadge.className = 'doc-item-pin-badge';
        pinBadge.title = '상단 고정됨';
        pinBadge.setAttribute('aria-hidden', 'true');
        pinBadge.innerHTML = `
          <svg viewBox="0 0 14 14" fill="currentColor">
            <path d="M8.9 1.7a.75.75 0 0 1 1.06 0l2.34 2.34a.75.75 0 0 1-.16 1.2L10.3 6.1l-.5 2.4a.75.75 0 0 1-1.26.37L6.7 7.03 3.3 10.43a.65.65 0 1 1-.92-.92l3.4-3.4-1.84-1.84a.75.75 0 0 1 .37-1.26l2.4-.5.86-1.84a.75.75 0 0 1 .33-.97Z"/>
          </svg>
        `;
        titleRow.append(pinBadge);
      }

      const titleSpan = document.createElement('span');
      titleSpan.className = 'doc-item-title';
      if (doc.title.trim()) {
        titleSpan.textContent = doc.title.trim();
      } else {
        titleSpan.textContent = '제목 없는 글';
        titleSpan.classList.add('is-untitled');
      }
      titleRow.append(titleSpan);

      if (doc.filePath) {
        const linkedDot = document.createElement('span');
        linkedDot.className = 'doc-item-linked-dot';
        linkedDot.title = `로컬 파일 연결됨: ${doc.filePath}`;
        titleRow.append(linkedDot);
      }

      const snippetSpan = document.createElement('span');
      snippetSpan.className = 'doc-item-snippet';
      snippetSpan.textContent = extractSnippet(doc.content);

      const metaRow = document.createElement('div');
      metaRow.className = 'doc-item-meta-row';

      const metaSpan = document.createElement('span');
      metaSpan.className = 'doc-item-meta';
      metaSpan.textContent = formatTimestamp(doc.updatedAt, now);
      metaRow.append(metaSpan);

      const docFolder = this.getFolderById(doc.folderId);
      if (this.activeFolderId === 'all' && docFolder) {
        const folderTag = document.createElement('span');
        folderTag.className = 'doc-item-folder-tag';
        folderTag.textContent = docFolder.name;
        metaRow.append(folderTag);
      }

      mainBtn.append(titleRow, snippetSpan, metaRow);

      const actionGroup = document.createElement('div');
      actionGroup.className = 'doc-item-actions';

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'doc-item-action-btn doc-item-pin';
      if (doc.pinned) {
        pinBtn.classList.add('is-pinned');
      }
      const docLabel = doc.title.trim() || '제목 없는 글';
      pinBtn.setAttribute('aria-label', doc.pinned ? `${docLabel} 고정 해제` : `${docLabel} 상단 고정`);
      pinBtn.title = doc.pinned ? '고정 해제' : '상단 고정';
      pinBtn.innerHTML = `
        <svg viewBox="0 0 14 14" fill="${doc.pinned ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M8.6 2.1 11.9 5.4l-1.9.9-.5 2.2-1.8-1.8-3.6 3.6M7.7 6.7 5.5 4.5l2.2-.5.9-1.9"/>
        </svg>
      `;
      pinBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        void this.handleTogglePin(doc.id);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'doc-item-action-btn doc-item-delete';
      delBtn.setAttribute('aria-label', `${docLabel} 삭제`);
      delBtn.title = '문서 삭제';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        this.pendingDeleteId = doc.id;
        this.renderDocList();
      });

      actionGroup.append(pinBtn, delBtn);
      itemEl.append(mainBtn, actionGroup);
      fragment.append(itemEl);
    }

    this.docListEl.replaceChildren(fragment);
  }

  private async handleOpenFile(): Promise<void> {
    try {
      const opened = await openTextFile();
      if (!opened) return;
      await this.adoptOpenedFile(opened);
    } catch {
      this.showToast('파일을 여는 중 오류가 발생했습니다');
    }
  }

  private async openDroppedFile(file: File): Promise<void> {
    try {
      const opened = await readBrowserFile(file);
      await this.adoptOpenedFile(opened);
    } catch {
      this.showToast('파일을 읽을 수 없습니다');
    }
  }

  private async adoptOpenedFile(opened: {
    title: string;
    content: string;
    format: ExportFormat;
    filePath?: string;
  }): Promise<void> {
    await this.flushPendingSave();
    const now = Date.now();

    // If the same local disk file is already in the list, refresh and open it
    const existingByPath = opened.filePath
      ? this.docs.find((d) => d.filePath === opened.filePath)
      : undefined;

    if (existingByPath) {
      existingByPath.title = opened.title;
      existingByPath.content = opened.content;
      existingByPath.fileFormat = opened.format;
      existingByPath.updatedAt = now;
      this.docs = sortDocuments(this.docs);
      this.activeDocId = existingByPath.id;
      await persistDocument(existingByPath, this.docs);
    } else {
      const targetFolderId =
        this.activeFolderId !== 'all' && this.activeFolderId !== 'unfiled'
          ? this.activeFolderId
          : null;

      const newDoc: DocumentItem = {
        id: createDocumentId(),
        title: opened.title,
        content: opened.content,
        createdAt: now,
        updatedAt: now,
        filePath: opened.filePath,
        fileFormat: opened.format,
        folderId: targetFolderId,
        pinned: false,
      };
      this.docs = sortDocuments([newDoc, ...this.docs]);
      this.activeDocId = newDoc.id;
      await persistDocument(newDoc, this.docs);
    }

    this.settings.lastActiveDocId = this.activeDocId;
    saveSettings(this.settings);
    this.renderFolders();
    this.renderDocList();
    this.loadActiveDocumentIntoEditor();
    this.updateSaveStatus('saved');
    this.showToast(`'${opened.title}' 파일을 열었습니다`);
  }

  private async handleExport(format: ExportFormat): Promise<void> {
    await this.flushPendingSave();
    const doc = this.getActiveDoc();
    if (!doc) return;

    try {
      const result = await exportTextFile(doc, format);
      if (!result.exported) return;

      if (result.filePath) {
        doc.filePath = result.filePath;
        doc.fileFormat = format;
        await persistDocument(doc, this.docs);
        this.updateFilePill(doc);
        this.renderDocList();
        this.updateSaveStatus('saved');
      }

      if (result.shared) {
        this.showToast(`${result.filename || `문서.${format}`} 공유 완료`);
      } else {
        this.showToast(`${result.filename || `문서.${format}`} 저장됨`);
      }
    } catch {
      this.showToast('파일을 내보내는 중 오류가 발생했습니다');
    }
  }

  private async handleVaultBackupZip(): Promise<void> {
    await this.flushPendingSave();
    if (this.docs.length === 0) {
      this.showToast('백업할 문서가 없습니다');
      return;
    }

    try {
      const result = await exportVaultZip(this.docs, this.folders);
      if (!result.exported) return;
      this.showToast(
        result.shared
          ? `${result.filename || '전체백업.zip'} 공유 완료`
          : `${result.filename || '전체백업.zip'} 백업됨`
      );
    } catch {
      this.showToast('전체 백업 파일을 만드는 중 오류가 발생했습니다');
    }
  }

  private async handleQuickSave(): Promise<void> {
    const doc = this.getActiveDoc();
    if (!doc) return;

    this.dirtyDocId = doc.id;
    await this.flushPendingSave();

    if (doc.filePath && isTauriRuntime()) {
      this.showToast('연결된 파일에 저장됨');
      return;
    }

    await this.handleExport(doc.fileFormat || 'txt');
  }

  private showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('is-visible');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('is-visible');
      this.toastTimer = null;
    }, 2400);
  }

  public destroy(): void {
    if (this.autosaveTimer !== null) window.clearTimeout(this.autosaveTimer);
    if (this.themeTimer !== null) window.clearInterval(this.themeTimer);
    if (this.timestampTimer !== null) window.clearInterval(this.timestampTimer);
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
  }
}
