import ts from 'typescript';
import { findDefineConfig, walkConfig } from './config';
import { applyEdits, type Edit } from './edits';
import { convertFields } from './field';
import { migrateImports } from './imports';
import { newPass, type Pass } from './pass';
import type { Project } from './project';
import { namedByOf, reachedFrom } from './reach';

export const walkProject = (project: Project, configPath: string): Pass => {
  const source = project.program.getSourceFile(configPath)!;
  const { call, v4, types } = findDefineConfig(project, source);
  const reached = reachedFrom(project, configPath);
  const inOf = namedByOf(project.checker, reached.sources);
  const pass = newPass(project, v4, reached, inOf);
  walkConfig(pass, source, call, types);
  convertFields(pass);
  migrateImports(pass);
  return pass;
};

export interface Rewrite {
  file: string;
  source: ts.SourceFile;
  edits: Edit[];
  text: string;
}

const scriptErrors = (file: string, text: string): boolean =>
  !!ts.transpileModule(text, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.Latest,
      jsx: ts.JsxEmit.Preserve,
      allowJs: true,
    },
  }).diagnostics?.length;

/** Each file that the pass changes. Both sides of each one must parse. */
export const rewrites = (pass: Pass): Rewrite[] => {
  const { program, editable } = pass.project;
  for (const source of pass.files) {
    if (
      editable.has(source) &&
      program.getSyntacticDiagnostics(source).length
    ) {
      throw new Error(
        `${source.fileName} does not parse. Fix it. Then run again. The command writes no file.`
      );
    }
  }
  return [...pass.edits].flatMap(([source, edits]) => {
    const text = applyEdits(source.text, edits);
    if (text === source.text) return [];
    if (scriptErrors(source.fileName, text)) {
      throw new Error(
        `The rewrite of ${source.fileName} does not parse. The command writes no file.`
      );
    }
    return [{ file: editable.get(source)!, source, edits, text }];
  });
};
