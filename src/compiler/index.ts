import type { CompileGrumOptions, CompileGrumResult } from '../types.js';
import { createScopeHash } from './hash.js';
import { parseGrum } from './parse.js';
import { scopeCss } from './scope-css.js';
import { transformJs } from './transform-js.js';
import { transformTemplate } from './transform-tpl.js';

export { createScopeHash } from './hash.js';
export { parseGrum } from './parse.js';
export { scopeCss } from './scope-css.js';
export {
  transformExpression,
  transformJs,
  type BindingKind,
  type TransformJsExtendedResult,
  type TransformJsOptions,
} from './transform-js.js';
export {
  transformTemplate,
  type CompileTemplateOptions,
  type CompileTemplateResult,
} from './transform-tpl.js';

/**
 * Mengompilasi satu file komponen `.grum` menjadi modul ESM JavaScript dan Scoped CSS.
 *
 * @param source - Isi mentah file komponen `.grum`.
 * @param options - Opsi kompilasi berisi `filename`, mode `dev`, dan flag `emitCssImport`.
 * @returns Hasil kompilasi berisi kode JS ESM, CSS yang telah di-scope, dan `scopeClass`.
 */
export function compileGrum(source: string, options: CompileGrumOptions): CompileGrumResult {
  const filename = options.filename;
  const normalizedFilename = filename.replaceAll('\\', '/');
  const scopeClass = createScopeHash(normalizedFilename);
  const parsed = parseGrum(source, filename);

  const css = parsed.style.trim().length > 0 ? scopeCss(parsed.style, scopeClass) : '';

  const scriptResult =
    parsed.script.trim().length > 0
      ? transformJs(parsed.script, {
          filename,
          isTs: parsed.scriptLang === 'ts',
          isComponent: true,
          emitRuntimeImport: false,
        })
      : {
          code: '',
          body: '',
          imports: [] as string[],
          bindings: new Map(),
          usesRuntime: false,
          usesProps: false,
          runtimeAlias: '$',
        };

  const runtimeAlias = scriptResult.runtimeAlias;
  const tplResult = transformTemplate(parsed.template, {
    scopeClass: css.length > 0 ? scopeClass : '',
    bindings: scriptResult.bindings,
    runtimeAlias,
    filename,
  });

  const headerLines: string[] = [];
  if (scriptResult.usesRuntime || tplResult.usesRuntime) {
    headerLines.push(`import * as ${runtimeAlias} from "grumpilan/runtime";`);
  }
  if (css.length > 0 && (options.emitCssImport ?? true)) {
    headerLines.push(`import ${JSON.stringify(`grum-css:${normalizedFilename}`)};`);
  }
  headerLines.push(...scriptResult.imports);

  const componentBodyLines: string[] = [];
  if (scriptResult.body.length > 0) {
    componentBodyLines.push(
      scriptResult.body
        .split('\n')
        .map((line) => (line.length > 0 ? `  ${line}` : line))
        .join('\n'),
    );
  }
  componentBodyLines.push(`  ${tplResult.code}`);

  const jsParts: string[] = [];
  if (headerLines.length > 0) {
    jsParts.push(headerLines.join('\n'));
  }
  jsParts.push(`export default function (__props = {}) {\n${componentBodyLines.join('\n\n')}\n}`);

  return {
    js: jsParts.join('\n\n'),
    css,
    scopeClass,
  };
}
