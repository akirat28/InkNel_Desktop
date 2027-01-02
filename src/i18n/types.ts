/**
 * 翻訳キーの「形」を表す型。各ロケールファイル (ja.ts / en.ts) は
 * この型に準拠する必要があり、キーの抜け・型の不一致は TypeScript が検出する。
 *
 * 言語を追加する時は:
 *   1. `src/i18n/locales/<code>.ts` を作成
 *   2. この `Locale` 型に準拠した翻訳オブジェクトを export
 *   3. `src/i18n/index.ts` の `LOCALES` マップに追加
 */

import type { AiModelTrait } from '../utils/aiModels';

export type LanguageCode = 'ja' | 'en';
export type LanguageSetting = 'auto' | LanguageCode;

export interface Locale {
  code: LanguageCode;

  common: {
    save: string;
    cancel: string;
    delete: string;
    rename: string;
    create: string;
    close: string;
    open: string;
    confirm: string;
    retry: string;
    loading: string;
    empty: string;
    untitled: string;
    yes: string;
    no: string;
    enable: string;
    disable: string;
    selectedSuffix: string; // 「選択中」of provider tabs etc.
  };

  app: {
    name: string;
    tagline: string;
  };

  activity: {
    files: string;
    search: string;
    tags: string;
    history: string;
    calendar: string;
    sync: string;
    syncStorage: string; // 「保存先と同期」
    syncing: string; // 「同期中」(ホバーラベル用、例: 「保存先 (同期中 45%)」)
    aiChat: string;
    settings: string;
    barLabel: string; // nav の aria-label
  };

  update: {
    title: string; // {{version}}
    desc: string;
    download: string;
    notes: string;
    skip: string;
  };
  sidebar: {
    files: string;
    search: string;
    tags: string;
    history: string;
    sync: string;
    newNote: string;
    newFolder: string;
    searchPlaceholder: string;
    noResults: string;
    notes: string;
    storageUnconfigured: string;
    storageUnconfiguredHint: string;
    expandAll: string;
    collapseAll: string;
    historyClear: string;
    emptyNoNotes: string;
    moreActions: string; // 「その他の操作」(ケバブボタンのツールチップ)
    secretIndicator: string; // ファイル行のシークレットアイコンの label
    protectedIndicator: string; // 「保護中」
    menu: {
      fileRename: string; // 「名称変更」
      fileProtect: string; // 「保護」
      fileUnprotect: string; // 「保護解除」
      fileMakeSecret: string; // 「シークレットにする」
      fileUnsecret: string; // 「シークレット解除」
      fileDelete: string; // 「削除」
      folderCreateNote: string; // 「ノートの作成」
      folderRename: string; // 「名称変更」
      folderDeleteRecursive: string; // 「ディレクトリごと削除」
    };
    confirmDeleteFile: string; // 「『{{title}}』を削除しますか？」
  };

  /** 検索サイドバー */
  searchPanel: {
    placeholder: string;
    searchBtn: string;
    prompt: string; // 「キーワードを入力して検索ボタンを押してください。」
    historyHint: string; // 「↑ / ↓ で過去のキーワードを呼び出せます。」
    noResults: string;
    resultsCount: string; // 「{{count}} 件」 / 「{{count}} results」
    protectedLabel: string;
    secretLabel: string;
  };

  /** 保存先同期サイドバー */
  syncPanel: {
    hero: {
      storageLabel: string;
      scanning: string;
      synced: string;
      diffCount: string; // 「{{count}} 件の差分」
      lastSyncPrefix: string;
      lastSyncNever: string;
    };
    stat: {
      dbNotes: string;
      mdFiles: string;
      diff: string;
    };
    action: {
      syncBtn: string;
      syncing: string;
      scanBtn: string;
      scanTitle: string;
      scanAriaLabel: string;
    };
    targets: {
      writeOut: string; // 「DB → ファイル へ書き出し」
      importIn: string; // 「ファイル → DB へ取り込み」
      badgeNewer: string; // 「更新」
      badgeMissing: string; // 「新規」
    };
    help: {
      paragraph: string; // 長文の説明（フッタ）
    };
    error: {
      scanFailed: string;
      syncFailed: string;
    };
    okMessage: string; // 「書き出し {{saved}} 件 / 取り込み {{imported}} 件」
    /** Dropbox にログインしている時の説明 */
    dropboxHelp: string;
    /** ほかの端末と共有していない時の案内 */
    notShared: { title: string; desc: string };
    openSettings: string;
  };

  passwordDialog: {
    /** 初期パスワードのままの時だけ表示する。「{{password}}」に四角で囲んだ数字が入る */
    defaultHint: string;
  };

