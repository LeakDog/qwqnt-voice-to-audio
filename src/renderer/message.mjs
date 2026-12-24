export function findVoiceMessage(target) {
  const row = target?.closest?.('.message, .message-item, .message-container, .message-content');
  if (!row) return null;

  let element = target;
  for (let depth = 0; element && depth < 12; depth++, element = element.parentElement) {
    const raw = element.__vue__ || element.__VUE__;
    if (!raw) continue;
    for (const vnode of Array.isArray(raw) ? raw : [raw]) {
      for (const instance of [vnode, vnode?.parent, vnode?.$parent]) {
        const props = instance?.props || instance?.$props;
        const message = [props?.msgRecord, props?.message, props?.item, props?.messageRecord]
          .find((candidate) => Array.isArray(candidate?.elements));
        if (!message) continue;
        if (Number(message.recallTime) > 0) return null;
        const voices = message.elements.filter((item) => item?.pttElement);
        if (voices.length !== 1) return null;
        const { filePath, fileSize } = voices[0].pttElement;
        const size = typeof fileSize === 'number' || /^\d+$/.test(fileSize ?? '') ? Number(fileSize) : 0;
        return { row, message, element: voices[0], cachePath: filePath || '',
          expectedBytes: Number.isSafeInteger(size) && size > 0 ? size : undefined };
      }
    }
  }
  return null;
}
