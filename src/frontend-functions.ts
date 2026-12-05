import type { ComlinkBackendApi, StackFrameReference } from 'shared/src';
import {
    CancellationTokenSource,
    commands,
    debug,
    DebugStackFrame,
    DebugThread,
    Disposable,
    Selection,
    TextEditorRevealType,
    Uri,
    window,
    workspace,
} from 'vscode';
import { getFramePosition } from './inspect/stack-frames';
import { getCurrentValueForPosition } from './inspect';
import { logDebug, logError, logWarn } from './log';

const FRAME_FOCUS_TIMEOUT_MS = 1500;
let pendingFrameFocus = Promise.resolve();

async function showFile(path: string, line: number) {
    try {
        const uri = Uri.from({ scheme: 'file', path });
        const doc = await workspace.openTextDocument(uri);
        const editor = await window.showTextDocument(doc);
        const range = editor.document.lineAt(line ?? 1).range;
        editor.selection = new Selection(range.start, range.end);
        editor.revealRange(range, TextEditorRevealType.InCenter);
    } catch (e) {
        window.showErrorMessage('Error opening file: ' + e);
    }
}

function isTargetThread(
    item: DebugStackFrame | DebugThread | undefined,
    target: StackFrameReference,
): item is DebugStackFrame | DebugThread {
    return item?.session.id === target.sessionId && item.threadId === target.threadId;
}

async function navigateCallStack(command: string): Promise<void> {
    let listener: Disposable | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    // The native navigation commands can return before the extension host sees the new focus.
    const changed = new Promise<void>((resolve) => {
        listener = debug.onDidChangeActiveStackItem(() => resolve());
        timeout = setTimeout(resolve, FRAME_FOCUS_TIMEOUT_MS);
    });
    try {
        await commands.executeCommand(command);
        await changed;
    } finally {
        listener?.dispose();
        clearTimeout(timeout);
    }
}

async function openCallStack(message: string): Promise<void> {
    logWarn(message);
    await commands.executeCommand('workbench.debug.action.focusCallStackView');
    void window.showInformationMessage(message);
}

async function focusStackFrame(target: StackFrameReference): Promise<void> {
    const active = debug.activeStackItem;
    if (!isTargetThread(active, target)) {
        await openCallStack('Select the paused thread for this frame in the VS Code Call Stack.');
        return;
    }
    const frame = getFramePosition(target);
    if (!frame) {
        await openCallStack('This frame is no longer available. Select a frame in the VS Code Call Stack.');
        return;
    }

    function getActiveIndex(): number {
        const item = debug.activeStackItem;
        return isTargetThread(item, target) && 'frameId' in item
            ? getFramePosition({ ...target, frameId: item.frameId })?.index ?? -1
            : -1;
    }

    const targetIndex = frame.index;
    let index = getActiveIndex();
    if (index === targetIndex) {
        return;
    }
    if (frame.skipped) {
        await openCallStack('Expand the hidden frames in the VS Code Call Stack to select this frame.');
        return;
    }

    if (index === -1 || targetIndex === 0) {
        await navigateCallStack('workbench.action.debug.callStackTop');
        index = getActiveIndex();
    }
    if (index !== -1 && index !== targetIndex) {
        const down = index < targetIndex;
        const command = down ? 'workbench.action.debug.callStackDown' : 'workbench.action.debug.callStackUp';
        while (index !== targetIndex) {
            await navigateCallStack(command);
            const next = getActiveIndex();
            const progressed = down ? index < next && next <= targetIndex : targetIndex <= next && next < index;
            if (!progressed) {
                break;
            }
            index = next;
        }
    }

    if (index !== targetIndex) {
        await openCallStack('Select this frame in the VS Code Call Stack.');
    }
}

export const FrontendApi = {
    showFile: async (path: string, line: number) => {
        const start = Date.now();
        logDebug(`FrontendApi.showFile: path=${path}, line=${line}`);
        try {
            await showFile(path, line);
        } finally {
            logDebug(`FrontendApi.showFile completed in ${Date.now() - start}ms`);
        }
    },
    getValueForPosition: async (path: string, line: number, column: number, frameId: number) => {
        const start = Date.now();
        logDebug(`FrontendApi.getValueForPosition: path=${path}, line=${line}, col=${column}, frameId=${frameId}`);
        const source = new CancellationTokenSource();
        // Cancel after timeout to prevent hanging
        setTimeout(() => source.cancel(), 5000);
        try {
            const result = await getCurrentValueForPosition(
                Uri.from({ scheme: 'file', path }),
                line,
                column,
                frameId,
                source.token,
            );
            logDebug(
                `FrontendApi.getValueForPosition completed in ${Date.now() - start}ms, result=${result ? 'found' : 'not found'}`,
            );
            return result;
        } catch (e) {
            logError(`FrontendApi.getValueForPosition failed after ${Date.now() - start}ms:`, e);
            return undefined;
        }
    },
    focusStackFrame: (frame: StackFrameReference) => {
        // Keep repeated clicks from issuing overlapping native navigation commands.
        pendingFrameFocus = pendingFrameFocus.then(() => focusStackFrame(frame)).catch((error) => {
            logError('Failed to focus stack frame:', error);
            void window.showWarningMessage('Could not switch frames. Use the VS Code Call Stack to select a frame.');
        });
        return pendingFrameFocus;
    },
} as ComlinkBackendApi;
