// The only bridge from the page to the shell: whether the pointer is over Mote (a boolean).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('swarmDesktop', {
  overMote: (v) => ipcRenderer.send('over-mote', Boolean(v)),
});
