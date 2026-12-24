const { contextBridge, ipcRenderer } = require("electron");

function createIpcSubscription(renderer, channel) {
  const subscriptions = new Set();
  let listening = false;

  const handler = (_event, data) => {
    for (const subscription of [...subscriptions]) subscription.callback(data);
  };

  return (callback) => {
    if (typeof callback !== "function") {
      throw new TypeError(`IPC subscriber for ${channel} must be a function`);
    }
    const subscription = { callback };
    subscriptions.add(subscription);
    if (!listening) {
      renderer.on(channel, handler);
      listening = true;
    }

    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      subscriptions.delete(subscription);
      if (subscriptions.size === 0 && listening) {
        renderer.removeListener(channel, handler);
        listening = false;
      }
    };
  };
}

const subscribeAgentEvent = createIpcSubscription(ipcRenderer, "agent-event");
const subscribeSchedulerEvent = createIpcSubscription(ipcRenderer, "scheduler-event");

contextBridge.exposeInMainWorld("electronAPI", {
  /** Read masked integration credentials without exposing decrypted secrets */
  getIntegrationSettings: () => ipcRenderer.invoke("integration-settings:get"),

  /** Save OS-encrypted integration credentials in Electron userData */
  saveIntegrationSettings: (payload) => ipcRenderer.invoke("integration-settings:save", payload),

  /** Force the renderer to hard-refresh data (triggers window reload) */
  reloadPage: () => ipcRenderer.invoke("reload-page"),

  /** IBKR & Moomoo optional connector IPC */
  ib: {
    getSettings: () => ipcRenderer.invoke("ib:getSettings"),
    saveSettings: (payload) => ipcRenderer.invoke("ib:saveSettings", payload),
    getStatus: () => ipcRenderer.invoke("ib:getStatus"),
    getSnapshot: () => ipcRenderer.invoke("ib:getSnapshot"),
    getMcpAuthStatus: () => ipcRenderer.invoke("ib:getMcpAuthStatus"),
    authorizeMcp: () => ipcRenderer.invoke("ib:authorizeMcp"),
    disconnectMcp: () => ipcRenderer.invoke("ib:disconnectMcp"),
    listMcpTools: (options) => ipcRenderer.invoke("ib:listMcpTools", options),
    callMcpTool: (toolName, args) => ipcRenderer.invoke("ib:callMcpTool", { toolName, args }),
    getMoomooCliStatus: (options) => ipcRenderer.invoke("ib:getMoomooCliStatus", options),
    updateMoomooCli: () => ipcRenderer.invoke("ib:updateMoomooCli"),
    loginMoomooCli: () => ipcRenderer.invoke("ib:loginMoomooCli"),
  },

  /** Multi-broker remote OAuth MCP connector IPC (IBKR / Longbridge / Robinhood) */
  brokerMcp: {
    list: () => ipcRenderer.invoke("brokerMcp:list"),
    getSettings: (brokerId) => ipcRenderer.invoke("brokerMcp:getSettings", brokerId),
    saveSettings: (brokerId, settings) =>
      ipcRenderer.invoke("brokerMcp:saveSettings", { brokerId, settings }),
    getAuthStatus: (brokerId) => ipcRenderer.invoke("brokerMcp:getAuthStatus", brokerId),
    authorize: (brokerId) => ipcRenderer.invoke("brokerMcp:authorize", brokerId),
    disconnect: (brokerId) => ipcRenderer.invoke("brokerMcp:disconnect", brokerId),
    testConnection: (brokerId) => ipcRenderer.invoke("brokerMcp:testConnection", brokerId),
    listTools: (brokerId, options) =>
      ipcRenderer.invoke("brokerMcp:listTools", { brokerId, ...(options || {}) }),
  },

  /** Research Data Directory settings and inspection */
  dataDir: {
    getInfo: () => ipcRenderer.invoke("data-dir:get-info"),
    selectFolder: () => ipcRenderer.invoke("data-dir:select-folder"),
    validate: (dirPath) => ipcRenderer.invoke("data-dir:validate", dirPath),
    save: (payload) => ipcRenderer.invoke("data-dir:save", payload),
    reset: () => ipcRenderer.invoke("data-dir:reset"),
  },

  /** Relaunch application to apply environment/directory changes */
  relaunchApp: () => ipcRenderer.invoke("app:relaunch"),

  /** Screener snapshot refresh IPC */
  screener: {
    refresh: (options) => ipcRenderer.invoke("screener:refresh", options),
  },

  /** Starred Earnings Scheduler IPC */
  scheduler: {
    getSettings: () => ipcRenderer.invoke("scheduler:getSettings"),
    saveSettings: (payload) => ipcRenderer.invoke("scheduler:saveSettings", payload),
    getStatus: () => ipcRenderer.invoke("scheduler:getStatus"),
    getLogs: (options) => ipcRenderer.invoke("scheduler:getLogs", options),
    runNow: (options) => ipcRenderer.invoke("scheduler:runNow", options),
    stopRun: () => ipcRenderer.invoke("scheduler:stopRun"),
    onSchedulerEvent: subscribeSchedulerEvent,
  },

  /** Agent Alpha Runtime IPC */
  agent: {
    listSkills: () => ipcRenderer.invoke("agent:listSkills"),
    getSystemPrompt: () => ipcRenderer.invoke("agent:getSystemPrompt"),
    saveSystemPrompt: (prompt) => ipcRenderer.invoke("agent:saveSystemPrompt", { prompt }),
    listProjects: () => ipcRenderer.invoke("agent:listProjects"),
    createProject: (payload) => ipcRenderer.invoke("agent:createProject", payload),
    updateProject: (projectId, updates) =>
      ipcRenderer.invoke("agent:updateProject", { ...(updates || {}), projectId }),
    deleteProject: (projectId) => ipcRenderer.invoke("agent:deleteProject", { projectId }),
    getProjectPrompt: (projectId) =>
      ipcRenderer.invoke("agent:getProjectPrompt", projectId ? { projectId } : undefined),
    saveProjectPrompt: (prompt, projectId) =>
      ipcRenderer.invoke("agent:saveProjectPrompt", {
        prompt,
        ...(projectId ? { projectId } : {}),
      }),
    getStatus: () => ipcRenderer.invoke("agent:getStatus"),
    getCodexStatus: (refresh) => ipcRenderer.invoke("agent:getCodexStatus", refresh),
    checkAgyUpdate: () => ipcRenderer.invoke("agent:checkAgyUpdate"),
    checkCodexUpdate: () => ipcRenderer.invoke("agent:checkCodexUpdate"),
    getConnectors: () => ipcRenderer.invoke("agent:getConnectors"),
    setConnector: (payload) => ipcRenderer.invoke("agent:setConnector", payload),
    listConversations: () => ipcRenderer.invoke("agent:listConversations"),
    createConversation: (options) => ipcRenderer.invoke("agent:createConversation", options),
    getConversation: (conversationId) =>
      ipcRenderer.invoke("agent:getConversation", conversationId),
    inspectConversation: (conversationId) =>
      ipcRenderer.invoke("agent:inspectConversation", conversationId),
    deleteConversation: (conversationId) =>
      ipcRenderer.invoke("agent:deleteConversation", conversationId),
    updateConversation: (conversationId, update) =>
      ipcRenderer.invoke(
        "agent:updateConversation",
        typeof update === "string"
          ? { conversationId, title: update }
          : { ...(update || {}), conversationId },
      ),
    sendMessage: (conversationId, message, options) =>
      ipcRenderer.invoke("agent:sendMessage", {
        conversationId,
        message,
        cli: options?.cli,
        effort: options?.effort,
        model: options?.model,
        connectors: options?.connectors,
        stageOrder: options?.stageOrder,
      }),
    stopRun: (runId) => ipcRenderer.invoke("agent:stopRun", runId),
    reverifyOptions: (payload) => ipcRenderer.invoke("agent:reverifyOptions", payload),
    onAgentEvent: subscribeAgentEvent,
  },
});
