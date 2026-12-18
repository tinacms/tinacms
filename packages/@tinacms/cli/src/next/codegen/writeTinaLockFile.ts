import path from 'path';
import fs from 'fs-extra';
import { logger } from '../../logger';
import { warnText } from '../../utils/theme';
import type { ConfigManager } from '../config-manager';
import { isPathGitIgnored } from './gitIgnore';

/**
 * Bundle the three codegen outputs under `tina/__generated__/` into the
 * legacy `tina-lock.json` shape that TinaCloud's indexer reads via the
 * `fetchTinaLock` path. A no-op for projects still on the legacy `.tina/`
 * folder layout (those projects don't have a working TinaCloud setup
 * and emit a separate warning in ConfigManager).
 */
export const writeTinaLockFile = async (configManager: ConfigManager) => {
  if (configManager.isUsingLegacyFolder) {
    return;
  }
  const [schemaObject, lookupObject, graphqlSchemaObject] = await Promise.all([
    fs.readJSON(configManager.generatedSchemaJSONPath),
    fs.readJSON(configManager.generatedLookupJSONPath),
    fs.readJSON(configManager.generatedGraphQLJSONPath),
  ]);
  const lockPath = path.join(configManager.tinaFolderPath, 'tina-lock.json');
  await fs.writeFile(
    lockPath,
    JSON.stringify({
      schema: schemaObject,
      lookup: lookupObject,
      graphql: graphqlSchemaObject,
    })
  );

  const relativeLockPath = path.relative(configManager.rootPath, lockPath);
  if (await isPathGitIgnored(configManager.rootPath, relativeLockPath)) {
    logger.warn(
      warnText(
        'WARN: tina/tina-lock.json is ignored by Git. Commit this file so TinaCloud can detect schema changes.'
      )
    );
  }
};
