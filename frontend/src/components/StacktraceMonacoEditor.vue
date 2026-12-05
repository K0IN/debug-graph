<script setup lang="ts">
import { editor } from 'monaco-editor';
import type { CallLocation } from 'shared/src';
import { computed, watch } from 'vue';
import { useMonacoEditor } from '../composables/useMonacoEditor';
import { useStacktraceManagement } from '../composables/useStacktraceManagement';
import { applyVscodeTheme } from '../theme';

const props = defineProps<{
  traceFrame: CallLocation;
  displayMode?: 'default' | 'executed' | 'fullScope';
}>();

const {
  currentEditor,
  contentHeight,
  monaco,
  MONACO_EDITOR_OPTIONS,
  setEditor: setMonacoEditor,
  setDecorators,
  setLineNumberOffset
} = useMonacoEditor();

const { registerStacktraceEditor, processCodeForDenseMode } = useStacktraceManagement();

const isExecutedMode = computed(() => props.displayMode === 'executed');
const editorHeight = computed(() => {
  const height = Math.max(contentHeight.value, 50);
  return `${props.displayMode === 'fullScope' ? height : Math.min(height, 370)}px`;
});

const code = computed(() => {
  return processCodeForDenseMode(
    props.traceFrame.code,
    props.traceFrame.locationInCode.startLine,
    isExecutedMode.value
  );
});

function setEditor(edit: editor.IStandaloneCodeEditor) {
  setMonacoEditor(edit);
  const monacoInstance = monaco.monacoRef.value;
  if (monacoInstance) applyVscodeTheme(monacoInstance);

  registerStacktraceEditor(edit, props.traceFrame);

  // Monaco applies wrapper height changes on its next layout. Keep the active line in view.
  let lastHeight = edit.getLayoutInfo().height;
  edit.onDidLayoutChange(({ height }) => {
    if (height !== lastHeight) {
      lastHeight = height;
      revealActiveLine(edit);
    }
  });
}

function revealActiveLine(editor: editor.IStandaloneCodeEditor) {
  const line = props.traceFrame.locationInCode.startLine + 1;
  if (isExecutedMode.value) {
    editor.revealLine(line);
  } else {
    editor.revealLineInCenter(line);
  }
}

function setupEditor() {
  const editor = currentEditor.value;
  if (!editor) return;

  const lineOffset = props.traceFrame.fileLocationOffset.startLine - 1;
  setLineNumberOffset(lineOffset);

  setDecorators(editor, props.traceFrame.locationInCode);
  revealActiveLine(editor);
}

watch([currentEditor, code, () => props.displayMode], setupEditor, { flush: 'post' });
</script>

<template>
  <vue-monaco-editor
    class="stacktrace-monaco-editor"
    :value="code"
    :height="editorHeight"
    :options="MONACO_EDITOR_OPTIONS"
    :language="traceFrame.language"
    @mount="setEditor"
  />
</template>

<style scoped>
.stacktrace-monaco-editor {
  min-width: 0;
}
</style>
