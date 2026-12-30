// Runs in every window before the page, and gives the page the few things
// only the app can do. The contract is web/src/app-bridge.ts.

import { contextBridge, ipcRenderer, webUtils } from "electron";

import type { AppBridge } from "../../web/src/app-bridge.ts";

const bridge: AppBridge = {
  pathOf: (file) => webUtils.getPathForFile(file),
  login: () => ipcRenderer.invoke("login"),
  access: () => ipcRenderer.invoke("access"),
  startSignIn: () => ipcRenderer.invoke("sign-in:start"),
  openSignInPage: () => ipcRenderer.send("sign-in:open-page"),
  finishSignIn: () => ipcRenderer.invoke("sign-in:finish"),
  cancelSignIn: () => ipcRenderer.send("sign-in:cancel"),
  useToken: (token) => ipcRenderer.invoke("sign-in:token", token),
  setLook: (choice, ground) => ipcRenderer.send("look", choice, ground),
  onOpenFolder: (listener) => {
    ipcRenderer.on("open-folder", (_event, folder: unknown) => {
      if (typeof folder === "string") listener(folder);
    });
  },
};

contextBridge.exposeInMainWorld("treeGlanceApp", bridge);
