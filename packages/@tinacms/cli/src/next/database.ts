import { createServer, type Server } from 'net';
import {
  Bridge,
  Database,
  FilesystemBridge,
  TinaLevelClient,
  createDatabaseInternal,
} from '@tinacms/graphql';
import { ManyLevelHost } from 'many-level';
import { MemoryLevel } from 'memory-level';
import { pipeline } from 'readable-stream';
import { logger } from '../logger';
import {
  ConfigManager,
  LEGACY_TINA_FOLDER,
  TINA_FOLDER,
} from './config-manager';

export const createDBServer = (port: number): Promise<Server> => {
  const levelHost = new ManyLevelHost(
    // @ts-ignore
    new MemoryLevel<string, Record<string, any>>({
      valueEncoding: 'json',
    })
  );
  const dbServer = createServer(function (socket) {
    // Pipe socket into host stream and vice versa
    return pipeline(socket, levelHost.createRpcStream(), socket, () => {
      // Disconnected
    });
  });
  return new Promise((resolve, reject) => {
    dbServer.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        reject(
          new Error(
            `Tina Dev server is already in use. Datalayer server is busy on port ${port}`
          )
        );
      } else {
        reject(
          new Error(
            `Unable to start the datalayer server on port ${port}: ${err.message}`
          )
        );
      }
    });
    // In containers `localhost` can be ::1 here but only 127.0.0.1 for connect() (#7602).
    dbServer.listen(port, '127.0.0.1', () => resolve(dbServer));
  });
};

export async function createAndInitializeDatabase(
  configManager: ConfigManager,
  datalayerPort: number,
  bridgeOverride?: Bridge
) {
  let database: Database;
  const bridge =
    bridgeOverride ||
    new FilesystemBridge(configManager.rootPath, configManager.contentRootPath);
  if (
    configManager.hasSelfHostedConfig() &&
    configManager.config.contentApiUrlOverride
  ) {
    database = (await configManager.loadDatabaseFile()) as Database;
    database.bridge = bridge;
  } else {
    if (
      configManager.hasSelfHostedConfig() &&
      !configManager.config.contentApiUrlOverride
    ) {
      logger.warn(
        `Found a database config file at ${configManager.printRelativePath(
          configManager.selfHostedDatabaseFilePath
        )} but there was no "contentApiUrlOverride" set. Falling back to built-in datalayer`
      );
    }
    const level = new TinaLevelClient(datalayerPort);
    level.openConnection();
    database = createDatabaseInternal({
      bridge,
      level,
      tinaDirectory: configManager.isUsingLegacyFolder
        ? LEGACY_TINA_FOLDER
        : TINA_FOLDER,
    });
  }

  return database;
}
