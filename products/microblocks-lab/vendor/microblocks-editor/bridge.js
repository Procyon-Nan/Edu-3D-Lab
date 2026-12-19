// Host bridge for the vendored MicroBlocks editor.
// Runs after the upstream scripts: starts the official editor inside this
// iframe and exchanges project text, diagnostics and commands with the host.

(function () {
  'use strict';

  var CHANNEL = 'edu-microblocks';
  var CHANGE_DEBOUNCE_MS = 160;

  var state = {
    ready: false,
    started: false,
    readOnly: false,
    theme: 'light',
    loading: false,
    suppress: 0,
    baseline: '',
    pendingTimer: 0,
    lastError: null,
  };

  function post(type, payload) {
    window.__MB_POST__(type, payload);
  }

  function errorText(error) {
    if (error && typeof error.message === 'string' && error.message) return error.message;
    return String(error);
  }

  function reportScriptError(error) {
    var message = errorText(error);
    if (state.lastError === message) return;
    state.lastError = message;
    post('script-error', { message: message });
  }

  // ---------------------------------------------------------------------------
  // Layout: the official left bar is 192px wide, which leaves no room for the
  // palette and scripts in the narrow workbench editor column. Keep the bar
  // compact and give the palette a proportional slice of the remaining width.
  // ---------------------------------------------------------------------------

  function installLayout() {
    IDE.resize = function () {
      if (!IDE.topBarElement) {
        IDE.topBarElement = document.querySelector('[data-ide="top-bar"]');
      }
      if (!window.world) return;

      var winHeight = window.innerHeight;
      var topBarHeight = IDE.topBarElement.clientHeight;
      var tipBarHeight = IDE.tipBarElement ? IDE.tipBarElement.clientHeight : 0;
      var winWidth = window.innerWidth;
      var leftBarWidth = 88;
      if (IDE.leftBarElement) {
        var measured = Math.round(IDE.leftBarElement.getBoundingClientRect().width);
        if (measured > 0) leftBarWidth = measured;
      }
      var newHeight = Math.max(0, winHeight - topBarHeight - tipBarHeight);
      var newWidth = Math.max(0, winWidth - leftBarWidth);
      var canvas = document.querySelector('#canvas');

      canvas.style.height = newHeight + 'px';
      canvas.style.width = newWidth + 'px';
      canvas.height = 2 * newHeight;
      canvas.width = 2 * newWidth;

      var slot = canvas.getBoundingClientRect();
      var cnv = window.world.worldCanvas;
      cnv.style.position = 'unset';
      cnv.width = slot.width;
      cnv.height = slot.height;
      window.world.setExtent(new Point(slot.width, slot.height).divideBy(ZOOM));

      var editor = window.mbEditor;
      if (editor && typeof editor.fixLayout === 'function' && editor.palette) {
        var available = Math.max(0, slot.width);
        editor.paletteWidth = Math.max(96, Math.min(220, Math.round(available * 0.46)));
        editor.fixLayout();
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Read-only guards at the official gesture entry points.
  // ---------------------------------------------------------------------------

  function installReadonlyGuards() {
    var originalGrab = HandMorph.prototype.grab;
    HandMorph.prototype.grab = function (aMorph) {
      if (state.readOnly && aMorph &&
          ((aMorph instanceof BlockMorph) || (aMorph instanceof SelectedScriptsMorph))) {
        return null;
      }
      return originalGrab.call(this, aMorph);
    };

    var originalEdit = WorldMorph.prototype.edit;
    WorldMorph.prototype.edit = function (target) {
      if (state.readOnly) return null;
      return originalEdit.call(this, target);
    };

    var originalInputClick = InputSlotMorph.prototype.mouseClickLeft;
    InputSlotMorph.prototype.mouseClickLeft = function (pos) {
      if (state.readOnly) return;
      return originalInputClick.call(this, pos);
    };
    var originalInputDown = InputSlotMorph.prototype.mouseDownLeft;
    InputSlotMorph.prototype.mouseDownLeft = function (pos) {
      if (state.readOnly) return;
      return originalInputDown.call(this, pos);
    };

    var originalBooleanClick = BooleanSlotMorph.prototype.mouseClickLeft;
    BooleanSlotMorph.prototype.mouseClickLeft = function () {
      if (state.readOnly) return;
      return originalBooleanClick.call(this);
    };

    var originalColorClick = ColorSlotMorph.prototype.mouseClickLeft;
    ColorSlotMorph.prototype.mouseClickLeft = function () {
      if (state.readOnly) return;
      return originalColorClick.call(this);
    };

    var originalDisplayClick = MicroBitDisplaySlotMorph.prototype.mouseClickLeft;
    MicroBitDisplaySlotMorph.prototype.mouseClickLeft = function (pos) {
      if (state.readOnly) return;
      return originalDisplayClick.call(this, pos);
    };
    var originalDisplayDown = MicroBitDisplaySlotMorph.prototype.mouseDownLeft;
    MicroBitDisplaySlotMorph.prototype.mouseDownLeft = function (pos) {
      if (state.readOnly) return;
      return originalDisplayDown.call(this, pos);
    };
    var originalDisplayMove = MicroBitDisplaySlotMorph.prototype.mouseMove;
    MicroBitDisplaySlotMorph.prototype.mouseMove = function (pos, button) {
      if (state.readOnly) return;
      return originalDisplayMove.call(this, pos, button);
    };

    var originalDelete = ScriptsMorph.prototype.deleteSelection;
    ScriptsMorph.prototype.deleteSelection = function () {
      if (state.readOnly) return;
      return originalDelete.call(this);
    };
    var originalDuplicate = ScriptsMorph.prototype.duplicateSelection;
    ScriptsMorph.prototype.duplicateSelection = function () {
      if (state.readOnly) return;
      return originalDuplicate.call(this);
    };
    var originalSelectionKey = ScriptsMorph.prototype.selectionKey;
    ScriptsMorph.prototype.selectionKey = function (event) {
      if (state.readOnly) return false;
      return originalSelectionKey.call(this, event);
    };
    var originalCleanUp = ScriptsMorph.prototype.cleanUp;
    ScriptsMorph.prototype.cleanUp = function () {
      if (state.readOnly) return;
      return originalCleanUp.call(this);
    };
    var originalPickUp = ScriptsMorph.prototype.pickUp;
    ScriptsMorph.prototype.pickUp = function (selected) {
      if (state.readOnly) return;
      return originalPickUp.call(this, selected);
    };
    var originalDragSelection = ScriptsMorph.prototype.dragSelection;
    ScriptsMorph.prototype.dragSelection = function () {
      if (state.readOnly) return;
      return originalDragSelection.call(this);
    };

    var originalBlockMenu = BlockMorph.prototype.userMenu;
    BlockMorph.prototype.userMenu = function () {
      if (state.readOnly) return chromeDrawnMenu;
      return originalBlockMenu.apply(this, arguments);
    };
    var originalScriptsMenu = ScriptsMorph.prototype.contextMenu;
    ScriptsMorph.prototype.contextMenu = function () {
      if (state.readOnly) return chromeDrawnMenu;
      return originalScriptsMenu.apply(this, arguments);
    };
    var originalSelectionMenu = ScriptsMorph.prototype.selectionMenu;
    ScriptsMorph.prototype.selectionMenu = function (forDefinition) {
      if (state.readOnly) return chromeDrawnMenu;
      return originalSelectionMenu.call(this, forDefinition);
    };

    var originalPasteScripts = MB_editor.pasteScripts;
    MB_editor.pasteScripts = function () {
      if (state.readOnly) return Promise.resolve();
      return originalPasteScripts.apply(this, arguments);
    };
    var originalPasteText = MB_editor.pasteScriptText;
    MB_editor.pasteScriptText = function () {
      if (state.readOnly) return undefined;
      return originalPasteText.apply(this, arguments);
    };
    var originalHandlePaste = MB_editor.handlePaste;
    MB_editor.handlePaste = function () {
      if (state.readOnly) return undefined;
      return originalHandlePaste.apply(this, arguments);
    };

    document.addEventListener('paste', function (event) {
      if (!state.readOnly) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    document.addEventListener('drop', function (event) {
      if (!state.readOnly) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    document.addEventListener('dragover', function (event) {
      if (state.readOnly) return;
      event.preventDefault();
    }, true);
  }

  // ---------------------------------------------------------------------------
  // Installation of isolation hooks, platform menu entries and editor hooks.
  // ---------------------------------------------------------------------------

  function installIsolation() {
    MB_connection.connect = async function () {
      post('notice', {
        tone: 'info',
        message: '实体板卡连接由平台仿真代替，编辑器不连接串口或蓝牙',
      });
    };
    MB_connection.userDisconnect = function () {};
    MB_connection.installBoardSpecificBlocks = async function () {};
    MB_connection.clearBoardIfConnected = async function () { return null; };
    MB_connection.suspendCodeFileUpdates = async function () {};
    MB_connection.resumeCodeFileUpdates = function () {};

    MB_CommPort.prototype.connect = function () {};
    MB_CommPort.prototype.disconnect = function () {};

    window.MB_openBoardie = function () {
      post('notice', {
        tone: 'info',
        message: 'Boardie 面板已禁用，虚拟开发板由平台仿真运行',
      });
    };
    window.MB_closeBoardie = function () {};

    if (typeof MB_Firmware !== 'undefined') {
      ['installVM', 'installESPFirmwareFromURL', 'installESPFirmwareFromRepo', 'installESPFirmware'].forEach(function (name) {
        if (typeof MB_Firmware[name] === 'function') {
          MB_Firmware[name] = async function () {
            post('notice', { tone: 'info', message: '固件下载已禁用，虚拟开发板由平台仿真运行' });
          };
        }
      });
    }

    MB_editor.startAll = async function () {};
    MB_editor.stopAll = async function () {};
    MB_editor.stopSyncAndStartAll = async function () {};
    MB_editor.toggleRunning = function () {};
    MB_editor.openFromBoard = async function () {
      post('notice', { tone: 'info', message: '编辑器不读取实体板卡程序' });
    };
    MB_editor.uploadFileToBoard = async function () {};
    MB_editor.downloadFileFromBoard = async function () {};
    MB_editor.snapshotCode = async function () {};
    MB_editor.toggleBLE = async function () {};
    MB_editor.openVMFolder = function () {};
    MB_editor.logUsage = function () { return Promise.resolve(); };
    MB_editor.readCustomTranslationFile = function () {};
    MB_editor.openProject = function () {
      post('command', { command: 'import' });
    };
    MB_editor.openProjectMenu = function () {
      post('command', { command: 'import' });
    };
    MB_editor.saveProject = async function () {
      post('command', { command: 'save' });
    };
    MB_editor.newProject = async function () {
      post('command', { command: 'new' });
    };
    MB_editor.undo = async function () {
      post('history', { action: 'undo' });
    };
    MB_editor.redo = async function () {
      post('history', { action: 'redo' });
    };

    document.addEventListener('click', function (event) {
      var target = event.target;
      var anchor = target && target.closest ? target.closest('a[href]') : null;
      if (!anchor) return;
      var href = anchor.getAttribute('href') || '';
      if (!href || href.startsWith('#') || href.startsWith('data:') ||
          href.startsWith('blob:') || href.startsWith('javascript:')) return;
      event.preventDefault();
      post('notice', { tone: 'info', message: '离线编辑器不打开外部页面' });
    }, true);
  }

  function pickMenuItems(items, labels) {
    var picked = [];
    labels.forEach(function (label) {
      var item = items.find(function (candidate) {
        return typeof candidate.label === 'string' && candidate.label === label;
      });
      if (!item) return;
      if (picked.length > 0) picked.push({ label: '-' });
      picked.push(item);
    });
    return picked;
  }

  function installMenus() {
    if (typeof Menus === 'undefined') return;

    Menus.project = {
      selector: 'project',
      type: 'top',
      items: [
        {
          label: '导入 .ubp…',
          action: function () { post('command', { command: 'import' }); },
          disabled: function () { return state.readOnly; },
        },
        {
          label: '导出 .ubp',
          action: function () { post('command', { command: 'export' }); },
        },
        { label: '-' },
        {
          label: '新建空白工程',
          action: function () { post('command', { command: 'new' }); },
          disabled: function () { return state.readOnly; },
        },
        {
          label: '恢复起始程序',
          action: function () { post('command', { command: 'restore' }); },
          disabled: function () { return state.readOnly; },
        },
      ],
    };

    if (Menus.settings && Array.isArray(Menus.settings.items)) {
      Menus.settings.items = pickMenuItems(
        Menus.settings.items,
        ['about...', 'advanced mode', 'show implementation blocks'],
      );
    }

    Menus.connection = { selector: 'connection', type: 'top', items: [] };

    if (Menus.library && Array.isArray(Menus.library.items)) {
      Menus.library.items = pickMenuItems(
        Menus.library.items,
        ['library information', 'show all block definitions', 'hide all block definitions'],
      );
    }

    if (Menus.scriptingArea && Array.isArray(Menus.scriptingArea.items)) {
      Menus.scriptingArea.items.forEach(function (item) {
        if (typeof item.label !== 'string') return;
        if (!['clean up', 'paste all scripts from clipboard', 'paste script from clipboard'].includes(item.label)) {
          return;
        }
        var previousHidden = item.hidden;
        item.hidden = function () {
          return state.readOnly || (previousHidden ? previousHidden.call(item) : false);
        };
      });
    }
  }

  function installChangeTracking() {
    var originalScriptChanged = MB_editor.scriptChanged;
    MB_editor.scriptChanged = function () {
      originalScriptChanged.apply(this, arguments);
      scheduleChange();
    };
  }

  function scheduleChange() {
    if (!state.ready || state.loading || state.suppress > 0) return;
    clearTimeout(state.pendingTimer);
    state.pendingTimer = setTimeout(checkChangeNow, CHANGE_DEBOUNCE_MS);
  }

  function checkChangeNow() {
    if (!state.ready || state.loading || state.suppress > 0) return;
    state.pendingTimer = 0;
    if (window.world && (window.world.hand.children.length > 0 || MB_editor.scriptsOutOfPane() === 'part')) {
      scheduleChange();
      return;
    }

    MB_editor.endOpenEdit();
    MB_editor.updateProject();
    MB_editor.saveNeeded = false;
    var code = MB_editor.project.codeString();
    if (code === state.baseline) return;

    if (state.readOnly) {
      state.suppress++;
      try {
        applyProjectText(MB_editor.projectName, state.baseline);
      } finally {
        state.suppress--;
      }
      return;
    }

    state.baseline = code;
    post('change', { code: code });
  }

  // ---------------------------------------------------------------------------
  // Project text loading (mirrors MB_Editor.openProjectFromString's rebuild
  // without touching boards, autosave or network).
  // ---------------------------------------------------------------------------

  function applyProjectText(name, text) {
    var project = new MB_Project();
    var openProject = MB_editor.project;
    var openCodeManager = MB_editor.codeManager;
    MB_editor.project = project;
    MB_editor.codeManager = null;
    try {
      project.loadFromString(String(text));
    } finally {
      MB_editor.project = openProject;
      MB_editor.codeManager = openCodeManager;
    }
    project.main.scripts = project.main.scripts.filter(function (entry) {
      return entry[2] != null;
    });

    MB_editor.endOpenEdit();
    MB_editor.closeAllDialogs();
    if (window.world && window.world.hand && window.world.hand.children.length > 0) {
      window.world.hand.children.slice().forEach(function (morph) { morph.destroy(); });
    }
    MB_editor.removeAllScripts();
    MB_editor.scrollScriptsToTopLeft();
    MB_editor.saveNeeded = false;
    MB_editor.unsavedEdits = false;

    MB_editor.project = project;
    MB_editor.implementationLibs.clear();
    MB_editor.watchProjectVariables();
    project.main.scripts.forEach(function (entry) {
      MB_editor.addBlockToScriptsAt(entry[2], entry[0], entry[1]);
    });
    MB_editor.codeManager = new MB_CodeManager(project);
    MB_editor.projectName = name || null;
    MB_connection.setCodeManager(MB_editor.codeManager);
    MB_editor.updateProjectProperties();
    MB_editor.updateLibraryList();
    MB_editor.undoStack = [];
    MB_editor.redoStack = [];
    MB_editor.undoStateChanged();
    MB_editor.codeManager.recompileNeeded();
    MB_editor.removeResultBubbles();
    MB_editor.clearRunningHighlights();
    MB_editor.saveNeeded = false;
    MB_editor.unsavedEdits = false;
    state.baseline = MB_editor.project.codeString();
  }

  function parseProjectText(text) {
    var errors = [];
    var parser = new MB_Parser(String(text), 'project.ubp');
    parser.parseError = function (problem) {
      errors.push({ message: String(problem), line: this.lineNumber });
      this.problems.push(problem);
    };
    var trees = [];
    while (!parser.atEnd()) {
      var tree = parser.nextParseTree(false);
      if (!tree) break;
      trees.push(tree);
    }
    return { errors: errors, trees: trees };
  }

  function validateProjectText(text) {
    if (typeof text !== 'string') {
      return { ok: false, errors: [{ message: '文件内容不是文本' }] };
    }
    var parsed = parseProjectText(text);
    if (parsed.errors.length > 0) {
      return { ok: false, errors: parsed.errors };
    }
    if (!MB_Project.isProjectText(text)) {
      return { ok: false, errors: [{ message: '不是有效的 MicroBlocks .ubp 工程文本' }] };
    }
    var project = new MB_Project();
    var openProject = MB_editor.project;
    var openCodeManager = MB_editor.codeManager;
    MB_editor.project = project;
    MB_editor.codeManager = null;
    try {
      project.loadFromString(text);
      project.main.scripts = project.main.scripts.filter(function (entry) {
        return entry[2] != null;
      });
    } catch (error) {
      return { ok: false, errors: [{ message: errorText(error) }] };
    } finally {
      MB_editor.project = openProject;
      MB_editor.codeManager = openCodeManager;
    }
    return {
      ok: true,
      hasUserCode: project.hasUserCode(),
      code: project.codeString(),
    };
  }

  function applyTheme(theme) {
    state.theme = theme === 'dark' ? 'dark' : 'light';
    if (typeof IDE === 'undefined' || !IDE.element || !MB_editor.palette) return;
    MB_editor.saveToUserPreferences('darkMode', state.theme === 'dark');
    IDE.applyUserPreferences();
  }

  function setReadOnly(readOnly) {
    readOnly = !!readOnly;
    if (state.readOnly === readOnly) return;
    state.readOnly = readOnly;
    if (!state.ready) return;

    clearTimeout(state.pendingTimer);
    state.pendingTimer = 0;
    if (readOnly) {
      try { if (typeof Menus !== 'undefined') Menus.close(); } catch (error) { reportScriptError(error); }
      if (window.world && window.world.cursor) {
        try { window.world.stopEditing(); } catch (error) { reportScriptError(error); }
      }
      if (window.world && window.world.hand && window.world.hand.children.length > 0) {
        window.world.hand.children.slice().forEach(function (morph) { morph.destroy(); });
      }
      if (!state.loading) checkChangeNow();
    }
  }

  function locateBlock(blockPath, message) {
    if (!state.ready || state.loading) return false;
    if (state.suppress === 0) checkChangeNow();
    state.suppress++;
    try {
      if (typeof Menus !== 'undefined') Menus.close();
      MB_editor.endOpenEdit();
      MB_editor.updateProject();

      var block = null;
      var functions = MB_editor.project.allFunctions();
      for (var i = 0; i < functions.length && !block; i++) {
        var func = functions[i];
        var funcKey = MB_editor.codeManager.sourceMapKeyFor(func);
        if (typeof funcKey !== 'string' || !blockPath.startsWith(funcKey + '/')) continue;
        if (!MB_editor.definitionShown(funcKey)) MB_editor.showDefinition(func);
        block = MB_editor.codeManager.blockForNodeID(func, blockPath);
      }
      if (!block) {
        var tops = MB_editor.scriptsPane().children;
        for (var j = 0; j < tops.length && !block; j++) {
          var top = tops[j];
          if (!(top instanceof BlockMorph)) continue;
          if (top.isFunctionDefinition && top.isFunctionDefinition()) continue;
          var scriptKey = MB_editor.codeManager.chunkKeyFor(top);
          if (typeof scriptKey !== 'string' || !blockPath.startsWith(scriptKey + '/')) continue;
          block = MB_editor.codeManager.blockForNodeID(top, blockPath);
        }
      }
      if (!block) return false;

      MB_editor.removeResultBubbles();
      if (message) MB_editor.showResultOn(block, message, true);
      MB_editor.jumpToBlock(block);
      MB_editor.updateProject();
      state.baseline = MB_editor.project.codeString();
      return true;
    } finally {
      state.suppress--;
    }
  }

  // ---------------------------------------------------------------------------
  // Message handling.
  // ---------------------------------------------------------------------------

  function handleInit(data) {
    applyTheme(data.theme);
    setReadOnly(!!data.readOnly);
  }

  function handleLoadRequest(data) {
    var requestId = data.requestId;
    if (!state.ready) {
      post('loaded', { requestId: requestId, ok: false, error: '编辑器尚未就绪' });
      return;
    }
    var error = null;
    state.suppress++;
    state.loading = true;
    clearTimeout(state.pendingTimer);
    state.pendingTimer = 0;
    try {
      applyProjectText(data.name || null, data.text == null ? '' : String(data.text));
    } catch (failure) {
      error = errorText(failure);
      reportScriptError(failure);
    } finally {
      state.loading = false;
      state.suppress--;
    }
    if (error) {
      post('loaded', { requestId: requestId, ok: false, error: error });
    } else {
      post('loaded', { requestId: requestId, ok: true, code: state.baseline });
    }
  }

  function handleValidate(data) {
    try {
      post('validated', Object.assign({ requestId: data.requestId }, validateProjectText(data.text)));
    } catch (error) {
      post('validated', {
        requestId: data.requestId,
        ok: false,
        errors: [{ message: errorText(error) }],
      });
    }
  }

  function handleFlush(data) {
    if (!state.ready) {
      post('flushed', { requestId: data.requestId, error: '编辑器尚未就绪' });
      return;
    }
    if (state.loading) {
      post('flushed', { requestId: data.requestId, error: '积木工程正在加载，请稍后重试' });
      return;
    }
    try {
      state.pendingTimer = Math.max(0, state.pendingTimer);
      clearTimeout(state.pendingTimer);
      state.pendingTimer = 0;
      checkChangeNow();
      var code = MB_editor.project.codeString();
      post('flushed', { requestId: data.requestId, code: code });
    } catch (error) {
      post('flushed', { requestId: data.requestId, error: errorText(error) });
    }
  }

  function handleLocate(data) {
    try {
      var ok = locateBlock(String(data.blockPath || ''), data.message ? String(data.message) : '');
      post('located', { requestId: data.requestId, ok: ok });
    } catch (error) {
      post('located', { requestId: data.requestId, ok: false, error: errorText(error) });
    }
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== 'object' || data.channel !== CHANNEL) return;
    switch (data.type) {
      case 'init':
        handleInit(data);
        break;
      case 'load':
        handleLoadRequest(data);
        break;
      case 'validate':
        handleValidate(data);
        break;
      case 'flush':
        handleFlush(data);
        break;
      case 'locate':
        handleLocate(data);
        break;
      case 'set-theme':
        applyTheme(data.theme);
        break;
      case 'set-readonly':
        setReadOnly(!!data.readOnly);
        break;
      default:
        break;
    }
  }, false);

  // ---------------------------------------------------------------------------
  // Keyboard shortcuts: unified history and platform save are owned by the host.
  // ---------------------------------------------------------------------------

  window.addEventListener('keydown', function (event) {
    if (!state.ready) return;
    var modifier = event.ctrlKey || event.metaKey;
    var key = String(event.key || '').toLowerCase();
    if (modifier && !event.altKey && key === 'z') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) post('history', { action: event.shiftKey ? 'redo' : 'undo' });
      return;
    }
    if (modifier && !event.altKey && key === 'y') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) post('history', { action: 'redo' });
      return;
    }
    if (modifier && !event.altKey && key === 's') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) post('command', { command: 'save' });
      return;
    }
    if (modifier && !event.altKey && key === 'o') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) post('command', { command: 'import' });
      return;
    }
    if (state.readOnly && (key === 'delete' || key === 'backspace')) {
      var target = event.target;
      var isField = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (!isField) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }
  }, true);

  // ---------------------------------------------------------------------------
  // Startup.
  // ---------------------------------------------------------------------------

  function startLoop() {
    var FPS = 60;
    var lastTime = 0;
    var lastStep = 0;
    var loop = function (timestamp) {
      requestAnimationFrame(loop);
      if (timestamp - lastStep >= 250) {
        lastStep = timestamp;
        try {
          MB_editor.updateStopping();
          MB_editor.step();
        } catch (error) {
          reportScriptError(error);
        }
      }
      if (timestamp - lastTime < 1000 / FPS) return;
      try {
        window.world.doOneCycle();
      } catch (error) {
        reportScriptError(error);
      }
      lastTime = Math.max(lastTime + 1000 / FPS, timestamp - 1000 / FPS);
    };
    requestAnimationFrame(loop);
  }

  function start() {
    if (state.started) return;
    state.started = true;
    try {
      MorphicPreferences.isFlat = true;
      installReadonlyGuards();
      installIsolation();
      installMenus();
      installChangeTracking();
      installLayout();

      window.world = new WorldMorph(document.getElementById('canvas'), false);
      IDE.init();
      window.mbEditor = MB_editor.open(window.world);
      applyTheme(state.theme);
      IDE.resize();

      var preloader = document.querySelector('[data-ide="app-preloader"]');
      if (preloader) preloader.style.display = 'none';

      startLoop();

      state.ready = true;
      state.baseline = MB_editor.project.codeString();
      var emptyText = new MB_Project().codeString();
      post('ready', {
        emptyText: emptyText,
        ideVersion: MB_editor.ideVersion || '',
      });
    } catch (error) {
      post('fatal', {
        message: errorText(error),
        stack: error && error.stack ? String(error.stack) : '',
      });
    }
  }

  if (document.readyState === 'complete') {
    setTimeout(start, 0);
  } else {
    window.addEventListener('load', function () {
      setTimeout(start, 0);
    }, { once: true });
  }
})();
