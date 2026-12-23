export function findVoiceMessage(target) {
  if (!target?.closest?.('.message, .message-item, .message-container, .message-content')) return null;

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
        const voices = message.elements.filter((item) => item?.pttElement);
        if (voices.length !== 1) return null;
        return { cachePath: voices[0].pttElement.filePath || '' };
      }
    }
  }
  return null;
}
