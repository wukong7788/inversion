const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { AgentSessionStore } = require("../lib/agent-session-store");

test("AgentSessionStore - CRUD and index rebuilding", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-session-test-"));

  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const store = new AgentSessionStore({ sessionsDir: tempDir });

  // 1. Initial list should be empty
  assert.deepEqual(store.listConversations(), []);

  // 2. Create conversation
  const conv1 = store.createConversation({ title: "Analysis 1" });
  assert.ok(conv1.id.startsWith("conv_"));
  assert.equal(conv1.title, "Analysis 1");
  assert.deepEqual(conv1.events, []);

  // 3. List should have 1 item
  const list1 = store.listConversations();
  assert.equal(list1.length, 1);
  assert.equal(list1[0].id, conv1.id);
  assert.equal(list1[0].title, "Analysis 1");

  // 4. Append events and save
  conv1.events.push({
    type: "message",
    role: "user",
    content: "What is the best option strategy?",
    createdAt: new Date().toISOString(),
  });
  conv1.events.push({
    type: "message",
    role: "assistant",
    content: "Consider a Put Credit Spread.",
    createdAt: new Date().toISOString(),
  });
  store.saveConversation(conv1);

  // 5. Read back
  const conv1Read = store.getConversation(conv1.id);
  assert.equal(conv1Read.events.length, 2);
  assert.equal(conv1Read.events[0].content, "What is the best option strategy?");

  const list2 = store.listConversations();
  assert.equal(list2[0].messageCount, 2);
  assert.equal(list2[0].lastMessage, "Consider a Put Credit Spread.");
  assert.equal(conv1Read.events[1].cli, "agy");

  // Read a legacy index with no provenance field.
  const { replySource, ...legacyEntry } = list2[0];
  assert.equal(replySource, "agy");
  fs.writeFileSync(path.join(tempDir, "index.json"), JSON.stringify([legacyEntry]));
  assert.equal(store.listConversations()[0].replySource, "agy");

  // 6. Update title
  store.updateTitle(conv1.id, "Options Strategy NVDA");
  assert.equal(store.getConversation(conv1.id).title, "Options Strategy NVDA");
  assert.equal(store.listConversations()[0].title, "Options Strategy NVDA");

  // 7. Rebuild index test (delete index.json)
  fs.unlinkSync(path.join(tempDir, "index.json"));
  const rebuiltList = store.listConversations();
  assert.equal(rebuiltList.length, 1);
  assert.equal(rebuiltList[0].id, conv1.id);
  assert.equal(rebuiltList[0].title, "Options Strategy NVDA");

  // 8. Delete conversation
  const deleted = store.deleteConversation(conv1.id);
  assert.equal(deleted, true);
  assert.equal(store.getConversation(conv1.id), null);
  assert.equal(store.listConversations().length, 0);

  // 9. ID validation safety
  assert.throws(() => store.getConversation("../malicious"), /Invalid session id/);
});

test("AgentSessionStore labels Codex-only sessions and excludes diagnostic messages", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-store-clis-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new AgentSessionStore({ sessionsDir: dir });
  const conversation = store.createConversation();
  conversation.events.push({ type: "message", role: "assistant", cli: null, content: "Error" });
  conversation.events.push({ type: "message", role: "user", cli: "agy", content: "Request" });
  store.saveConversation(conversation);
  assert.equal(store.listConversations()[0].replySource, null);
  conversation.events.push({
    type: "message",
    role: "assistant",
    cli: "codex",
    content: "Codex reply",
  });
  store.saveConversation(conversation);
  assert.equal(store.listConversations()[0].replySource, "codex");
  assert.deepEqual(store.getConversation(conversation.id).events.map((event) => event.cli), [
    null,
    "agy",
    "codex",
  ]);
});

