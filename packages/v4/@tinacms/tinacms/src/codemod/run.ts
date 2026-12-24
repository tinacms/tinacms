import ts from 'typescript';
import { findDefineConfig, walkConfig } from './config';
import { applyEdits, type Edit } from './edits';
import { migrateImports } from './imports';
import { newPass, type Pass } from './pass';
import type { Project } from './project';

/** Follows the schema from the config's default export, and collects edits. */
export const walkProject = (project: Project, configPath: string): Pass => {
  const source = project.program.getSourceFile(configPath)!;
  const { call, v4 } = findDefineConfig(project, source);
  const pass = newPass(project, v4);
  walkConfig(pass, source, call);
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
        `${source.fileName} does not parse. Fix it, then run again. No file was written.`
      );
    }
  }
  return [...pass.edits].flatMap(([source, edits]) => {
    const text = applyEdits(source.text, edits);
    if (text === source.text) return [];
    if (scriptErrors(source.fileName, text)) {
      throw new Error(
        `The rewrite of ${source.fileName} would not parse. No file was written.`
      );
    }
    return [{ file: editable.get(source)!, source, edits, text }];
  });
};
