const fs = require("fs");
const path = require("path");
const { DEFAULT_PROJECT_PROMPT, MAX_PROJECT_PROMPT_LENGTH } = require("./agent-config");

const DEFAULT_MIGRATED_PROJECT_ID = "proj_us_discretionary";
const DEFAULT_MIGRATED_PROJECT_NAME = "中长线期权策略";
const DEFAULT_MIGRATED_PROJECT_ICON = "📈";
const MAX_PROJECT_NAME_LENGTH = 40;
const PROJECT_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

function normalizeProjectIcon(icon) {
  const trimmed = String(icon ?? "").trim();
  return trimmed ? trimmed.slice(0, 8) : "📁";
}

function normalizeProjectName(name) {
  const normalized = String(name ?? "").replace(/[\r\n]+/g, " ").trim();
  if (!normalized) {
    throw new Error("项目名称不能为空");
  }
  if (normalized.length > MAX_PROJECT_NAME_LENGTH) {
    throw new Error(`项目名称不能超过 ${MAX_PROJECT_NAME_LENGTH} 个字符`);
  }
  return normalized;
}

function normalizeProjectPrompt(prompt) {
  const normalized = String(prompt ?? "").replace(/\r\n/g, "\n").trim();
  if (normalized.length > MAX_PROJECT_PROMPT_LENGTH) {
    throw new Error(`Project prompt exceeds ${MAX_PROJECT_PROMPT_LENGTH} characters`);
  }
  return normalized;
}

function writeAtomicJson(targetPath, payload) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(payload, null, 2), "utf8");
  fs.renameSync(tempPath, targetPath);
}

/**
 * Manages Agent Chat project folders, each carrying its own custom instructions prompt.
 * Handles first-run migration archiving legacy conversations and prompt into "美股主观实盘".
 */
class AgentProjectStore {
  constructor({ projectsPath, log = () => {} }) {
    this.projectsPath = projectsPath;
    this.log = log;
  }

  _readState({ throwOnCorrupt = false } = {}) {
    if (!fs.existsSync(this.projectsPath)) {
      return null;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.projectsPath, "utf8"));
      if (!raw || typeof raw !== "object" || !Array.isArray(raw.projects)) {
        throw new Error("Invalid projects.json structure: expected projects array");
      }
      const projects = raw.projects
        .filter((item) => item && typeof item.id === "string" && PROJECT_ID_REGEX.test(item.id))
        .map((item) => ({
          id: item.id,
          name:
            typeof item.name === "string" && item.name.trim()
              ? item.name.trim().slice(0, MAX_PROJECT_NAME_LENGTH)
              : "未命名项目",
          icon: normalizeProjectIcon(item.icon),
          prompt: typeof item.prompt === "string" ? item.prompt : "",
          createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString(),
          updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : new Date().toISOString(),
        }));
      return {
        version: 1,
        migratedLegacyAt:
          typeof raw.migratedLegacyAt === "string" ? raw.migratedLegacyAt : null,
        projects,
      };
    } catch (error) {
      this.log(`[AgentProjectStore] Failed to read projects.json: ${error.message}`);
      if (throwOnCorrupt) {
        throw new Error(`项目配置文件读取或解析失败，已拒绝覆盖：${error.message}`);
      }
      return null;
    }
  }

  _saveState(state) {
    writeAtomicJson(this.projectsPath, {
      version: 1,
      migratedLegacyAt: state.migratedLegacyAt || null,
      projects: state.projects,
    });
  }

  /**
   * Initializes project storage once and migrates any legacy project prompt and
   * ungrouped historical sessions into the default "美股主观实盘" project.
   */
  initializeAndMigrate({ sessionStore = null, legacyProjectPromptPath = null } = {}) {
    const existing = this._readState({ throwOnCorrupt: true });
    if (existing) {
      return existing.projects;
    }

    let initialPrompt = DEFAULT_PROJECT_PROMPT;
    if (legacyProjectPromptPath && fs.existsSync(legacyProjectPromptPath)) {
      try {
        const legacy = JSON.parse(fs.readFileSync(legacyProjectPromptPath, "utf8"));
        if (typeof legacy?.prompt === "string") {
          initialPrompt = legacy.prompt;
        }
      } catch (error) {
        this.log(`[AgentProjectStore] Failed to read legacy project prompt: ${error.message}`);
      }
    }

    const now = new Date().toISOString();
    const migratedProject = {
      id: DEFAULT_MIGRATED_PROJECT_ID,
      name: DEFAULT_MIGRATED_PROJECT_NAME,
      icon: DEFAULT_MIGRATED_PROJECT_ICON,
      prompt: initialPrompt,
      createdAt: now,
      updatedAt: now,
    };

    const nextState = {
      version: 1,
      migratedLegacyAt: now,
      projects: [migratedProject],
    };
    this._saveState(nextState);

    if (sessionStore && typeof sessionStore.assignMissingProjectId === "function") {
      sessionStore.assignMissingProjectId(DEFAULT_MIGRATED_PROJECT_ID);
    }

    return nextState.projects;
  }

  listProjects() {
    const state = this._readState();
    if (!state) return [];
    return state.projects;
  }

  getProject(projectId) {
    if (!projectId || typeof projectId !== "string" || !PROJECT_ID_REGEX.test(projectId)) {
      return null;
    }
    return this.listProjects().find((project) => project.id === projectId) || null;
  }

  createProject({ name, icon = "📁", prompt = "" } = {}) {
    const state = this._readState({ throwOnCorrupt: true }) || {
      version: 1,
      migratedLegacyAt: new Date().toISOString(),
      projects: [],
    };
    const now = new Date().toISOString();
    const id = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const project = {
      id,
      name: normalizeProjectName(name),
      icon: normalizeProjectIcon(icon),
      prompt: normalizeProjectPrompt(prompt),
      createdAt: now,
      updatedAt: now,
    };
    state.projects.push(project);
    this._saveState(state);
    return project;
  }

  updateProject(projectId, updates = {}) {
    if (!projectId || typeof projectId !== "string" || !PROJECT_ID_REGEX.test(projectId)) {
      throw new Error("Invalid project id");
    }
    const state = this._readState({ throwOnCorrupt: true });
    if (!state) return null;
    const idx = state.projects.findIndex((project) => project.id === projectId);
    if (idx === -1) return null;

    const current = state.projects[idx];
    const nextProject = {
      ...current,
      name: Object.hasOwn(updates, "name") ? normalizeProjectName(updates.name) : current.name,
      icon: Object.hasOwn(updates, "icon") ? normalizeProjectIcon(updates.icon) : current.icon,
      prompt: Object.hasOwn(updates, "prompt")
        ? normalizeProjectPrompt(updates.prompt)
        : current.prompt,
      updatedAt: new Date().toISOString(),
    };
    state.projects[idx] = nextProject;
    this._saveState(state);
    return nextProject;
  }

  deleteProject(projectId) {
    if (!projectId || typeof projectId !== "string" || !PROJECT_ID_REGEX.test(projectId)) {
      return false;
    }
    const state = this._readState({ throwOnCorrupt: true });
    if (!state) return false;
    const nextProjects = state.projects.filter((project) => project.id !== projectId);
    if (nextProjects.length === state.projects.length) {
      return false;
    }
    state.projects = nextProjects;
    this._saveState(state);
    return true;
  }
}

module.exports = {
  AgentProjectStore,
  DEFAULT_MIGRATED_PROJECT_ICON,
  DEFAULT_MIGRATED_PROJECT_ID,
  DEFAULT_MIGRATED_PROJECT_NAME,
  MAX_PROJECT_NAME_LENGTH,
};
