import {
    CancellationTokenSource,
    commands,
    debug,
    ExtensionContext,
    WebviewPanel,
    window,
} from 'vscode';
import { ComlinkFrontendApi } from 'shared/src/index';
import { createWebview, getVueFrontendPanelContent } from './webview/content';
import * as Comlink from 'comlink/dist/esm/comlink';
import { getComlinkChannel } from './webview/messaging';
import { getStacktraceInfo } from './debug/callstack-extractor';
import { trackStackFrames } from './inspect/stack-frames';
import { FrontendApi } from './frontend-functions';
import { logInfo, logError, logDebug, showOutputChannel } from './log';
import { activateMcp } from './mcp/lifecycle';

let currentFrontendRpcChannel: Comlink.Remote<ComlinkFrontendApi> | undefined = undefined;
let currentCancellationSource: CancellationTokenSource | undefined = undefined;

async function updateViewWithStackTrace() {
    logDebug('updateViewWithStackTrace started');
    const updateStart = Date.now();
    try {
        if (!currentFrontendRpcChannel) {
            logError('No rpc channel found, cannot update view');
            throw new Error('No rpc channel found');
        }
        currentCancellationSource?.cancel();
        currentCancellationSource = new CancellationTokenSource();

        logDebug('Fetching stacktrace info');
        const result = await getStacktraceInfo(currentCancellationSource.token);
        logDebug(`Stacktrace info fetched, frames: ${result.length}`);
        logDebug('RPC call: setStackTrace to webview');
        const setStackStart = Date.now();
        await currentFrontendRpcChannel.setStackTrace(result);
        logDebug(`RPC call: setStackTrace completed in ${Date.now() - setStackStart}ms`);
        logDebug(`updateViewWithStackTrace completed in ${Date.now() - updateStart}ms`);
    } catch (e: unknown) {
        if ((e as Error).message?.includes('cancell')) {
            logDebug('updateViewWithStackTrace was cancelled');
            return;
        }
        if ((e as Error).message?.includes('debuggee is running')) {
            logDebug('updateViewWithStackTrace: debuggee is running, stack trace not available yet');
            return;
        }
        logError('updateViewWithStackTrace failed:', e);
        window.showErrorMessage('failed to load stacktrace, due to error, please try to open view again. Error: ' + e);
    } finally {
        currentCancellationSource?.dispose();
        currentCancellationSource = undefined;
    }
}

let disposeMcp: (() => Promise<void>) | undefined;

export async function activate(context: ExtensionContext) {
    let currentPanel: WebviewPanel | undefined = undefined;
    let isUpdating = false;
    let isInitializing = false;
    let pendingUpdate = false;

    disposeMcp = activateMcp(context);
    context.subscriptions.push(trackStackFrames());

    const updateView = () => {
        if (!currentPanel || !currentPanel.visible) {
            logDebug('updateView skipped: no panel or not visible');
            return;
        }
        if (isInitializing) {
            logDebug('updateView deferred: panel still initializing');
            pendingUpdate = true;
            return;
        }
        if (isUpdating) {
            logDebug('updateView skipped: already updating');
            return;
        }
        isUpdating = true;
        logDebug('updateView triggered by debug event');
        updateViewWithStackTrace().finally(() => {
            isUpdating = false;
        });
    };

    context.subscriptions.push(debug.onDidStartDebugSession(updateView));
    context.subscriptions.push(debug.onDidChangeActiveStackItem(updateView));
    context.subscriptions.push(debug.onDidChangeActiveDebugSession(updateView));

    context.subscriptions.push(
        commands.registerCommand('call-graph.show-call-graph', async () => {
            try {
                logInfo('Opening call graph panel');
                if (!currentPanel?.webview) {
                    currentPanel = createWebview(context);
                    currentFrontendRpcChannel = undefined;
                    logDebug('Created new webview panel');
                } else {
                    currentPanel.reveal();
                    logDebug('Revealed existing panel');
                }

                isInitializing = true;

                const comlinkChannel = getComlinkChannel(currentPanel.webview, context);
                Comlink.expose(FrontendApi, comlinkChannel);
                logDebug('FrontendApi exposed via Comlink');

                currentFrontendRpcChannel = Comlink.wrap<ComlinkFrontendApi>(comlinkChannel);
                logDebug('Frontend RPC channel created');

                currentPanel.onDidDispose(() => {
                    logDebug('Webview panel disposed');
                    currentCancellationSource?.cancel();
                    currentCancellationSource?.dispose();
                    currentCancellationSource = undefined;
                    currentPanel = undefined;
                    currentFrontendRpcChannel = undefined;
                });

                // Refresh stacktrace when panel becomes visible again
                currentPanel.onDidChangeViewState((e) => {
                    if (e.webviewPanel.visible && !isInitializing && !isUpdating) {
                        logDebug('Panel became visible, refreshing stacktrace');
                        if (debug.activeDebugSession) {
                            updateView();
                        }
                    }
                });

                currentPanel.webview.html = getVueFrontendPanelContent(context, currentPanel);

                // Wait for webview ready signal (with fallback timeout) instead of hardcoded 1s
                const WEBVIEW_READY_TIMEOUT_MS = 3000;
                const webviewReady = new Promise<void>((resolve) => {
                    const disposable = currentPanel!.webview.onDidReceiveMessage(
                        (msg) => {
                            if (
                                msg &&
                                typeof msg === 'object' &&
                                (msg as Record<string, unknown>).type === 'webviewReady'
                            ) {
                                logDebug('Webview ready signal received');
                                disposable.dispose();
                                resolve();
                            }
                        },
                        undefined,
                        context.subscriptions,
                    );
                });
                const readyTimeout = new Promise<void>((resolve) => {
                    setTimeout(() => {
                        logDebug('Webview ready timeout expired, proceeding anyway');
                        resolve();
                    }, WEBVIEW_READY_TIMEOUT_MS);
                });
                await Promise.race([webviewReady, readyTimeout]);

                isInitializing = false;
                if (pendingUpdate) {
                    logDebug('Triggering deferred update from initialization period');
                    pendingUpdate = false;
                    updateView();
                } else if (debug.activeDebugSession) {
                    logInfo('Active debug session found, loading stacktrace');
                    isUpdating = true;
                    try {
                        await updateViewWithStackTrace();
                    } finally {
                        isUpdating = false;
                    }
                } else {
                    logDebug('No active debug session, skipping stacktrace load');
                }
            } catch (e: unknown) {
                logError('Failed to create panel:', e);
                window.showErrorMessage('failed to create panel: ' + e);
            }
        }),
    );

    context.subscriptions.push(
        commands.registerCommand('call-graph.show-output', () => {
            showOutputChannel();
        }),
    );

    context.subscriptions.push(
        window.registerWebviewPanelSerializer('graph-visualization', {
            deserializeWebviewPanel: async (webviewPanel: WebviewPanel, _state: unknown) => {
                logInfo('Deserializing webview panel');
                currentPanel = webviewPanel;
                await commands.executeCommand('call-graph.show-call-graph');
            },
        }),
    );
}

export async function deactivate(): Promise<void> {
    await disposeMcp?.();
    disposeMcp = undefined;
}
