/* Headless compilation entry for the official MicroBlocks compiler.
 * Appended after the upstream engine sources in boardie-compiler.js. */

function __decodeBase64(input) {
  if (typeof input !== 'string') throw new Error('ubp 必须是 Base64 字符串');
  const text = input.replace(/\s+/g, '');
  if (text.length === 0) throw new Error('ubp 内容为空');
  if (text.length % 4 === 1) throw new Error('ubp Base64 长度无效');
  const normalized = text.replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) throw new Error('ubp Base64 字符无效');
  const pad = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(pad);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function compileBoardieUbp(ubpBase64) {
  try {
    const bytes = __decodeBase64(ubpBase64);
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return { ok: false, diagnostics: [{ message: 'ubp 不是有效的 UTF-8 文本' }] };
    }
    const parser = new MB_Parser(text, 'project.ubp');
    const cmdList = [];
    while (!parser.atEnd()) {
      const tree = parser.nextParseTree(false);
      if (!tree) break;
      cmdList.push(tree);
    }
    if (parser.problems.length > 0) {
      return {
        ok: false,
        diagnostics: parser.problems.map((problem) => ({
          message: `${problem}（第 ${parser.lineNumber} 行）`,
          line: parser.lineNumber,
        })),
      };
    }
    const projectCmds = ['module', 'script', 'to', 'spec', 'variables', 'projectName'];
    const recognized = cmdList.some(
      (cmd) => Array.isArray(cmd) && projectCmds.includes(cmd[0]),
    );
    if (!recognized) {
      return {
        ok: false,
        diagnostics: [{ message: '不是有效的 MicroBlocks .ubp 工程文本' }],
      };
    }

    const project = new MB_Project();
    MB_editor.project = project;
    MB_editor.codeManager = null;
    project.loadFromString(text);
    project.main.scripts = project.main.scripts.filter((entry) => entry[2] != null);
    if (project.main.scripts.length === 0 && project.main.functions.length === 0) {
      return {
        ok: false,
        diagnostics: [{ message: '积木工程没有可执行的脚本' }],
      };
    }

    const codeManager = new MB_CodeManager(project);
    codeManager.recompileAll = true;
    MB_editor.codeManager = codeManager;
    const unusedFunctions = project.unusedFunctions();
    codeManager.assignFunctionIDs(unusedFunctions);

    const chunks = [];
    const functions = [];
    const pushChunk = (blockOrFunction, key, kind, name) => {
      const id = blockOrFunction instanceof MB_Function
        ? codeManager.functionChunkID(blockOrFunction.functionName)
        : codeManager.ensureChunkIdFor(blockOrFunction);
      if (id == null) return;
      const chunkType = codeManager.chunkTypeFor(blockOrFunction);
      const rawBytes = codeManager.chunkBytesFor(blockOrFunction);
      while (rawBytes.length % 4 !== 0) rawBytes.push(0);
      const sourceEntry = codeManager.sourceMaps.get(codeManager.sourceMapKeyFor(blockOrFunction));
      const sourceMap = sourceEntry
        ? sourceEntry.map.map(([start, count, nodeId]) => ({
            start,
            count,
            blockPath: nodeId ?? null,
          }))
        : [];
      const bytesArray = Array.from(rawBytes);
      chunks.push({
        id,
        type: chunkType,
        key,
        name,
        bytes: bytesArray,
        sourceMap,
        source: blockOrFunction.codeString(),
      });
      if (kind === 'function') {
        functions.push({ name: blockOrFunction.functionName, chunkId: id, sourceMap });
      }
    };

    for (const script of project.allScripts()) {
      if (script.isFunctionDefinition && script.isFunctionDefinition()) continue;
      pushChunk(script, codeManager.chunkKeyFor(script), 'script', script.codeString());
    }
    for (const func of project.allFunctions()) {
      if (unusedFunctions.includes(func.functionName)) continue;
      pushChunk(func, func.functionName, 'function', func.functionName);
    }

    return {
      ok: true,
      projectName: project.projectName || null,
      chunks,
      functions,
    };
  } catch (error) {
    return {
      ok: false,
      diagnostics: [{ message: String((error && error.message) || error) }],
    };
  }
}

function decodeBoardieUbp(ubpBase64) {
  return new TextDecoder().decode(__decodeBase64(ubpBase64));
}