test("AgentSessionStore - pin, archive, sort order, preserved updatedAt, and Agy UUID lookup", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-store-meta-"));
  const store = new AgentSessionStore({ sessionsDir: dir });

  const convOld = store.createConversation({
    title: "Old Conversation",
    agyConversationId: "11111111-2222-3333-4444-555555555555",
  });
  const convRecent = store.createConversation({ title: "Recent Conversation" });
  const convArchived = store.createConversation({ title: "Archived Conversation" });

  convOld.events.push({
    type: "message",
    role: "user",
    content: "use /thesis",
    createdAt: "2026-10-01T10:00:00.000Z",
  });
  convOld.updatedAt = "2026-10-01T10:00:00.000Z";
  store.saveConversation(convOld, { touchUpdatedAt: false });

  convRecent.events.push({
    type: "message",
    role: "user",
    content: "hello",
    createdAt: "2026-10-02T10:00:00.000Z",
  });
  convRecent.updatedAt = "2026-10-02T10:00:00.000Z";
  store.saveConversation(convRecent, { touchUpdatedAt: false });

  convArchived.events.push({
    type: "message",
    role: "user",
    content: "archived note",
    createdAt: "2026-09-01T10:00:00.000Z",
  });
  convArchived.updatedAt = "2026-09-01T10:00:00.000Z";
  store.saveConversation(convArchived, { touchUpdatedAt: false });

  const beforePin = store.getConversation(convOld.id);
  const pinned = store.updateConversation(convOld.id, {
    pinned: true,
    title: "Pinned Thesis",
  });
  assert.equal(pinned.pinned, true);
  assert.equal(pinned.title, "Pinned Thesis");
  assert.ok(pinned.pinnedAt);
  // Pinning/renaming preserves historical updatedAt instead of turning it into "刚刚"
  assert.equal(pinned.updatedAt, beforePin.updatedAt);

  const archived = store.updateConversation(convArchived.id, { archived: true });
  assert.equal(archived.archived, true);
  assert.ok(archived.archivedAt);

  // Lookup by Agy UUID resolves the underlying session record
  const byAgyUuid = store.getConversation("11111111-2222-3333-4444-555555555555");
  assert.ok(byAgyUuid);
  assert.equal(byAgyUuid.id, convOld.id);

  // Sorting: active pinned first, then active non-pinned, then archived last
  const listed = store.listConversations();
  assert.equal(listed[0].id, convOld.id);
  assert.equal(listed[1].id, convRecent.id);
  assert.equal(listed[2].id, convArchived.id);

  // Track tool_call counts from events
  const latestOld = store.getConversation(convOld.id);
  latestOld.events.push({
    type: "tool_call",
    callId: "c1",
    skillId: "ibkr_readonly",
    actionId: "get_market_data",
  });
  store.saveConversation(latestOld);
  const afterTool = store.listConversations().find((item) => item.id === convOld.id);
  assert.equal(afterTool.toolCallCount, 1);

  // Deleting by agyConversationId resolves and deletes the underlying local session
  const targetForAgyDelete = store.getConversation(convRecent.id);
  targetForAgyDelete.agyConversationId = "uuid-delete-via-agy";
  store.saveConversation(targetForAgyDelete, { touchUpdatedAt: false });
  const deletedByAgy = store.deleteConversation("uuid-delete-via-agy");
  assert.equal(deletedByAgy, true);
  assert.equal(store.getConversation(convRecent.id), null);
  assert.equal(
    store.listConversations().some((item) => item.id === convRecent.id),
    false,
  );

  fs.rmSync(dir, { recursive: true, force: true });
});

test("AgentSessionStore - projectId assignment, index rebuild backfill, and project detach", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-store-projects-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const store = new AgentSessionStore({ sessionsDir: dir });
  const convA = store.createConversation({ title: "Legacy Chat" });
  const convB = store.createConversation({ title: "Short Term", projectId: "proj_short" });
  assert.equal(convA.projectId, null);
  assert.equal(convB.projectId, "proj_short");

  // Simulate legacy session file lacking projectId property completely
  const filePathA = path.join(dir, `session_${convA.id}.json`);
  const rawA = JSON.parse(fs.readFileSync(filePathA, "utf8"));
  delete rawA.projectId;
  fs.writeFileSync(filePathA, JSON.stringify(rawA), "utf8");

  const migratedCount = store.assignMissingProjectId("proj_us_discretionary");
  assert.equal(migratedCount, 1);
  assert.equal(store.getConversation(convA.id).projectId, "proj_us_discretionary");
  assert.equal(store.getConversation(convB.id).projectId, "proj_short");

  store.updateConversation(convA.id, { projectId: "proj_short" });
  assert.equal(
    store.listConversations().find((item) => item.id === convA.id).projectId,
    "proj_short",
  );

  const clearedCount = store.clearProjectId("proj_short");
  assert.equal(clearedCount, 2);
  assert.equal(store.getConversation(convA.id).projectId, null);
  assert.equal(store.getConversation(convB.id).projectId, null);
});
