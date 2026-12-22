const fs = require("fs");
const path = require("path");

const ID_REGEX = /^[a-zA-Z0-9_-]+$/;

function normalizeProjectId(value) {
  return typeof value === "string" && ID_REGEX.test(value) ? value : null;
}

function restoreLegacyReplyClis(conversation) {
  if (!Array.isArray(conversation.events)) return conversation;
  conversation.events = conversation.events.map((event) =>
    event?.type === "message" && event.role === "assistant" && !Object.hasOwn(event, "cli")
      ? { ...event, cli: "agy" }
      : event,
  );
  return conversation;
}

function sortConversationSummaries(a, b) {
  const aPinned = Boolean(a?.pinned);
  const bPinned = Boolean(b?.pinned);
  if (aPinned !== bPinned) return aPinned ? -1 : 1;
  if (aPinned && bPinned) {
    const aPinTime = Date.parse(a?.pinnedAt || a?.updatedAt || 0) || 0;
    const bPinTime = Date.parse(b?.pinnedAt || b?.updatedAt || 0) || 0;
    if (aPinTime !== bPinTime) return bPinTime - aPinTime;
  }
  const aTime = Date.parse(a?.updatedAt || a?.createdAt || 0) || 0;
  const bTime = Date.parse(b?.updatedAt || b?.createdAt || 0) || 0;
  return bTime - aTime;
}

class AgentSessionStore {
  /**
   * @param {Object} options
   * @param {string} options.sessionsDir Absolute directory path for storing sessions
   * @param {Function} [options.log] Optional logger function
   */
  constructor({ sessionsDir, log = () => {} }) {
    this.sessionsDir = sessionsDir;
    this.log = log;
    this.indexPath = path.join(this.sessionsDir, "index.json");
    this._ensureDir();
  }

  _ensureDir() {
    try {
      if (!fs.existsSync(this.sessionsDir)) {
        fs.mkdirSync(this.sessionsDir, { recursive: true });
      }
    } catch (err) {
      this.log(`[AgentSessionStore] Failed to ensure sessions dir: ${err.message}`);
    }
  }

  _assertValidId(id) {
    if (!id || typeof id !== "string" || !ID_REGEX.test(id)) {
      throw new Error(`Invalid session id: ${id}`);
    }
  }

  _getSessionFilePath(id) {
    this._assertValidId(id);
    return path.join(this.sessionsDir, `session_${id}.json`);
  }

  _toSummary(conv) {
    const events = Array.isArray(conv?.events) ? conv.events : [];
    const messages = events.filter((e) => e.type === "message");
    const replies = messages.filter((event) => event.role === "assistant");
    const hasAgy = replies.some((event) => event.cli === "agy" || !Object.hasOwn(event, "cli"));
    const hasCodex = replies.some((event) => event.cli === "codex");
    const lastMsg = messages.length > 0 ? String(messages[messages.length - 1].content || "") : "";
    const toolCalls = events.filter((e) => e.type === "tool_call");
    const createdAt = conv.createdAt || conv.updatedAt || new Date().toISOString();
    const updatedAt = conv.updatedAt || createdAt;
    const pinned = Boolean(conv?.pinned);
    const archived = Boolean(conv?.archived);
    return {
      id: conv.id,
      title: conv.title || "New Chat",
      createdAt,
      updatedAt,
      agyConversationId: conv.agyConversationId || null,
      projectId: normalizeProjectId(conv?.projectId),
      replySource: hasAgy && hasCodex ? "mixed" : hasAgy ? "agy" : hasCodex ? "codex" : null,
      messageCount: messages.length,
      toolCallCount: toolCalls.length,
      lastMessage: lastMsg.slice(0, 100),
      pinned,
      pinnedAt: pinned && typeof conv?.pinnedAt === "string" ? conv.pinnedAt : null,
      archived,
      archivedAt: archived && typeof conv?.archivedAt === "string" ? conv.archivedAt : null,
    };
  }

  _normalizeIndexEntry(entry) {
    const createdAt = entry.createdAt || entry.updatedAt || new Date().toISOString();
    const updatedAt = entry.updatedAt || createdAt;
    const pinned = Boolean(entry?.pinned);
    const archived = Boolean(entry?.archived);
    return {
      id: entry.id,
      title: entry.title || "New Chat",
      createdAt,
      updatedAt,
      agyConversationId: entry.agyConversationId || null,
      projectId: normalizeProjectId(entry?.projectId),
      replySource: ["agy", "codex", "mixed"].includes(entry.replySource) ? entry.replySource : null,
      messageCount: Number.isFinite(Number(entry?.messageCount)) ? Number(entry.messageCount) : 0,
      toolCallCount: Number.isFinite(Number(entry?.toolCallCount))
        ? Number(entry.toolCallCount)
        : 0,
      lastMessage: typeof entry.lastMessage === "string" ? entry.lastMessage : "",
      pinned,
      pinnedAt: pinned && typeof entry?.pinnedAt === "string" ? entry.pinnedAt : null,
      archived,
      archivedAt: archived && typeof entry?.archivedAt === "string" ? entry.archivedAt : null,
    };
  }

