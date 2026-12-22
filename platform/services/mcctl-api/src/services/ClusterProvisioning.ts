import {
  createSpecDocument, parseCreateServerConfig, RuntimeUnavailableError, ServerName, ServerSpecError, ServerStartError,
  type IContainerRuntimePort, type ICreateServerUseCase, type IServerSpecRepository,
} from '@minecraft-docker/shared';

/** The cluster owns DNS and PVC assignment. No host registration or file imports. */
export function clusterProvisioning(
  specs: IServerSpecRepository,
  runtime: IContainerRuntimePort,
  worldExists: (name: string) => Promise<boolean>,
) {
  const create: ICreateServerUseCase = {
    async execute() {
      throw new Error('The management API requires an explicit server configuration');
    },
    async executeWithConfig(config, run) {
      const { name, server, createOptions, versionToWrite } = parseCreateServerConfig(config);
      if (config.worldName && !(await worldExists(config.worldName))) {
        throw new ServerSpecError('invalid_spec', 'World not found', config.name);
      }
      const doc = createSpecDocument(name, createOptions, versionToWrite);
      doc.world.storage = 'data';
      run?.onProgress?.('creating', 'Provisioning server resources');
      await specs.write(doc, { create: true });
      if (createOptions.autoStart !== false) {
        run?.onProgress?.('starting', 'Starting server');
        const result = await runtime.start(name);
        if (!result.success) throw new ServerStartError(server, result.error ?? 'Start failed');
      }
      return server;
    },
  };

  async function deprovision(name: string, options?: { deleteWorld?: boolean }) {
    if (options?.deleteWorld) throw new ServerSpecError('invalid_spec', 'World deletion is disabled', name);
    await specs.delete(name, { dryRun: true, deleteWorld: false });
    const removed = await runtime.remove(ServerName.fromExisting(name));
    if (!removed.success) {
      if (removed.reason === 'unavailable') throw new RuntimeUnavailableError('Kubernetes API unavailable');
      throw new ServerSpecError('conflict', 'Server changed during removal. Retry deletion.', name);
    }
    return specs.delete(name, { deleteWorld: false });
  }

  return { create, deprovision };
}
