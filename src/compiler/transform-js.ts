import { parse as acornParse, type Node as AcornNode } from 'acorn';
import { transformSync } from 'esbuild';
import MagicString from 'magic-string';
import type { TransformJsResult } from '../types.js';

/**
 * Jenis binding leksikal untuk melacak variabel reaktif selama transformasi AST.
 */
export type BindingKind = 'state' | 'derived' | 'prop' | 'bindable' | 'plain';

/**
 * Opsi transformasi Runes untuk script `.grum` maupun file Universal Reactivity (`.grum.js`/`.grum.ts`).
 */
export interface TransformJsOptions {
  /** Nama atau path file untuk pesan error dan stripping TypeScript. */
  filename?: string;
  /** Menandai apakah kode sumber ditulis dalam TypeScript. */
  isTs?: boolean;
  /** Menandai apakah kode berada di dalam komponen `.grum` (mengizinkan `$props()` / `$bindable()`). */
  isComponent?: boolean;
  /** Menyertakan `import * as $ from "grumpilan/runtime";` bila ada Runes yang ditransformasi. */
  emitRuntimeImport?: boolean;
  /** Nama alias namespace runtime yang dipilih (default: `$`). */
  runtimeAlias?: string;
}

/**
 * Hasil lengkap transformasi JavaScript/TypeScript beserta metadata binding untuk compiler template.
 */
export interface TransformJsExtendedResult extends TransformJsResult {
  /** Peta binding variabel top-level beserta jenis Runes-nya. */
  bindings: Map<string, BindingKind>;
  /** Daftar pernyataan `import` top-level yang harus tetap berada di luar fungsi komponen. */
  imports: string[];
  /** Isi kode hasil transformasi tanpa pernyataan `import` top-level. */
  body: string;
  /** Menandai apakah hasil transformasi memerlukan namespace runtime Grumpilan. */
  usesRuntime: boolean;
  /** Menandai apakah kode menggunakan Rune `$props()`. */
  usesProps: boolean;
  /** Alias namespace runtime final yang digunakan di kode keluaran. */
  runtimeAlias: string;
}

/**
 * Representasi umum node ESTree dari `acorn` dengan akses properti terstruktur tanpa `any`.
 */
interface AstNode extends AcornNode {
  /** Nama identifier untuk `Identifier`. */
  name?: string;
  /** Jenis deklarasi variabel (`let`, `const`, `var`). */
  kind?: string;
  /** Operator untuk ekspresi assignment/update. */
  operator?: string;
  /** Penanda prefix untuk `UpdateExpression`. */
  prefix?: boolean;
  /** Penanda computed property pada `MemberExpression` / `Property`. */
  computed?: boolean;
  /** Penanda shorthand property pada `ObjectExpression`. */
  shorthand?: boolean;
  /** Nilai mentah literal (`Literal`). */
  value?: unknown;
  /** Identifier target atau ekspresi di sisi kiri. */
  id?: AstNode | null;
  /** Ekspresi inisialisasi variabel. */
  init?: AstNode | null;
  /** Sisi kiri assignment. */
  left?: AstNode;
  /** Sisi kanan assignment. */
  right?: AstNode;
  /** Ekspresi target pada `CallExpression`, `UpdateExpression`, atau `ExpressionStatement`. */
  callee?: AstNode;
  /** Daftar argumen `CallExpression`. */
  arguments?: AstNode[];
  /** Objek pada `MemberExpression`. */
  object?: AstNode;
  /** Properti pada `MemberExpression`. */
  property?: AstNode;
  /** Daftar deklarator pada `VariableDeclaration`. */
  declarations?: AstNode[];
  /** Daftar pernyataan pada `Program` / `BlockStatement`. */
  body?: AstNode[] | AstNode;
  /** Daftar properti pada `ObjectExpression` / `ObjectPattern`. */
  properties?: AstNode[];
  /** Daftar elemen pada `ArrayExpression` / `ArrayPattern`. */
  elements?: Array<AstNode | null>;
  /** Key pada `Property`. */
  key?: AstNode;
  /** Parameter fungsi. */
  params?: AstNode[];
  /** Argumen tunggal pada `UpdateExpression` / `UnaryExpression` / `ReturnStatement` / `SpreadElement` / `RestElement`. */
  argument?: AstNode | null;
  /** Deklarasi tunggal pada `ExportNamedDeclaration` / `ExportDefaultDeclaration`. */
  declaration?: AstNode | null;
  /** Ekspresi pada `ExpressionStatement` / `TemplateLiteral`. */
  expression?: AstNode;
  /** Daftar ekspresi pada `SequenceExpression` / `TemplateLiteral`. */
  expressions?: AstNode[];
  /** Kondisi `IfStatement` / `ConditionalExpression` / loop. */
  test?: AstNode | null;
  /** Cabang true pada `IfStatement` / `ConditionalExpression`. */
  consequent?: AstNode | AstNode[];
  /** Cabang false pada `IfStatement` / `ConditionalExpression`. */
  alternate?: AstNode | null;
  /** Bagian `update` pada `ForStatement`. */
  update?: AstNode | null;
  /** Handler `catch` pada `TryStatement`. */
  handler?: AstNode | null;
  /** Parameter `catch`. */
  param?: AstNode | null;
  /** Blok `finally` pada `TryStatement`. */
  finalizer?: AstNode | null;
  /** Blok `try` pada `TryStatement`. */
  block?: AstNode;
  /** Daftar `SwitchCase` pada `SwitchStatement`. */
  cases?: AstNode[];
  /** Discriminant `SwitchStatement`. */
  discriminant?: AstNode;
  /** Spesifier impor/ekspor. */
  specifiers?: AstNode[];
  /** Identifier lokal pada specifier impor/ekspor. */
  local?: AstNode;
  /** Super class pada `ClassDeclaration` / `ClassExpression`. */
  superClass?: AstNode | null;
  /** Tag pada `TaggedTemplateExpression`. */
  tag?: AstNode;
  /** Quasi pada `TaggedTemplateExpression`. */
  quasi?: AstNode;
  /** Metoda/properti kelas. */
  method?: boolean;
  /** Static flag. */
  static?: boolean;
  /** Nilai source string untuk `ImportDeclaration` / `ExportNamedDeclaration`. */
  source?: AstNode | null;
}

