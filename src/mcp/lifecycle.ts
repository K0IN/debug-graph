import { createServer, Server } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
    commands,
    Disposable,
    EventEmitter,
    ExtensionContext,
    lm,
    McpHttpServerDefinition,
    Uri,
    window,
    workspace,
} from 'vscode';
import { logError, logInfo, logWarn } from '../log';

const CONFIG_SECTION = 'debug-graph.mcp';
const LOOPBACK = '127.0.0.1';

export function activateMcp(context: ExtensionContext): () => Promise<void> {
    const definitionsChanged = new EventEmitter<void>();
    let provider: Disposable | undefined;
    let listener: { server: Server; configuredPort: number; url: string } | undefined;
    let pending = Promise.resolve();
    let disposed = false;
    const version: string = context.extension.packageJSON.version;

    function advertiseToVSCode(): boolean {
        return workspace.isTrusted && workspace.getConfiguration(CONFIG_SECTION).get('enabled', false);
    }

    function updateProvider(enabled: boolean): void {
        if (!enabled) {
            provider?.dispose();
            provider = undefined;
            return;
        }
        if (
            provider ||
            typeof lm?.registerMcpServerDefinitionProvider !== 'function' ||
            typeof McpHttpServerDefinition !== 'function'
        ) {
            return;
        }
        try {
            provider = lm.registerMcpServerDefinitionProvider('debugGraph.mcpProvider', {
                onDidChangeMcpServerDefinitions: definitionsChanged.event,
                provideMcpServerDefinitions: () => {
                    if (!listener || !advertiseToVSCode()) {
                        return [];
                    }
                    return [new McpHttpServerDefinition('Debug Graph MCP', Uri.parse(listener.url), {}, version)];
                },
            });
        } catch (error) {
            logError('Failed to register Debug Graph MCP with VS Code:', error);
        }
    }

    async function stopListener(): Promise<void> {
        const previous = listener;
        if (!previous) {
            return;
        }
        listener = undefined;
        definitionsChanged.fire();
        await new Promise<void>((resolve) => {
            previous.server.close(() => resolve());
            previous.server.closeAllConnections();
        });
    }

    async function startListener(port: number): Promise<void> {
        const modulePath = join(context.extensionPath, 'dist', 'mcp-server.js');
        const mcpModule = createRequire(modulePath)(modulePath) as {
            handleStreamableHttp: (server: Server, version: string) => void;
        };
        const server = createServer();
        mcpModule.handleStreamableHttp(server, version);
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(port, LOOPBACK, () => {
                server.removeListener('error', reject);
                server.on('error', (error) => logError('Debug Graph MCP HTTP server error:', error));
                resolve();
            });
        });
        const address = server.address();
        if (!address || typeof address === 'string') {
            server.close();
            throw new Error('Debug Graph MCP did not get a localhost address');
        }
        const url = `http://${LOOPBACK}:${address.port}/mcp`;
        listener = { server, configuredPort: port, url };
        logInfo(`Debug Graph MCP listening at ${url}`);
        definitionsChanged.fire();
    }

    function refresh(restart = false): Promise<void> {
        // Configuration changes, restart, and deactivation share one lifecycle queue.
        const operation = pending.then(async () => {
            const advertise = !disposed && advertiseToVSCode();
            const configuredPort = workspace.getConfiguration(CONFIG_SECTION).get('port', 0);
            const validPort = Number.isInteger(configuredPort) && configuredPort >= 0 && configuredPort <= 65535;
            if (!disposed && !validPort) {
                logWarn('Debug Graph MCP port must be an integer from 0 to 65535');
            }
            const port = validPort ? configuredPort : 0;
            const shouldListen = !disposed && workspace.isTrusted && (advertise || port > 0);
            if (!advertise) {
                updateProvider(false);
            }
            if (restart || !shouldListen || listener?.configuredPort !== port) {
                await stopListener();
            }
            if (shouldListen && !listener) {
                await startListener(port);
            }
            if (advertise) {
                updateProvider(true);
            }
        });
        pending = operation.catch((error) => logError('Failed to configure Debug Graph MCP:', error));
        return operation;
    }

    context.subscriptions.push(
        workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration(CONFIG_SECTION)) {
                void refresh();
            }
        }),
        workspace.onDidGrantWorkspaceTrust(() => void refresh()),
        commands.registerCommand('call-graph.restart-mcp', async () => {
            if (disposed) {
                return;
            }
            try {
                await refresh(true);
                if (listener) {
                    void window.showInformationMessage(`Debug Graph MCP listening at ${listener.url}`);
                } else {
                    void window.showWarningMessage(
                        'Enable Debug Graph MCP or set its port in User Settings in a trusted workspace.',
                    );
                }
            } catch (error) {
                void window.showErrorMessage(`Failed to restart Debug Graph MCP: ${error}`);
            }
        }),
    );
    updateProvider(advertiseToVSCode());
    void refresh();

    return async () => {
        disposed = true;
        await refresh();
        definitionsChanged.dispose();
    };
}
