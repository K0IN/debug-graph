import type { DebugProtocol } from '@vscode/debugprotocol';
import type { StackFrameReference } from 'shared/src';
import { debug, Disposable } from 'vscode';

type FramePosition = { index: number; skipped: boolean };
const sessions = new Map<string, Map<number, Map<number, FramePosition>>>();

export function getFramePosition(frame: StackFrameReference): FramePosition | undefined {
    return sessions.get(frame.sessionId)?.get(frame.threadId)?.get(frame.frameId);
}

function isSkipped(hint: string | undefined): boolean {
    return hint === 'subtle' || hint === 'deemphasize';
}

export function trackStackFrames(): Disposable {
    return debug.registerDebugAdapterTrackerFactory('*', {
        createDebugAdapterTracker(session) {
            const requests = new Map<number, DebugProtocol.StackTraceArguments>();
            const threads = new Map<number, Map<number, FramePosition>>();
            sessions.set(session.id, threads);

            function clearFrames(threadId?: number): void {
                if (threadId === undefined) {
                    threads.clear();
                    requests.clear();
                    return;
                }
                threads.delete(threadId);
                for (const [sequence, args] of requests) {
                    if (args.threadId === threadId) {
                        requests.delete(sequence);
                    }
                }
            }

            return {
                onWillReceiveMessage(message: DebugProtocol.StackTraceRequest) {
                    if (message.type === 'request' && message.command === 'stackTrace') {
                        requests.set(message.seq, message.arguments);
                    }
                },
                onDidSendMessage(message: DebugProtocol.ProtocolMessage) {
                    if (message.type === 'event') {
                        const event = message as DebugProtocol.Event;
                        if (event.event === 'stopped') {
                            const { allThreadsStopped, threadId } = (event as DebugProtocol.StoppedEvent).body;
                            clearFrames(allThreadsStopped ? undefined : threadId);
                        } else if (event.event === 'continued') {
                            const { allThreadsContinued, threadId } = (event as DebugProtocol.ContinuedEvent).body;
                            clearFrames(allThreadsContinued === false ? threadId : undefined);
                        }
                        return;
                    }
                    if (message.type !== 'response') {
                        return;
                    }
                    const response = message as DebugProtocol.StackTraceResponse;
                    const args = requests.get(response.request_seq);
                    if (!args) {
                        return;
                    }
                    requests.delete(response.request_seq);
                    if (!response.success || !response.body?.stackFrames) {
                        return;
                    }

                    // Adapters such as Delve can issue different IDs for the same frame on each stackTrace request.
                    const frames = threads.get(args.threadId) ?? new Map<number, FramePosition>();
                    threads.set(args.threadId, frames);
                    response.body.stackFrames.forEach((frame, offset) => {
                        frames.set(frame.id, {
                            index: (args.startFrame ?? 0) + offset,
                            skipped: isSkipped(frame.presentationHint) || isSkipped(frame.source?.presentationHint),
                        });
                    });
                },
                onWillStopSession: () => sessions.delete(session.id),
                onExit: () => sessions.delete(session.id),
            };
        },
    });
}
