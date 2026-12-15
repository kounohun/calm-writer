import {
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  type AppSettings,
  type DocumentItem,
  type ExportFormat,
  type ResolvedTheme,
  type SaveStatus,
  type ThemeMode,
} from './types';
import {
  exportTextFile,
  isTauriRuntime,
  openTextFile,
  readBrowserFile,
  saveLinkedLocalFile,
} from './services/fileIO';
import {
  createBlankDocument,
  createStarterDocument,
  loadAllDocuments,
  loadSettings,
  persistDocument,
  removeDocument,
  saveSettings,
  sortDocuments,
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

const AUTOSAVE_DELAY_MS = 400;
const THEME_CHECK_INTERVAL_MS = 60_000;
const MOBILE_BREAKPOINT_PX = 860;

export class CalmWriterApp {
  private root: HTMLElement;
  private settings: AppSettings;
  private docs: DocumentItem[] = [];
  private activeDocId: string = '';
  private resolvedTheme: ResolvedTheme = 'day';
  private pendingDeleteId: string | null = null;
  private isSidebarCollapsed: boolean = false;

  private autosaveTimer: number | null = null;
  private themeTimer: number | null = null;
  private toastTimer: number | null = null;
  private timestampTimer: number | null = null;
  private dirtyDocId: string | null = null;
  private dragCounter = 0;

  // Cached DOM references
  private shellEl!: HTMLElement;
  private docListEl!: HTMLElement;
  private docCountEl!: HTMLElement;
  private titleInputEl!: HTMLInputElement;
  private bodyTextareaEl!: HTMLTextAreaElement;
  private filePillEl!: HTMLElement;
  private charCountEl!: HTMLElement;
  private saveStatusEl!: HTMLElement;
  private saveStatusTextEl!: HTMLElement;
  private sidebarToggleBtn!: HTMLButtonElement;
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
  }

  public async init(): Promise<void> {
    this.renderShell();
    this.bindEvents();
    this.syncTheme(true);
    this.syncSettingsControls();
    this.syncSidebarVisibility();

    const loadedDocs = await loadAllDocuments();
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
    saveSettings(this.settings);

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

  private renderShell(): void {
    const hourOptions = Array.from({ length: 24 }, (_, hour) => {
      return `<option value="${hour}">${formatHourLabel(hour)}</option>`;
    }).join('');

    this.root.innerHTML = `
      <div class="app-shell" id="app-shell">
        <aside class="sidebar" id="sidebar" aria-label="내 문서 목록">
          <div class="sidebar-header">
            <div class="sidebar-brand">
              <h1 class="sidebar-title">내 문서</h1>
              <span class="sidebar-count" id="sidebar-count">0</span>
            </div>
            <button type="button" class="btn-new-doc" id="btn-new-doc" title="새 글 만들기 (Ctrl+N)">
              <span>+ 새 글</span>
            </button>
          </div>
          <div class="doc-list" id="doc-list" role="list"></div>
        </aside>

        <div class="sidebar-scrim" id="sidebar-scrim" aria-hidden="true"></div>

        <main class="workspace">
          <header class="topbar">
            <div class="topbar-left">
              <button
                type="button"
                class="topbar-btn"
                id="btn-toggle-sidebar"
                aria-label="문서 목록 열기/닫기"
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
              <span class="footer-hint" id="footer-hint">여백 · Calm Writer</span>
            </div>
          </footer>
        </main>

        <div class="toast" id="toast" role="status" aria-live="polite"></div>
        <div class="drop-overlay" id="drop-overlay" hidden>여기에 .txt 또는 .md 파일을 놓아 열기</div>
      </div>
    `;

    this.shellEl = this.query('#app-shell');
    this.docListEl = this.query('#doc-list');
    this.docCountEl = this.query('#sidebar-count');
    this.titleInputEl = this.query('#editor-title');
    this.bodyTextareaEl = this.query('#editor-body');
    this.filePillEl = this.query('#editor-file-pill');
    this.charCountEl = this.query('#char-count');
    this.saveStatusEl = this.query('#save-status');
    this.saveStatusTextEl = this.query('#save-status-text');
    this.sidebarToggleBtn = this.query('#btn-toggle-sidebar');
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

    // Sidebar toggle / scrim close
    this.sidebarToggleBtn.addEventListener('click', () => {
      this.toggleSidebar();
    });
    this.query('#sidebar-scrim').addEventListener('click', () => {
      this.setSidebarCollapsed(true);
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
        if (this.pendingDeleteId) {
          this.pendingDeleteId = null;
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
    this.resizeTextarea();

    // Reset scroll to top gently when switching documents
    const scroller = this.query('#editor-scroll');
    scroller.scrollTop = 0;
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

    const newDoc = createBlankDocument();
    this.docs = sortDocuments([newDoc, ...this.docs]);
    this.activeDocId = newDoc.id;
    this.settings.lastActiveDocId = newDoc.id;
    saveSettings(this.settings);

    await persistDocument(newDoc, this.docs);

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
      const fresh = createBlankDocument();
      this.docs = [fresh];
      this.activeDocId = fresh.id;
      await removeDocument(docId, this.docs);
      await persistDocument(fresh, this.docs);
    } else {
      this.docs = sortDocuments(remaining);
      if (this.activeDocId === docId) {
        this.activeDocId = this.docs[0].id;
      }
      await removeDocument(docId, this.docs);
    }

    this.settings.lastActiveDocId = this.activeDocId;
    saveSettings(this.settings);

    this.renderDocList();
    this.loadActiveDocumentIntoEditor();
    this.updateSaveStatus('saved');
    this.showToast('문서를 삭제했습니다');
  }

  private renderDocList(): void {
    this.docCountEl.textContent = String(this.docs.length);
    const fragment = document.createDocumentFragment();
    const now = Date.now();

    for (const doc of this.docs) {
      const itemEl = document.createElement('div');
      itemEl.className = 'doc-item';
      itemEl.setAttribute('role', 'listitem');
      if (doc.id === this.activeDocId) {
        itemEl.classList.add('is-active');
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

      const metaSpan = document.createElement('span');
      metaSpan.className = 'doc-item-meta';
      metaSpan.textContent = formatTimestamp(doc.updatedAt, now);

      mainBtn.append(titleRow, snippetSpan, metaSpan);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'doc-item-delete';
      delBtn.setAttribute('aria-label', `${doc.title.trim() || '제목 없는 글'} 삭제`);
      delBtn.title = '문서 삭제';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        this.pendingDeleteId = doc.id;
        this.renderDocList();
      });

      itemEl.append(mainBtn, delBtn);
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
      const newDoc: DocumentItem = {
        id: createDocumentId(),
        title: opened.title,
        content: opened.content,
        createdAt: now,
        updatedAt: now,
        filePath: opened.filePath,
        fileFormat: opened.format,
      };
      this.docs = sortDocuments([newDoc, ...this.docs]);
      this.activeDocId = newDoc.id;
      await persistDocument(newDoc, this.docs);
    }

    this.settings.lastActiveDocId = this.activeDocId;
    saveSettings(this.settings);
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

      this.showToast(`${result.filename || `문서.${format}`} 저장됨`);
    } catch {
      this.showToast('파일을 내보내는 중 오류가 발생했습니다');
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
