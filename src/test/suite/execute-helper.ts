import * as assert from 'assert';
import * as vscode from 'vscode';

export async function executeWithBreakpoints(debugConfig: vscode.DebugConfiguration, breakpoints: vscode.SourceBreakpoint[], timeoutMs = 60_000) {
  vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
  vscode.debug.addBreakpoints(breakpoints);

  let subscription: vscode.Disposable | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const onStackItemChanged = new Promise<void>((resolve, reject) => {
    subscription = vscode.debug.onDidChangeActiveStackItem((item) => {
      if (item && 'frameId' in item && item.session.name === debugConfig.name) {
        resolve();
      }
    });
    timeout = setTimeout(() => reject(new Error('Timed out waiting for a paused stack frame')), timeoutMs);
  });

  try {
    const started = vscode.debug.startDebugging(undefined, debugConfig).then((success) => {
      assert.ok(success, 'Failed to start debugging');
    });
    await Promise.all([started, onStackItemChanged]);
  } finally {
    subscription?.dispose();
    clearTimeout(timeout);
  }
}
