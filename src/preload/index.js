import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('qwqntVoiceToAudio', {
  save: (cachePath, expectedBytes) => ipcRenderer.invoke('qwqnt.voice-to-audio.save', cachePath, expectedBytes),
  read: () => ipcRenderer.invoke('qwqnt.voice-to-audio.read'),
  chooseDirectory: () => ipcRenderer.invoke('qwqnt.voice-to-audio.choose-directory'),
  resetDirectory: () => ipcRenderer.invoke('qwqnt.voice-to-audio.reset-directory'),
  setSampleRate: (rate) => ipcRenderer.invoke('qwqnt.voice-to-audio.sample-rate', rate),
  clearHistory: () => ipcRenderer.invoke('qwqnt.voice-to-audio.clear-history'),
  reveal: (id) => ipcRenderer.invoke('qwqnt.voice-to-audio.reveal', id),
});