  /** 画面下のステータスバー */
  footer: {
    chars: string; // 「{{count}} 文字」 / 「{{count}} chars」
    words: string; // 「{{count}} 語」 / 「{{count}} words」
  };

  tabBar: {
    close: string;
    closeAll: string;
    closeOthers: string;
    closeThis: string;
    closeToRight: string;
    deleteThis: string;
  };

  tagBar: {
    placeholder: string;
    remove: string;
    ariaLabel: string;
  };

  linkChain: {
    title: string;
    buttonTitle: string;
    current: string;
    read: string;
    other: string;
    hint: string;
    untitled: string;
    close: string;
  };
  pdfViewer: {
    loading: string;
    failed: string;
    openExternal: string;
    zoomOut: string;
    zoomIn: string;
    fitWidth: string;
  };
  previewEditing: {
    loading: string;
    openLink: string;
    cell: string;
    label: string;
    unlock: string;
    editBlock: string;
    task: string;
  };

  noteHeader: {
    preview: string;
    edit: string;
    menu: string;
    filenamePlaceholder: string;
    kebabExportPdf: string;
    kebabExportMarkdown: string;
    kebabPrint: string;
  };

  /** TabBar の「AIでノートを整形・要約」ボタンから開くメニュー */
  aiTransformMenu: {
    header: string; // 「ノートを整形」(disabled ヘッダ)
    convertHtmlToMarkdown: string; // 「構造は変えず Markdown に変換」
    summarizeWhole: string; // 「ノートを要約する」
    generateTitleFromContent: string; // 「ノートの内容からタイトル作成」
    summarizeByHeading: string; // 「見出し単位で要約」
    organizeBullets: string; // 「箇条書きを整理」
    formatTables: string; // 「表だけ整形」
    improveCodeBlocks: string; // 「コードブロックだけ改善」
    dialectKansai: string; // 「関西弁にする」
    dialectInaka: string; // 「文章に「ズラ」をつける」
    makeQuiz: string; // 「問題集を作って」
    undoLast: string; // 「直前のAI整形を取り消す」(直前整形がある時だけ先頭に出る)
  };

  aiChat: {
    modeChat: string; // 「チャット」
    modeEdit: string; // 「ノート編集」
    modeEditHint: string; // 「ノート編集」の時の hint 表示
    title: string;
    placeholder: string;
    dictate: string;
    dictateTitle: string;
    dictateStopTitle: string;
    send: string;
    stop: string;
    stopTitle: string;
    hint: string;
    secretNotice: string;
    secretRewriteBlocked: string;
    waitingResponse: string;
    emptyState: string;
    tokenNotSet: string;
    usingChatGptPlan: string;
    notLoaded: string;
    saveAsNote: string;
    savingNote: string;
    saveAsNoteTitle: string;
    saveAsNoteAria: string;
    confirmCreateNoteTitle: string;
    confirmCreateNoteDesc: string;
    confirmCreateNoteFolder: string;
    confirmCreateNoteNoteTitle: string;
    confirmCreateNoteOk: string;
    confirmCreateNoteCancel: string;
    clearChat: string;
    clearChatTitle: string;
    closeAria: string;
    closeTitle: string;
    emptyTitle: string;
    stopped: string;
    copy: string;
    copied: string;
    regenerate: string;
    editMessage: string;
    editCancel: string;
    attach: string;
    attachTitle: string;
    scrollToBottom: string;
    selectModel: string;
    noAiAvailable: string;
    loadingModels: string;
    openAiSettings: string;
  };