/**
 * Jenis Rune panggilan yang terdeteksi pada ekspresi AST.
 */
type RuneCallKind =
  | 'state'
  | 'state.raw'
  | 'state.snapshot'
  | 'derived'
  | 'derived.by'
  | 'effect'
  | 'props'
  | 'bindable';

/**
 * Kunci properti AST yang tidak boleh ditelusuri sebagai ekspresi anak generik.
 */
const SKIP_CHILD_KEYS = new Set<string>(['start', 'end', 'type', 'loc', 'range']);

/**
 * Mengidentifikasi apakah sebuah `CallExpression` adalah pemanggilan Rune Grumpilan.
 *
 * @param node - Node `CallExpression` ESTree.
 * @returns Jenis Rune jika cocok, atau `null` jika bukan pemanggilan Rune.
 */
function detectRuneCall(node: AstNode): RuneCallKind | null {
  if (node.type !== 'CallExpression' || node.callee === undefined) {
    return null;
  }

  const callee = node.callee;
  if (callee.type === 'Identifier') {
    if (callee.name === '$state') return 'state';
    if (callee.name === '$derived') return 'derived';
    if (callee.name === '$effect') return 'effect';
    if (callee.name === '$props') return 'props';
    if (callee.name === '$bindable') return 'bindable';
    return null;
  }

  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object?.type === 'Identifier' &&
    callee.property?.type === 'Identifier'
  ) {
    const objName = callee.object.name;
    const propName = callee.property.name;
    if (objName === '$state' && propName === 'raw') return 'state.raw';
    if (objName === '$state' && propName === 'snapshot') return 'state.snapshot';
    if (objName === '$derived' && propName === 'by') return 'derived.by';
  }

  return null;
}

/**
 * Mengekstrak seluruh nama identifier yang dideklarasikan oleh sebuah pattern ESTree.
 *
 * @param pattern - Node pattern (`Identifier`, `ObjectPattern`, `ArrayPattern`, `AssignmentPattern`, `RestElement`).
 * @param out - Array penampung nama identifier.
 */
function collectPatternNames(pattern: AstNode | null | undefined, out: string[]): void {
  if (pattern === null || pattern === undefined) {
    return;
  }
  switch (pattern.type) {
    case 'Identifier':
      if (pattern.name !== undefined) {
        out.push(pattern.name);
      }
      break;
    case 'AssignmentPattern':
      collectPatternNames(pattern.left, out);
      break;
    case 'RestElement':
      collectPatternNames(pattern.argument, out);
      break;
    case 'ArrayPattern':
      for (const element of pattern.elements ?? []) {
        collectPatternNames(element, out);
      }
      break;
    case 'ObjectPattern':
      for (const prop of pattern.properties ?? []) {
        if (prop.type === 'RestElement') {
          collectPatternNames(prop.argument, out);
        } else if (prop.value !== undefined && typeof prop.value === 'object' && prop.value !== null) {
          collectPatternNames(prop.value as AstNode, out);
        }
      }
      break;
  }
}

/**
 * Mengambil nama string dari key properti objek statis (`Identifier` atau string/number `Literal`).
 *
 * @param key - Node `key` pada `Property`.
 * @returns Nama kunci string, atau `null` jika tidak statis.
 */
function readStaticKeyName(key: AstNode | undefined): string | null {
  if (key === undefined) {
    return null;
  }
  if (key.type === 'Identifier' && key.name !== undefined) {
    return key.name;
  }
  if (key.type === 'Literal' && (typeof key.value === 'string' || typeof key.value === 'number')) {
    return String(key.value);
  }
  return null;
}

/**
 * Memformat akses properti pada objek `__props` secara aman untuk kunci identifier maupun kunci karakter khusus.
 *
 * @param propObj - Nama variabel props (contoh: `__props`).
 * @param keyName - Nama properti yang diakses.
 * @returns Ekspresi akses JS valid (contoh: `__props.title` atau `__props["aria-label"]`).
 */
