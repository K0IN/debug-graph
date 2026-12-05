<script setup lang="ts">
import type { CallLocation, StackFrameReference } from 'shared/src';
import StacktraceHeader from './components/StacktraceHeader.vue';
import StacktraceMonacoEditor from './components/StacktraceMonacoEditor.vue';

defineProps<{
  traceFrame: CallLocation;
  displayMode?: 'default' | 'executed' | 'fullScope';
}>();

const emit = defineEmits<{
  openFile: [path: string, line: number];
  focusStackFrame: [frame: StackFrameReference];
}>();

function handleOpenFile(path: string, line: number) {
  emit('openFile', path, line);
}

function handleFocusStackFrame(frame: StackFrameReference) {
  emit('focusStackFrame', frame);
}
</script>

<template>
  <vscode-panel-view class="frame-container">
    <StacktraceHeader
      :trace-frame="traceFrame"
      @open-file="handleOpenFile"
      @focus-stack-frame="handleFocusStackFrame"
    />
    <StacktraceMonacoEditor
      style="grid-area: code"
      :trace-frame="traceFrame"
      :display-mode="displayMode"
    />
  </vscode-panel-view>
</template>

<style scoped>
.frame-container {
  display: grid;
  width: 100%;
  outline: 1px solid var(--vscode-panel-border);
  gap: 6px;
  grid-template-areas:
    'path focus'
    'code code';
  grid-template-columns: minmax(0, 1fr) minmax(0, max-content);
  grid-template-rows: auto min-content;
  min-height: 80px;
  /* Prevent collapse */
}
</style>

<style>
.highlight {
  background: rgba(255, 127, 0, 0.2);
}
</style>
