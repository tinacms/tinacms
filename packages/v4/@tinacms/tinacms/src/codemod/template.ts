import ts from 'typescript';
import {
  findProperty,
  hasSpreadOrComputed,
  isBooleanLiteral,
  isObject,
  literalValue,
  type Pass,
  propertyName,
  reportSetting,
} from './pass';
import { NO_SUCH_SETTING, REASONS, TEMPLATE_ACTIONS } from './report';

const isWritten = (
  template: ts.ObjectLiteralExpression,
  setting: string
): boolean => {
  const value = literalValue(template, setting);
  const isUndefined =
    !!value && ts.isIdentifier(value) && value.text === 'undefined';
  return !!findProperty(template, setting) && !isUndefined;
};

/** Lists what a person changes by hand on a template. Edits nothing. */
export const reportTemplate = (
  pass: Pass,
  template: ts.ObjectLiteralExpression,
  name: string | undefined,
  embed: boolean
) => {
  // The spread can hide a setting, such as `ui.defaultItem`.
  if (hasSpreadOrComputed(template)) {
    reportSetting(
      pass,
      template,
      'template',
      name,
      'spread or computed key',
      REASONS.spreadField
    );
  } else if (
    embed &&
    !(isWritten(template, 'key') && isWritten(template, 'label'))
  ) {
    reportSetting(
      pass,
      template,
      'template',
      name,
      'no `key` or `label`',
      REASONS.embed
    );
  }
  for (const property of template.properties) {
    const key = propertyName(property);
    const list = (
      node: ts.Node,
      title: string,
      action = TEMPLATE_ACTIONS.get(title) ?? NO_SUCH_SETTING
    ) => reportSetting(pass, node, 'template', name, title, action);

    if (key === 'match' || key === 'nameOverride') list(property, key);
    else if (key === 'label') {
      const value = literalValue(template, key);
      if (value && isBooleanLiteral(value)) {
        list(property, key, REASONS.label);
      }
    } else if (key === 'ui') {
      const ui = literalValue(template, key);
      if (!isObject(ui)) list(property, key, REASONS.plainObject);
      else if (hasSpreadOrComputed(ui)) list(property, key, REASONS.spread);
      else if (!ui.properties.length) list(property, key, REASONS.delete);
      else {
        for (const inner of ui.properties) {
          list(inner, `ui.${propertyName(inner)}`);
        }
      }
    }
  }
};