function formatPropAccess(propObj: string, keyName: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(keyName)
    ? `${propObj}.${keyName}`
    : `${propObj}[${JSON.stringify(keyName)}]`;
}

/**
 * Mengumpulkan seluruh nama deklarasi top-level untuk mencegah bentrok dengan alias runtime (`$`).
 *
 * @param program - Node AST `Program`.
 * @returns Himpunan nama identifier yang dipakai pada level modul.
 */
function collectTopLevelNames(program: AstNode): Set<string> {
  const names = new Set<string>();
  const body = Array.isArray(program.body) ? program.body : [];

  for (const stmt of body) {
    if (stmt.type === 'ImportDeclaration') {
      for (const spec of stmt.specifiers ?? []) {
        if (spec.local?.name !== undefined) {
          names.add(spec.local.name);
        }
      }
    } else if (stmt.type === 'VariableDeclaration') {
      for (const decl of stmt.declarations ?? []) {
        const declNames: string[] = [];
        collectPatternNames(decl.id, declNames);
        for (const name of declNames) {
          names.add(name);
        }
      }
    } else if (
      (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') &&
      stmt.id?.name !== undefined
    ) {
      names.add(stmt.id.name);
    } else if (stmt.type === 'ExportNamedDeclaration' && stmt.declaration) {
      if (stmt.declaration.type === 'VariableDeclaration') {
        for (const decl of stmt.declaration.declarations ?? []) {
          const declNames: string[] = [];
          collectPatternNames(decl.id, declNames);
          for (const name of declNames) {
            names.add(name);
          }
        }
      } else if (stmt.declaration.id?.name !== undefined) {
        names.add(stmt.declaration.id.name);
      }
    }
  }

  return names;
}

/**
 * Mengonversi kode TypeScript ke JavaScript ESM tanpa tree-shaking menggunakan `esbuild`.
 *
 * @param source - Kode sumber TypeScript.
 * @param filename - Nama file untuk konteks error.
 * @returns Kode JavaScript hasil stripping tipe.
 */
function stripTypeScript(source: string, filename: string): string {
  const transformed = transformSync(source, {
    loader: 'ts',
    target: 'esnext',
    format: 'esm',
    sourcefile: filename,
    tsconfigRaw: {
      compilerOptions: {
        verbatimModuleSyntax: true,
      },
    },
  });
  return transformed.code;
}

/**
 * Membuat kode pernyataan untuk mendestrukturisasi `$props()` beserta dukungan `$bindable()`.
 *
 * @param decl - Node `VariableDeclarator` dengan `init` berupa `$props()`.
 * @param code - Source JS asli.
 * @param runtimeAlias - Alias namespace runtime Grumpilan.
 * @param transformSubExpr - Fungsi pemrosesan ekspresi default agar referensi signal ikut ditransformasi.
 * @param filename - Nama file untuk konteks error.
 * @returns Daftar pernyataan JS hasil transformasi dan pasangan nama binding yang ditambahkan.
 */
function buildPropsStatements(
  decl: AstNode,
  code: string,
  runtimeAlias: string,
  transformSubExpr: (expr: string) => string,
  filename: string,
): { statements: string; bindings: Array<{ name: string; kind: BindingKind }> } {
  const id = decl.id;
  if (id === null || id === undefined) {
    throw new Error(`Deklarasi $props() tidak valid di ${filename}.`);
  }

  if (id.type === 'Identifier' && id.name !== undefined) {
    return {
      statements: `const ${id.name} = __props;`,
      bindings: [{ name: id.name, kind: 'plain' }],
    };
  }

  if (id.type !== 'ObjectPattern') {
    throw new Error(`$props() hanya mendukung destructuring objek atau identifier di ${filename}.`);
  }

  const lines: string[] = [];
  const bindings: Array<{ name: string; kind: BindingKind }> = [];
  const excludedKeys: string[] = [];

  for (const prop of id.properties ?? []) {
    if (prop.type === 'RestElement') {
      if (prop.argument?.type !== 'Identifier' || prop.argument.name === undefined) {
        throw new Error(`Rest element pada $props() harus berupa identifier di ${filename}.`);
      }
      const restName = prop.argument.name;
      const excludeSet = JSON.stringify(excludedKeys);
      lines.push(
        `const ${restName} = (() => { const __r = {}; const __ex = new Set(${excludeSet}); for (const __k of Reflect.ownKeys(__props)) { if (!__ex.has(__k)) { const __d = Object.getOwnPropertyDescriptor(__props, __k); if (__d) Object.defineProperty(__r, __k, __d); } } return __r; })();`,
      );
      bindings.push({ name: restName, kind: 'plain' });
      continue;
    }

    const keyName = readStaticKeyName(prop.key);
    if (keyName === null) {
      throw new Error(`Kunci dinamis pada destructuring $props() tidak didukung di ${filename}.`);
    }
    excludedKeys.push(keyName);

    const valNode = prop.value as AstNode | undefined;
    if (valNode === undefined) {
      continue;
    }

    let localName: string | undefined;
    let defaultNode: AstNode | null = null;

    if (valNode.type === 'Identifier') {
      localName = valNode.name;
    } else if (valNode.type === 'AssignmentPattern' && valNode.left?.type === 'Identifier') {
      localName = valNode.left.name;
      defaultNode = valNode.right ?? null;
    } else {
      throw new Error(`Pola destructuring $props() terlalu kompleks di ${filename}.`);
    }

    if (localName === undefined) {
      continue;
    }

    const access = formatPropAccess('__props', keyName);
    const defaultCall = defaultNode !== null ? detectRuneCall(defaultNode) : null;

    if (defaultCall === 'bindable' && defaultNode !== null) {
      const fallbackArg = defaultNode.arguments?.[0];
      const fallbackCode = fallbackArg
        ? transformSubExpr(code.slice(fallbackArg.start, fallbackArg.end))
        : 'undefined';
      const localVar = `__bind_${localName}_local`;
      lines.push(
        `const ${localVar} = ${runtimeAlias}.state(${fallbackCode});`,
        `const ${localName} = { get() { return ${access} !== undefined ? ${access} : ${localVar}.get(); }, set(__v) { const __d = Object.getOwnPropertyDescriptor(__props, ${JSON.stringify(keyName)}); if (__d && __d.set) { ${access} = __v; } else { ${localVar}.set(__v); } }, update(__fn) { ${localName}.set(__fn(${localName}.get())); } };`,
      );
      bindings.push({ name: localName, kind: 'bindable' });
    } else if (defaultNode !== null) {
      const defaultCode = transformSubExpr(code.slice(defaultNode.start, defaultNode.end));
      lines.push(
        `const ${localName} = ${runtimeAlias}.derived(() => (${access} !== undefined ? ${access} : (${defaultCode})));`,
      );
      bindings.push({ name: localName, kind: 'prop' });
    } else {
      lines.push(`const ${localName} = ${runtimeAlias}.derived(() => ${access});`);
      bindings.push({ name: localName, kind: 'prop' });
    }
  }

  return {
    statements: lines.join('\n'),
    bindings,
  };
}

/**
 * Menjalankan transformasi Runes inti pada kode JavaScript yang telah diparse `acorn`.
 *
 * @param jsCode - Kode JavaScript valid (setelah strip TypeScript bila perlu).
 * @param options - Opsi transformasi.
 * @param initialBindings - Peta binding luar opsional (digunakan saat mentransformasi ekspresi template).
 * @param wrapAsExpression - Jika `true`, kode diperlakukan sebagai satu ekspresi JS.
 * @returns Hasil transformasi lengkap beserta binding dan daftar import.
 */
function runAstTransform(
  jsCode: string,
  options: TransformJsOptions,
  initialBindings?: ReadonlyMap<string, BindingKind>,
  wrapAsExpression = false,
): TransformJsExtendedResult {
  const filename = options.filename ?? 'module.grum.js';
  const isComponent = options.isComponent ?? false;
  const emitRuntimeImport = options.emitRuntimeImport ?? true;
  const parseInput = wrapAsExpression ? `(${jsCode})` : jsCode;

  let program: AstNode;
  try {
    program = acornParse(parseInput, {
      ecmaVersion: 'latest',
      sourceType: 'module',
    }) as unknown as AstNode;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Kesalahan sintaks JavaScript di ${filename}: ${message}`);
  }

  const topLevelNames = collectTopLevelNames(program);
  let runtimeAlias = options.runtimeAlias ?? '$';
  if (
    !wrapAsExpression &&
    options.runtimeAlias === undefined &&
    topLevelNames.has(runtimeAlias)
  ) {
    runtimeAlias = '__grum';
  }

  const ms = new MagicString(parseInput);
  const scopes: Array<Map<string, BindingKind>> = [new Map<string, BindingKind>()];

  if (initialBindings !== undefined) {
    for (const [name, kind] of initialBindings) {
      scopes[0]?.set(name, kind);
    }
  }

  let usesRuntime = false;
  let usesProps = false;

  const currentScope = (): Map<string, BindingKind> => {
    const frame = scopes[scopes.length - 1];
    if (frame === undefined) {
      throw new Error('Internal compiler error: scope stack kosong.');
    }
    return frame;
  };

  const lookupBinding = (name: string): BindingKind | undefined => {
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      const hit = scopes[i]?.get(name);
      if (hit !== undefined) {
        return hit;
      }
    }
    return undefined;
  };

  const pushScope = (names?: string[]): void => {
    const frame = new Map<string, BindingKind>();
    if (names !== undefined) {
      for (const name of names) {
        frame.set(name, 'plain');
      }
    }
    scopes.push(frame);
  };

  const popScope = (): void => {
    scopes.pop();
  };

  const snapshotVisibleBindings = (): Map<string, BindingKind> => {
    const merged = new Map<string, BindingKind>();
    for (const frame of scopes) {
      for (const [k, v] of frame) {
        merged.set(k, v);
      }
    }
    return merged;
  };

  const visitGenericChildren = (node: AstNode, parent: AstNode | null): void => {
    for (const [key, val] of Object.entries(node)) {
      if (SKIP_CHILD_KEYS.has(key) || val === null || val === undefined) {
        continue;
      }
      if (Array.isArray(val)) {
        for (const item of val) {
          if (item !== null && typeof item === 'object' && 'type' in item) {
            visit(item as AstNode, parent ?? node);
          }
        }
      } else if (typeof val === 'object' && 'type' in val) {
        visit(val as AstNode, parent ?? node);
      }
    }
  };

  const predeclareScopeBindings = (statements: AstNode[]): void => {
    const frame = currentScope();
    for (const stmt of statements) {
      if (stmt.type === 'FunctionDeclaration' && stmt.id?.name !== undefined) {
        if (!frame.has(stmt.id.name)) {
          frame.set(stmt.id.name, 'plain');
        }
      } else if (stmt.type === 'ClassDeclaration' && stmt.id?.name !== undefined) {
        if (!frame.has(stmt.id.name)) {
          frame.set(stmt.id.name, 'plain');
        }
      } else if (stmt.type === 'VariableDeclaration') {
        for (const decl of stmt.declarations ?? []) {
          const runeKind = decl.init ? detectRuneCall(decl.init) : null;
          if (
            (runeKind === 'state' ||
              runeKind === 'state.raw' ||
              runeKind === 'derived' ||
              runeKind === 'derived.by') &&
            decl.id?.type === 'Identifier' &&
            decl.id.name !== undefined
          ) {
            frame.set(
              decl.id.name,
              runeKind === 'state' || runeKind === 'state.raw' ? 'state' : 'derived',
            );
          } else if (runeKind === 'props' && decl.id !== undefined && decl.id !== null) {
            if (decl.id.type === 'Identifier' && decl.id.name !== undefined) {
              frame.set(decl.id.name, 'plain');
            } else if (decl.id.type === 'ObjectPattern') {
              for (const prop of decl.id.properties ?? []) {
                if (prop.type === 'RestElement') {
                  if (prop.argument?.type === 'Identifier' && prop.argument.name !== undefined) {
                    frame.set(prop.argument.name, 'plain');
                  }
                } else {
                  const valNode = prop.value as AstNode | undefined;
                  if (valNode?.type === 'Identifier' && valNode.name !== undefined) {
                    frame.set(valNode.name, 'prop');
                  } else if (
                    valNode?.type === 'AssignmentPattern' &&
                    valNode.left?.type === 'Identifier' &&
                    valNode.left.name !== undefined
                  ) {
                    const defRune = valNode.right ? detectRuneCall(valNode.right) : null;
                    frame.set(valNode.left.name, defRune === 'bindable' ? 'bindable' : 'prop');
                  }
                }
              }
            }
          } else {
            const plainNames: string[] = [];
            collectPatternNames(decl.id, plainNames);
            for (const name of plainNames) {
              if (!frame.has(name)) {
                frame.set(name, 'plain');
              }
            }
          }
        }
      } else if (stmt.type === 'ExportNamedDeclaration' && stmt.declaration) {
        predeclareScopeBindings([stmt.declaration]);
      } else if (stmt.type === 'ImportDeclaration') {
        for (const spec of stmt.specifiers ?? []) {
          if (spec.local?.name !== undefined) {
            frame.set(spec.local.name, 'plain');
          }
        }
      }
    }
  };

  const visit = (node: AstNode, parent: AstNode | null): void => {
    switch (node.type) {
      case 'Program': {
        const body = Array.isArray(node.body) ? node.body : [];
        predeclareScopeBindings(body);
        for (const stmt of body) {
          visit(stmt, node);
        }
        return;
      }

      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
        return;

      case 'ExportNamedDeclaration': {
        if (node.declaration !== null && node.declaration !== undefined) {
          visit(node.declaration, node);
        }
        return;
      }

      case 'ExportDefaultDeclaration': {
        if (node.declaration !== null && node.declaration !== undefined) {
          visit(node.declaration, node);
        }
        return;
      }

      case 'BlockStatement': {
        const body = Array.isArray(node.body) ? node.body : [];
        pushScope();
        predeclareScopeBindings(body);
        for (const stmt of body) {
          visit(stmt, node);
        }
        popScope();
        return;
      }

      case 'ForStatement': {
        pushScope();
        if (node.init !== null && node.init !== undefined) {
          if (node.init.type === 'VariableDeclaration') {
            predeclareScopeBindings([node.init]);
          }
          visit(node.init, node);
        }
        if (node.test) visit(node.test, node);
        if (node.update) visit(node.update, node);
        if (node.body && !Array.isArray(node.body)) visit(node.body, node);
        popScope();
        return;
      }

      case 'ForInStatement':
      case 'ForOfStatement': {
        pushScope();
        if (node.right) visit(node.right, node);
        if (node.left?.type === 'VariableDeclaration') {
          predeclareScopeBindings([node.left]);
          visit(node.left, node);
        }
        if (node.body && !Array.isArray(node.body)) visit(node.body, node);
        popScope();
        return;
      }

      case 'CatchClause': {
        const paramNames: string[] = [];
        collectPatternNames(node.param, paramNames);
        pushScope(paramNames);
        if (node.body && !Array.isArray(node.body)) {
          const innerStmts = Array.isArray(node.body.body) ? node.body.body : [];
          predeclareScopeBindings(innerStmts);
          for (const stmt of innerStmts) {
            visit(stmt, node.body);
          }
        }
        popScope();
        return;
      }

      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression': {
        const paramNames: string[] = [];
        for (const param of node.params ?? []) {
          collectPatternNames(param, paramNames);
        }
        pushScope(paramNames);
        for (const param of node.params ?? []) {
          if (param.type === 'AssignmentPattern' && param.right) {
            visit(param.right, param);
          }
        }
        if (node.body && !Array.isArray(node.body)) {
          if (node.body.type === 'BlockStatement') {
            const innerStmts = Array.isArray(node.body.body) ? node.body.body : [];
            predeclareScopeBindings(innerStmts);
            for (const stmt of innerStmts) {
              visit(stmt, node.body);
            }
          } else {
            visit(node.body, node);
          }
        }
        popScope();
        return;
      }

      case 'ClassDeclaration':
      case 'ClassExpression': {
        if (node.superClass) {
          visit(node.superClass, node);
        }
        if (node.body && !Array.isArray(node.body)) {
          visitGenericChildren(node.body, node.body);
        }
        return;
      }

      case 'VariableDeclaration': {
        const declarations = node.declarations ?? [];
        const allRunes =
          declarations.length > 0 &&
          declarations.every((decl) => {
            const r = decl.init ? detectRuneCall(decl.init) : null;
            return (
              r === 'state' ||
              r === 'state.raw' ||
              r === 'derived' ||
              r === 'derived.by' ||
              r === 'props'
            );
          });

        const hasPropsDecl = declarations.some(
          (decl) => decl.init && detectRuneCall(decl.init) === 'props',
        );

        if (hasPropsDecl) {
          if (!isComponent) {
            throw new Error(`$props() hanya dapat digunakan di dalam komponen .grum (${filename}).`);
          }
          if (declarations.length > 1) {
            throw new Error(
              `Deklarasi $props() harus berdiri sendiri di baris terpisah (${filename}).`,
            );
          }
          const propsDecl = declarations[0];
          if (propsDecl !== undefined) {
            usesRuntime = true;
            usesProps = true;
            const visible = snapshotVisibleBindings();
            const generated = buildPropsStatements(
              propsDecl,
              parseInput,
              runtimeAlias,
              (expr) =>
                runAstTransform(
                  expr,
                  { filename, isComponent, emitRuntimeImport: false, runtimeAlias },
                  visible,
                  true,
                ).code,
              filename,
            );
            for (const item of generated.bindings) {
              currentScope().set(item.name, item.kind);
            }
            ms.overwrite(node.start, node.end, generated.statements);
          }
          return;
        }

        if (allRunes && node.kind === 'let') {
          ms.overwrite(node.start, node.start + 3, 'const');
        }

        for (const decl of declarations) {
          if (decl.init === null || decl.init === undefined) {
            continue;
          }
          const runeKind = detectRuneCall(decl.init);
          if (runeKind === 'state' || runeKind === 'state.raw') {
            usesRuntime = true;
            const calleeNode = decl.init.callee;
            if (calleeNode !== undefined) {
              ms.overwrite(
                calleeNode.start,
                calleeNode.end,
                runeKind === 'state' ? `${runtimeAlias}.state` : `${runtimeAlias}.rawState`,
              );
            }
            for (const arg of decl.init.arguments ?? []) {
              visit(arg, decl.init);
            }
            if (decl.id?.type === 'Identifier' && decl.id.name !== undefined) {
              currentScope().set(decl.id.name, 'state');
            }
            continue;
          }

          if (runeKind === 'derived') {
            usesRuntime = true;
            const arg = decl.init.arguments?.[0];
            if (arg === undefined) {
              throw new Error(`$derived() memerlukan satu ekspresi argumen di ${filename}.`);
            }
            const calleeNode = decl.init.callee;
            if (calleeNode !== undefined) {
              const openParenIndex = parseInput.indexOf('(', calleeNode.end);
              ms.overwrite(
                calleeNode.start,
                openParenIndex !== -1 ? openParenIndex + 1 : calleeNode.end + 1,
                `${runtimeAlias}.derived(() => (`,
              );
              ms.appendRight(decl.init.end - 1, ')');
            }
            visit(arg, decl.init);
            if (decl.id?.type === 'Identifier' && decl.id.name !== undefined) {
              currentScope().set(decl.id.name, 'derived');
            }
            continue;
          }

          if (runeKind === 'derived.by') {
            usesRuntime = true;
            const calleeNode = decl.init.callee;
            if (calleeNode !== undefined) {
              ms.overwrite(calleeNode.start, calleeNode.end, `${runtimeAlias}.derived`);
            }
            for (const arg of decl.init.arguments ?? []) {
              visit(arg, decl.init);
            }
            if (decl.id?.type === 'Identifier' && decl.id.name !== undefined) {
              currentScope().set(decl.id.name, 'derived');
            }
            continue;
          }

          visit(decl.init, decl);
        }
        return;
      }

      case 'CallExpression': {
        const runeKind = detectRuneCall(node);
        if (runeKind === 'state.snapshot') {
          usesRuntime = true;
          if (node.callee !== undefined) {
            ms.overwrite(node.callee.start, node.callee.end, `${runtimeAlias}.snapshot`);
          }
          for (const arg of node.arguments ?? []) {
            visit(arg, node);
          }
          return;
        }
        if (runeKind === 'effect') {
          usesRuntime = true;
          if (node.callee !== undefined) {
            ms.overwrite(node.callee.start, node.callee.end, `${runtimeAlias}.effect`);
          }
          for (const arg of node.arguments ?? []) {
            visit(arg, node);
          }
          return;
        }
        if (runeKind === 'state' || runeKind === 'state.raw') {
          usesRuntime = true;
          if (node.callee !== undefined) {
            ms.overwrite(
              node.callee.start,
              node.callee.end,
              runeKind === 'state' ? `${runtimeAlias}.state` : `${runtimeAlias}.rawState`,
            );
          }
          for (const arg of node.arguments ?? []) {
            visit(arg, node);
          }
          return;
        }
        if (runeKind === 'derived' || runeKind === 'derived.by') {
          usesRuntime = true;
          if (node.callee !== undefined) {
            ms.overwrite(node.callee.start, node.callee.end, `${runtimeAlias}.derived`);
          }
          if (runeKind === 'derived') {
            const arg = node.arguments?.[0];
            if (arg !== undefined && node.callee !== undefined) {
              const openParenIndex = parseInput.indexOf('(', node.callee.end);
              ms.overwrite(
                node.callee.start,
                openParenIndex !== -1 ? openParenIndex + 1 : node.callee.end + 1,
                `${runtimeAlias}.derived(() => (`,
              );
              ms.appendRight(node.end - 1, ')');
              visit(arg, node);
            }
            return;
          }
          for (const arg of node.arguments ?? []) {
            visit(arg, node);
          }
          return;
        }
        if (runeKind === 'bindable') {
          throw new Error(
            `$bindable() hanya dapat digunakan sebagai nilai default di dalam $props() (${filename}).`,
          );
        }
        if (runeKind === 'props') {
          throw new Error(
            `$props() harus digunakan pada deklarasi variabel top-level (${filename}).`,
          );
        }

        if (node.callee) visit(node.callee, node);
        for (const arg of node.arguments ?? []) {
          visit(arg, node);
        }
        return;
      }

      case 'AssignmentExpression': {
        if (node.left?.type === 'Identifier' && node.left.name !== undefined) {
          const targetName = node.left.name;
          const kind = lookupBinding(targetName);
          if (kind === 'derived' || kind === 'prop') {
            throw new Error(
              `Tidak dapat menetapkan nilai ke $${kind === 'derived' ? 'derived' : 'props'} "${targetName}" di ${filename}.`,
            );
          }
          if (kind === 'state' || kind === 'bindable') {
            usesRuntime = true;
            const op = node.operator ?? '=';
            if (node.right !== undefined) {
              visit(node.right, node);
            }
            if (op === '=') {
              const eqIndex = parseInput.indexOf('=', node.left.end);
              let replaceEnd = eqIndex !== -1 ? eqIndex + 1 : (node.right?.start ?? node.left.end);
              while (replaceEnd < parseInput.length && (parseInput[replaceEnd] === ' ' || parseInput[replaceEnd] === '\t')) {
                replaceEnd += 1;
              }
              ms.overwrite(node.left.start, replaceEnd, `${targetName}.set(`);
              ms.appendRight(node.end, ')');
            } else {
              const eqIndex = parseInput.indexOf(op, node.left.end);
              let replaceEnd = eqIndex !== -1 ? eqIndex + op.length : (node.right?.start ?? node.left.end);
              while (replaceEnd < parseInput.length && (parseInput[replaceEnd] === ' ' || parseInput[replaceEnd] === '\t')) {
                replaceEnd += 1;
              }
              const binaryOp = op.slice(0, -1);
              ms.overwrite(
                node.left.start,
                replaceEnd,
                `${targetName}.update((__v) => __v ${binaryOp} (`,
              );
              ms.appendRight(node.end, '))');
            }
            return;
          }
        }
        if (node.left) visit(node.left, node);
        if (node.right) visit(node.right, node);
        return;
      }

      case 'UpdateExpression': {
        if (node.argument?.type === 'Identifier' && node.argument.name !== undefined) {
          const targetName = node.argument.name;
          const kind = lookupBinding(targetName);
          if (kind === 'derived' || kind === 'prop') {
            throw new Error(
              `Tidak dapat memodifikasi $${kind === 'derived' ? 'derived' : 'props'} "${targetName}" di ${filename}.`,
            );
          }
          if (kind === 'state' || kind === 'bindable') {
            usesRuntime = true;
            const delta = node.operator === '--' ? '- 1' : '+ 1';
            if (parent?.type === 'ExpressionStatement') {
              ms.overwrite(node.start, node.end, `${targetName}.update((__v) => __v ${delta})`);
            } else if (node.prefix) {
              ms.overwrite(
                node.start,
                node.end,
                `(() => { const __n = ${runtimeAlias}.untrack(() => ${targetName}.get()) ${delta}; ${targetName}.set(__n); return __n; })()`,
              );
            } else {
              ms.overwrite(
                node.start,
                node.end,
                `(() => { const __p = ${runtimeAlias}.untrack(() => ${targetName}.get()); ${targetName}.set(__p ${delta}); return __p; })()`,
              );
            }
            return;
          }
        }
        if (node.argument) visit(node.argument, node);
        return;
      }

      case 'MemberExpression': {
        if (node.object) visit(node.object, node);
        if (node.computed && node.property) {
          visit(node.property, node);
        }
        return;
      }

      case 'ObjectExpression': {
        for (const prop of node.properties ?? []) {
          if (prop.type === 'SpreadElement' && prop.argument) {
            visit(prop.argument, prop);
            continue;
          }
          if (prop.computed && prop.key) {
            visit(prop.key, prop);
          }
          const valueNode = prop.value as AstNode | undefined;
          if (prop.shorthand && prop.key?.type === 'Identifier' && prop.key.name !== undefined) {
            const binding = lookupBinding(prop.key.name);
            if (binding && binding !== 'plain') {
              ms.overwrite(prop.start, prop.end, `${prop.key.name}: ${prop.key.name}.get()`);
            }
            continue;
          }
          if (valueNode !== undefined) {
            visit(valueNode, prop);
          }
        }
        return;
      }

      case 'Identifier': {
        if (node.name === undefined) {
          return;
        }
        const binding = lookupBinding(node.name);
        if (binding === 'state' || binding === 'derived' || binding === 'prop' || binding === 'bindable') {
          ms.overwrite(node.start, node.end, `${node.name}.get()`);
        }
        return;
      }

      default:
        visitGenericChildren(node, node);
    }
  };

  visit(program, null);

  let finalCode = ms.toString();
  if (wrapAsExpression) {
    finalCode = finalCode.slice(1, -1);
    return {
      code: finalCode,
      map: null,
      bindings: scopes[0] ?? new Map<string, BindingKind>(),
      imports: [],
      body: finalCode,
      usesRuntime,
      usesProps,
      runtimeAlias,
    };
  }

  const imports: string[] = [];
  const bodyChunks: string[] = [];
  const topStmts = Array.isArray(program.body) ? program.body : [];

  if (topStmts.length > 0) {
    const transformedWithoutImports = ms.clone();
    for (const stmt of topStmts) {
      if (stmt.type === 'ImportDeclaration') {
        imports.push(parseInput.slice(stmt.start, stmt.end).trim());
        transformedWithoutImports.remove(stmt.start, stmt.end);
      }
    }
    const bodyText = transformedWithoutImports.toString().trim();
    if (bodyText.length > 0) {
      bodyChunks.push(bodyText);
    }
  }

  const body = bodyChunks.join('\n').trim();
  const preamble: string[] = [];
  if (emitRuntimeImport && usesRuntime) {
    preamble.push(`import * as ${runtimeAlias} from "grumpilan/runtime";`);
  }
  const combinedParts = [...preamble, ...imports];
  if (body.length > 0) {
    combinedParts.push(body);
  }

  return {
    code: combinedParts.join('\n'),
    map: null,
    bindings: scopes[0] ?? new Map<string, BindingKind>(),
    imports,
    body,
    usesRuntime,
    usesProps,
    runtimeAlias,
  };
}

/**
 * Mentransformasi Runes (`$state`, `$derived`, `$effect`, `$props`, `$bindable`) pada kode JS/TS.
 * Fungsi ini digunakan baik oleh compiler `.grum` maupun oleh bundler untuk file Universal Reactivity
 * (`.grum.js` / `.grum.ts`).
 *
 * @param source - Isi kode sumber JavaScript atau TypeScript.
 * @param options - Opsi transformasi termasuk flag `isTs` dan `isComponent`.
 * @returns Kode hasil transformasi beserta daftar import, body non-import, dan peta binding top-level.
 */
export function transformJs(
  source: string,
  options: TransformJsOptions = {},
): TransformJsExtendedResult {
  const filename = options.filename ?? 'module.grum.js';
  const jsSource = options.isTs ? stripTypeScript(source, filename) : source;
  return runAstTransform(jsSource, options);
}

/**
 * Mentransformasi satu ekspresi JavaScript tunggal menggunakan peta binding signal yang aktif.
 *
 * @param expression - Teks ekspresi JS (misal dari `{expr}`, `{#if cond}`, atau `onclick={fn}`).
 * @param bindings - Peta binding variabel reaktif yang terlihat di scope saat ini.
 * @param runtimeAlias - Alias namespace runtime Grumpilan (default: `$`).
 * @param filename - Nama file untuk konteks pesan error.
 * @returns Kode ekspresi setelah pembacaan/penulisan signal ditransformasi.
 */
export function transformExpression(
  expression: string,
  bindings: ReadonlyMap<string, BindingKind>,
  runtimeAlias = '$',
  filename = 'template.grum',
): string {
  const trimmed = expression.trim();
  if (trimmed.length === 0) {
    return trimmed;
  }
  return runAstTransform(
    trimmed,
    {
      filename,
      isComponent: false,
      emitRuntimeImport: false,
      runtimeAlias,
    },
    bindings,
    true,
  ).code;
}