  _readSessionFileDirect(id) {
    try {
      const filePath = this._getSessionFilePath(id);
      if (!fs.existsSync(filePath)) return null;
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && !parsed.id) {
        parsed.id = id;
      }
      return parsed ? restoreLegacyReplyClis(parsed) : null;
    } catch (err) {
      this.log(`[AgentSessionStore] Failed to read conversation ${id}: ${err.message}`);
      return null;
    }
  }

  /**
   * Reads or reconstructs index of all conversations
   * @returns {Array<Object>} List of conversation summaries
   */
  listConversations() {
    this._ensureDir();
    try {
      if (fs.existsSync(this.indexPath)) {
        const raw = fs.readFileSync(this.indexPath, "utf8");
        const parsed = JSON.parse(raw);
        if (
          Array.isArray(parsed) &&
          parsed.every(
            (entry) =>
              !entry ||
              (Object.hasOwn(entry, "replySource") && Object.hasOwn(entry, "projectId")),
          )
        ) {
          return parsed
            .filter((item) => item && typeof item.id === "string" && ID_REGEX.test(item.id))
            .map((item) => this._normalizeIndexEntry(item))
            .sort(sortConversationSummaries);
        }
      }
    } catch (err) {
      this.log(`[AgentSessionStore] Error reading index.json, rebuilding: ${err.message}`);
    }

    return this.rebuildIndex();
  }

  /**
   * Rebuilds index.json from existing session_*.json files
   */
  rebuildIndex() {
    this._ensureDir();
    const summaries = [];
    try {
      const files = fs.readdirSync(this.sessionsDir);
      for (const file of files) {
        if (file.startsWith("session_") && file.endsWith(".json")) {
          const filePath = path.join(this.sessionsDir, file);
          try {
            const content = JSON.parse(fs.readFileSync(filePath, "utf8"));
            const fallbackId = file.slice("session_".length, -".json".length);
            const resolvedId =
              content && typeof content.id === "string" && ID_REGEX.test(content.id)
                ? content.id
                : ID_REGEX.test(fallbackId)
                  ? fallbackId
                  : null;
            if (content && resolvedId) {
              summaries.push(this._toSummary(restoreLegacyReplyClis({ ...content, id: resolvedId })));
            }
          } catch (e) {
            this.log(`[AgentSessionStore] Skipping corrupt session file ${file}: ${e.message}`);
          }
        }
      }
    } catch (err) {
      this.log(`[AgentSessionStore] Failed to scan session files: ${err.message}`);
    }

    summaries.sort(sortConversationSummaries);
    this._writeIndex(summaries);
    return summaries;
  }

  _writeIndex(summaries) {
    try {
      const tmpPath = `${this.indexPath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(summaries, null, 2), "utf8");
      fs.renameSync(tmpPath, this.indexPath);
    } catch (err) {
      this.log(`[AgentSessionStore] Failed to write index.json: ${err.message}`);
    }
  }

  /**
   * Retrieves full conversation object by internal session ID or external agyConversationId
   * @param {string} id
   * @returns {Object|null}
   */
  getConversation(id) {
    this._assertValidId(id);
    const direct = this._readSessionFileDirect(id);
    if (direct) return direct;

    const matchByAgy = this.listConversations().find((item) => item.agyConversationId === id);
    if (matchByAgy && matchByAgy.id !== id) {
      return this._readSessionFileDirect(matchByAgy.id);
    }
    return null;
  }

  /**
   * Creates a new conversation
   * @param {Object} [params]
   * @param {string} [params.title]
   * @param {string} [params.agyConversationId]
   * @returns {Object} Created conversation object
   */
  createConversation({ title = "New Chat", agyConversationId = null, projectId = null } = {}) {
    this._ensureDir();
    const now = new Date().toISOString();
    const id = `conv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const conversation = {
      id,
      title,
      agyConversationId,
      projectId: normalizeProjectId(projectId),
      pinned: false,
      pinnedAt: null,
      archived: false,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
      events: [],
    };

    const filePath = this._getSessionFilePath(id);
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(conversation, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);

    const summaries = this.listConversations().filter((s) => s.id !== id);
    summaries.unshift(this._toSummary(conversation));
    summaries.sort(sortConversationSummaries);
    this._writeIndex(summaries);

    return conversation;
  }

  /**
   * Saves or updates an entire conversation
   * @param {Object} conversation
   * @param {Object} [options]
   * @param {boolean} [options.touchUpdatedAt=true]
   */
  saveConversation(conversation, options = {}) {
    if (!conversation || !conversation.id) throw new Error("Invalid conversation object");
    this._assertValidId(conversation.id);
    this._ensureDir();

    const touchUpdatedAt = options?.touchUpdatedAt !== false;
    if (touchUpdatedAt || !conversation.updatedAt) {
      conversation.updatedAt = new Date().toISOString();
    }
    conversation.pinned = Boolean(conversation.pinned);
    conversation.pinnedAt =
      conversation.pinned && typeof conversation.pinnedAt === "string" ? conversation.pinnedAt : null;
    conversation.archived = Boolean(conversation.archived);
    conversation.archivedAt =
      conversation.archived && typeof conversation.archivedAt === "string"
        ? conversation.archivedAt
        : null;
    conversation.projectId = normalizeProjectId(conversation.projectId);

    const filePath = this._getSessionFilePath(conversation.id);
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(conversation, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);

    // Update index summary
    const summaries = this.listConversations();
    const existingIndex = summaries.findIndex((s) => s.id === conversation.id);
    const summary = this._toSummary(conversation);

    if (existingIndex >= 0) {
      summaries[existingIndex] = summary;
    } else {
      summaries.unshift(summary);
    }
    summaries.sort(sortConversationSummaries);
    this._writeIndex(summaries);
  }

  /**
   * Updates conversation metadata (title, pinned, archived) without altering updatedAt
   * @param {string} id
   * @param {Object} updates
   * @returns {Object|null}
   */
  updateConversation(id, updates = {}) {
    const conv = this.getConversation(id);
    if (!conv) return null;

    if (typeof updates.title === "string") {
      conv.title = updates.title.trim() || "New Chat";
    }
    if (typeof updates.pinned === "boolean") {
      conv.pinned = updates.pinned;
      conv.pinnedAt = updates.pinned ? conv.pinnedAt || new Date().toISOString() : null;
    }
    if (typeof updates.archived === "boolean") {
      conv.archived = updates.archived;
      conv.archivedAt = updates.archived ? conv.archivedAt || new Date().toISOString() : null;
    }
    if (Object.hasOwn(updates, "projectId")) {
      conv.projectId = normalizeProjectId(updates.projectId);
    }

    this.saveConversation(conv, { touchUpdatedAt: false });
    return this._toSummary(conv);
  }

  _updateAllSessionProjectIds(predicate, nextProjectId) {
    this._ensureDir();
    const normalizedNext = normalizeProjectId(nextProjectId);
    let updatedCount = 0;
    try {
      const files = fs.readdirSync(this.sessionsDir);
      for (const file of files) {
        if (!file.startsWith("session_") || !file.endsWith(".json")) continue;
        const filePath = path.join(this.sessionsDir, file);
        try {
          const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
          if (!parsed || !predicate(parsed)) continue;
          parsed.projectId = normalizedNext;
          const tmpPath = `${filePath}.tmp`;
          fs.writeFileSync(tmpPath, JSON.stringify(parsed, null, 2), "utf8");
          fs.renameSync(tmpPath, filePath);
          updatedCount += 1;
        } catch (err) {
          this.log(`[AgentSessionStore] Failed updating projectId in ${file}: ${err.message}`);
        }
      }
      if (updatedCount > 0) {
        this.rebuildIndex();
      }
    } catch (err) {
      this.log(`[AgentSessionStore] Failed scanning sessions for project update: ${err.message}`);
    }
    return updatedCount;
  }

  /**
   * One-time migration helper assigning legacy sessions without `projectId` to the default project.
   */
  assignMissingProjectId(defaultProjectId) {
    const resolved = normalizeProjectId(defaultProjectId);
    if (!resolved) return 0;
    return this._updateAllSessionProjectIds(
      (conv) => !Object.hasOwn(conv, "projectId") || conv.projectId === undefined,
      resolved,
    );
  }

  /**
   * Detaches all sessions from a deleted project while keeping conversation files intact.
   */
  clearProjectId(projectId) {
    const resolved = normalizeProjectId(projectId);
    if (!resolved) return 0;
    return this._updateAllSessionProjectIds((conv) => conv.projectId === resolved, null);
  }

  /**
   * Updates conversation title
   * @param {string} id
   * @param {string} title
   */
  updateTitle(id, title) {
    return Boolean(this.updateConversation(id, { title }));
  }

  /**
   * Deletes a conversation by internal ID or external agyConversationId
   * @param {string} id
   * @returns {boolean}
   */
  deleteConversation(id) {
    this._assertValidId(id);
    try {
      let resolvedId = id;
      const directPath = this._getSessionFilePath(id);
      if (!fs.existsSync(directPath)) {
        const matchByAgy = this.listConversations().find((item) => item.agyConversationId === id);
        if (matchByAgy?.id) {
          this._assertValidId(matchByAgy.id);
          resolvedId = matchByAgy.id;
        }
      }
      const filePath = this._getSessionFilePath(resolvedId);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      const summaries = this.listConversations().filter((s) => s.id !== resolvedId);
      this._writeIndex(summaries);
      return true;
    } catch (err) {
      this.log(`[AgentSessionStore] Failed to delete conversation ${id}: ${err.message}`);
      return false;
    }
  }
}

module.exports = { AgentSessionStore };
