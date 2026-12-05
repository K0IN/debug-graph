import { useMonaco } from '@guolao/vue-monaco-editor';
import { editor, Range } from 'monaco-editor';
import type { SerializedRange } from 'shared/src';
import { ref, shallowRef } from 'vue';

const lineNumberOffsets = new WeakMap<editor.IStandaloneCodeEditor, number>();

export function useMonacoEditor() {
  const currentEditor = shallowRef<editor.IStandaloneCodeEditor>();
  const contentHeight = ref(0);
  const monaco = useMonaco();

  const MONACO_EDITOR_OPTIONS = {
    minimap: { enabled: false },
    readOnly: true,
    lineNumbers: (lineNumber: number) => String(lineNumber),
    scrollbar: { vertical: 'auto', horizontal: 'auto' },
    scrollBeyondLastLine: false,
    stickyScroll: { enabled: false },
    automaticLayout: true,
    contextmenu: false
  } as editor.IEditorOptions;

  function setEditor(edit: editor.IStandaloneCodeEditor) {
    currentEditor.value = edit;
    contentHeight.value = edit.getContentHeight();
    edit.onDidContentSizeChange((event) => {
      if (event.contentHeightChanged) {
        contentHeight.value = event.contentHeight;
      }
    });
  }

  function setDecorators(editor: editor.IStandaloneCodeEditor, position: SerializedRange) {
    try {
      const currentDecorations = editor.getDecorationsInRange(new Range(1, 1, 9999999, 999999));
      editor.removeDecorations(currentDecorations?.map((e) => e.id) ?? []);
    } catch {
      /* nop */
    }

    const { startLine, startCharacter, endLine, endCharacter } = position;
    editor.createDecorationsCollection([
      {
        range: new Range(
          (startLine ?? 0) + 1,
          startCharacter ?? 1,
          endLine ?? (startLine ?? 0) + 1,
          endCharacter ?? 9999
        ),

        options: {
          isWholeLine: true,
          className: 'highlight'
        }
      }
    ]);
  }

  function setLineNumberOffset(offset: number) {
    const ed = currentEditor.value;
    if (ed) {
      lineNumberOffsets.set(ed, offset);
      ed.updateOptions({
        lineNumbers: (lineNumber: number) => String(lineNumber + (lineNumberOffsets.get(ed) ?? 0))
      });
    }
  }

  return {
    currentEditor,
    contentHeight,
    monaco,
    MONACO_EDITOR_OPTIONS,
    setEditor,
    setDecorators,
    setLineNumberOffset
  };
}