  settings: {
    title: string;
    categories: {
      general: string;
      ai: string;
      mcp: string;
      codeBlock: string;
      template: string;
      protection: string;
      storage: string;
      calendar: string;
      plugins: string;
      maintenance: string;
      backup: string;
      restore: string;
      reset: string;
      about: string;
    };
    general: {
      // 「基本」タブ内のサブセクション見出し
      subAppearance: string;
      subSidebar: string;
      subEditor: string;
      subTabs: string;
      subHistory: string;
      subUpdate: string;
      autoUpdateCheck: string;
      autoUpdateCheckDesc: string;
      theme: string;
      themeDesc: string;
      themeDark: string;
      themeLight: string;
      themeBeige: string;
      language: string;
      languageDesc: string;
      languageAuto: string;
      fontFamily: string;
      fontFamilyDesc: string;
      fontSize: string;
      fontSizeDesc: string;
      sidebarFontFamily: string;
      sidebarFontFamilyDesc: string;
      sidebarFontSize: string;
      sidebarFontSizeDesc: string;
      dateFormat: string;
      dateFormatDesc: string;
      showInsertButtons: string;
      showInsertButtonsDesc: string;
      editorMinimap: string;
      editorMinimapDesc: string;
      editorActiveLineUnderline: string;
      editorActiveLineUnderlineDesc: string;
      editorActiveLineUnderlineColor: string;
      editorActiveLineUnderlineColorDesc: string;
      editorActiveLineUnderlineColorReset: string;
      editorHighlightActiveLineGutter: string;
      editorHighlightActiveLineGutterDesc: string;
      editorBracketMatching: string;
      editorBracketMatchingDesc: string;
      editorCloseBrackets: string;
      editorCloseBracketsDesc: string;
      editorTabSize: string;
      editorTabSizeDesc: string;
      historyMode: string;
      historyModeDesc: string;
      historyModeReset: string;
      historyModePersist: string;
      historyLimit: string;
      historyLimitDesc: string;
      historyLimitItem: string; // 「100 件」「1000 件」の単位
      historyModeOptionReset: string; // 「アプリ再起動でリセット」
      historyModeOptionPersist: string; // 「アプリ再起動後も保持」
      openHistory: string;
      openHistoryDesc: string;
      openHistoryAria: string;
      openHistoryLimit: string;
      openHistoryLimitDesc: string;
      fontSizeSuffix: string; // 「px」
    };
    /** AI アプリからノートを使う設定 */
    mcp: {
      desc: string;
      enable: string;
      privacy: string;
      appsTitle: string;
      notInstalled: string;
      registered: string;
      outdated: string;
      notRegistered: string;
      register: string;
      update: string;
      unregister: string;
      restart: string;
      pluginFailed: string;
      others: string;
      othersDesc: string;
      copyClaudeCode: string;
      copyConfig: string;
      copied: string;
      guideTitle: string;
      promptDesc: string;
      promptPlaces: string[];
      prompt: string;
      copyPrompt: string;
      apps: { chatgpt: string; claude: string };
      sides: { inknel: string; app: string };
      /** side: どちらのアプリでの操作か (両方に関わる説明では省く) */
      guide: { side?: 'inknel' | 'app'; title: string; ordered?: boolean; items: string[] }[];
    };
    ai: {
      /** ChatGPT アカウントでの利用 */
      account: {
        modeTitle: string;
        modeAccount: string;
        modeAccountCost: string;
        modeApiKey: string;
        modeApiKeyCost: string;
        desc: string;
        login: string;
        loginAs: string; // 「{{account}}」を差し込む
        loginOther: string;
        logout: string;
        logoutUnconfirmed: string;
        waiting: string;
        cancel: string;
        inUse: string;
        expired: string;
        notAllowed: string;
        allow: string;
        welcome: string;
        gotIt: string;
        billing: string;
        manageUsage: string;
        autoModel: string;
        modelDesc: string;
      };
      provider: string;
      connection: string;
      connectionStatusSet: string;
      connectionStatusUnset: string;
      apiToken: string;
      apiTokenPlaceholder: string;
      apiTokenDesc: string;
      tokenShow: string;
      tokenHide: string;
      endpoint: string;
      endpointPlaceholder: string;
      endpointDesc: string;
      modelSection: string;
      model: string;
      /** どのプロバイダでも、モデルの説明の先頭に出す */
      modelIsDefault: string;
      modelInChat: string;
      modelChatgptDesc: string;
      modelClaudeDesc: string;
      modelGeminiDesc: string;
      modelTableLabel: string;
      modelTableModel: string;
      modelTableTrait: string;
      modelTableContext: string;
      modelTableMaxOutput: string;
      modelTableInput: string;
      modelTableOutput: string;
      modelTableNote: string;
      modelTraits: Record<AiModelTrait, string>;
      modelDefaultDesc: string;
      modelPlaceholder: string;
      tokenSet: string; // chip on provider tab
      basePromptSection: string;
      basePromptLabel: string;
      basePromptPlaceholder: string;
      basePromptDesc: string;
      commonSection: string;
      noteFolderLabel: string;
      noteFolderDesc: string;
      chatFontSizeLabel: string;
      chatFontSizeDesc: string;
      inputFontSizeLabel: string;
      inputFontSizeDesc: string;
      historyLabel: string;
      historyOption: string; // 「{{level}}」「{{chat}}」「{{edit}}」を差し込む
      historyLevels: { low: string; medium: string; high: string };
      historyDesc: string;
    };
    codeBlock: {
      displayOptions: string;
      copyAlwaysVisible: string;
      copyAlwaysVisibleDesc: string;
      showLineNumbers: string;
      showLineNumbersDesc: string;
      syntaxHighlight: string;
      enableAll: string;
      disableAll: string;
      langSearchPlaceholder: string;
      langSearchEmpty: string;
    };
    template: {
      folder: string;
      label: string;
      desc: string;
      savedFlash: string;
    };
    protection: {
      defaultBannerTitle: string;
      defaultBannerDesc: string;
      okBannerTitle: string;
      okBannerDesc: string;
      changePassword: string;
      currentPassword: string;
      currentPasswordHint: string;
      newPassword: string;
      newPasswordHint: string;
      update: string;
      errorWrongCurrent: string;
      errorInvalidFormat: string;
      errorSameAsCurrent: string;
      okUpdated: string;
    };
    /** 「データ共有」の共有方法 ({{service}} はサービス名、{{count}} はノート数) */
    share: {
      title: string;
      none: string;
      recommended: string;
      recommendTitle: string;
      recommendDesc: string;
      noneDesc: string;
      network: string;
      networkDesc: string;
      slowHint: string;
      assign: string;
      assigned: string;
      assignedTo: string;
      driveNotFound: string;
      chooseDrive: string;
      notFoundHint: string;
      current: string;
      connectNone: string;
      recheck: string;
      failed: string;
      ownTitle: string;
      ownSteps: string[];
      notesTitle: string;
      notes: string[];
      confirmTitle: string;
      confirmMerge: string;
      confirmCopy: string;
      keepLocal: string;
      replaceLocal: string;
      switchFirst: string;
    };
    /** Dropbox にログインして同期する方式 */
    dropbox: {
      desc: string;
      unavailable: string;
      login: string;
      relogin: string;
      codeHint: string;
      codeLabel: string;
      connect: string;
      connecting: string;
      connectedAs: string;
      syncNow: string;
      syncing: string;
      lastSync: string;
      never: string;
      disconnect: string;
      disconnectConfirm: string;
      needsLogin: string;
      failed: string;
      stepsTitle: string;
      steps: string[];
      notesTitle: string;
      notes: string[];
    };
    storage: {
      sectionFolder: string;
      pillCustom: string;
      pillDefault: string;
      cardTitle: string;
      cardDesc: string;
      pathConfigured: string;
      pathResolved: string;
      defaultUserdata: string;
      pathFetching: string;
      chooseFolder: string;
      resetDefault: string;
      hintNoAutoMove: string;
      sectionData: string;
      overwriteTitle: string;
      overwriteDesc: string;
      overwriteBtn: string;
      okFolderChanged: string;
      okResetDefault: string;
      okOverwriteDone: string;
      errOverwriteFailed: string;
      errChooseFailed: string;
      confirmOverwrite: string;
    };
    plugins: {
      sectionInstalled: string;
      sectionStore: string;
      catalogDesc: string;
      fetch: string;
      fetching: string;
      reload: string;
      emptyInstalled: string;
      pendingBadge: string;
      sourceBundled: string;
      sourceDownloaded: string;
      delete: string;
      deleteConfirm: string;
      deleteOk: string;
      deleteFailed: string;
      importBtn: string;
      imported: string;
      importFailed: string;
      catalogNotFound: string;
      noPluginsAvailable: string;
      downloading: string;
      download: string;
      reDownload: string;
      filesProgress: string; // "N/M ファイル取得済み"
      installSaving: string;
      installSaved: string;
      installPartial: string;
      installFailedIpc: string;
    };
    backup: {
      title: string;
      cardTitle: string;
      cardDesc: string;
      step1: string;
      step2: string;
      step3: string;
      createBtn: string;
      syncing: string;
      zipping: string;
      working: string;
      okSaved: string;
      cancelled: string;
      failed: string;
    };
    restore: {
      title: string;
      warn: string;
      cardTitle: string;
      cardDesc: string;
      step1: string;
      step2: string;
      step3: string;
      restoreBtn: string;
      extracting: string;
      rebuilding: string;
      working: string;
      confirm: string;
      okDone: string;
      failed: string;
    };
    reset: {
      title: string;
      bannerTitle: string;
      bannerDesc: string;
      willBeDeleted: string;
      willRemain: string;
      deletedItems: string[];
      keptItems: string[];
      confirmHeading: string;
      confirmInstructions: string;
      confirmInputWord: string;
      confirmHint: string;
      executeBtn: string;
      executingBtn: string;
      confirmDialog: string;
      failed: string;
    };
    about: {
      title: string;
      intro: string;
      copyright: string;
      originalLabel: string;
    };
  };
}
