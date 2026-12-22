import { describe, it, expect } from "vitest";
import {
  parseOptionsStrategy,
  summarize,
  formatTime,
  formatRelativeTime,
  formatCompactRelativeTime,
  partitionAndFilterConversations,
  eventsToUIItems,
} from "~/utils/agent-strategy-parser";

describe("agent-strategy-parser", () => {
  describe("parseOptionsStrategy", () => {
    it("returns null for null, empty or invalid inputs", () => {
      expect(parseOptionsStrategy(null)).toBeNull();
      expect(parseOptionsStrategy(undefined)).toBeNull();
      expect(parseOptionsStrategy("")).toBeNull();
      expect(parseOptionsStrategy("not json")).toBeNull();
      expect(parseOptionsStrategy({})).toBeNull();
      expect(parseOptionsStrategy({ other: 123 })).toBeNull();
      expect(
        parseOptionsStrategy({ strategy: "PUT_CREDIT_SPREAD", status: "CANDIDATE" }),
      ).toBeNull();
      expect(
        parseOptionsStrategy({
          symbol: "NVDA",
          strategy: "PUT_CREDIT_SPREAD",
          status: "CANDIDATE",
          matched_rules: "not-an-array",
        }),
      ).toBeNull();
    });

    it("parses direct strategy object", () => {
      const payload = {
        symbol: "NVDA",
        strategy: "PUT_CREDIT_SPREAD",
        status: "CANDIDATE",
        primary_candidate: {
          short_leg: { strike: "115.0", expiry: "2026-10-16" },
        },
      };
      const res = parseOptionsStrategy(payload);
      expect(res).not.toBeNull();
      expect(res?.symbol).toBe("NVDA");
      expect(res?.strategy).toBe("PUT_CREDIT_SPREAD");
      expect(res?.status).toBe("CANDIDATE");
    });

    it("parses JSON stringified payload", () => {
      const payload = JSON.stringify({
        symbol: "TSLA",
        strategy: "PROTECTIVE_PUT",
        status: "WATCH",
      });
      const res = parseOptionsStrategy(payload);
      expect(res).not.toBeNull();
      expect(res?.symbol).toBe("TSLA");
      expect(res?.status).toBe("WATCH");
    });

    it("parses nested result.symbols payload", () => {
      const payload = {
        result: {
          symbols: [
            {
              result_obj: {
                symbol: "AAPL",
                strategy: "LEAP_CALL",
                status: "CANDIDATE",
              },
            },
          ],
        },
      };
      const res = parseOptionsStrategy(payload);
      expect(res).not.toBeNull();
      expect(res?.symbol).toBe("AAPL");
      expect(res?.strategy).toBe("LEAP_CALL");
    });
  });

  describe("summarize", () => {
    it("summarizes primitives and objects correctly", () => {
      expect(summarize(null)).toBe("null");
      expect(summarize(undefined)).toBe("null");
      expect(summarize("short")).toBe("short");
      expect(summarize("a".repeat(100))).toHaveLength(81);
      expect(summarize({})).toBe("{}");
      expect(summarize({ a: 1, b: 2 })).toBe("a: 1, b: 2");
    });
  });

  describe("time formatters", () => {
    it("formats ISO timestamps", () => {
      expect(formatTime("")).toBe("");
      expect(formatTime("2026-10-03T10:00:00Z")).toMatch(/\d{2}:\d{2}:\d{2}/);
      expect(formatRelativeTime("")).toBe("");
      expect(formatRelativeTime(new Date().toISOString())).toBe("刚刚");
    });
  });

  describe("eventsToUIItems", () => {
    it("correctly correlates tool_call with tool_result", () => {
      const now = new Date().toISOString();
      const events: AgentEvent[] = [
        {
          type: "message",
          role: "user",
          content: "Hello",
          createdAt: now,
        },
        {
          type: "tool_call",
          callId: "call_1",
          skillId: "options-advisor",
          actionId: "scan",
          args: { symbol: "NVDA" },
          createdAt: now,
        },
        {
          type: "tool_result",
          callId: "call_1",
          status: "success",
          result: { symbol: "NVDA", strategy: "PUT_CREDIT_SPREAD", status: "CANDIDATE" },
          elapsedMs: 250,
        },
      ];

      const uiItems = eventsToUIItems(events);
      expect(uiItems).toHaveLength(2);
      expect(uiItems[0].kind).toBe("message");
      expect(uiItems[1].kind).toBe("tool_card");
      if (uiItems[1].kind === "tool_card") {
        expect(uiItems[1].result?.status).toBe("success");
        expect(uiItems[1].result?.elapsedMs).toBe(250);
      }
    });
  });

  describe("conversation sidebar helpers", () => {
    it("formats compact relative ages (刚刚, m, h, d, mo, y)", () => {
      const now = Date.parse("2026-11-13T18:00:00.000Z");
      expect(formatCompactRelativeTime("2026-11-13T17:59:40.000Z", now)).toBe("刚刚");
      expect(formatCompactRelativeTime("2026-11-13T17:45:00.000Z", now)).toBe("15m");
      expect(formatCompactRelativeTime("2026-11-13T13:00:00.000Z", now)).toBe("5h");
      expect(formatCompactRelativeTime("2026-11-11T18:00:00.000Z", now)).toBe("2d");
      expect(formatCompactRelativeTime("2026-10-10T18:00:00.000Z", now)).toBe("1mo");
      expect(formatCompactRelativeTime("2025-10-01T18:00:00.000Z", now)).toBe("1y");
    });

    it("partitions pinned/active/archived and filters by title or ID", () => {
      const list = [
        {
          id: "conv_regular_1",
          agyConversationId: null,
          title: "Code Review Request",
          createdAt: "2026-11-13T10:00:00.000Z",
          updatedAt: "2026-11-13T17:45:00.000Z",
          messageCount: 4,
          lastMessage: "done",
          pinned: false,
          archived: false,
        },
        {
          id: "conv_pinned_1",
          agyConversationId: "uuid-9999-aaaa",
          title: "Update Agentchat",
          createdAt: "2026-11-13T09:00:00.000Z",
          updatedAt: "2026-11-13T12:00:00.000Z",
          messageCount: 6,
          lastMessage: "updated",
          pinned: true,
          archived: false,
        },
        {
          id: "conv_archived_99",
          agyConversationId: "uuid-archived-777",
          title: "Old Archived Run",
          createdAt: "2026-10-01T09:00:00.000Z",
          updatedAt: "2026-10-01T09:00:00.000Z",
          messageCount: 2,
          lastMessage: "archived",
          pinned: false,
          archived: true,
        },
      ];

      const all = partitionAndFilterConversations(list, "");
      expect(all.isSearching).toBe(false);
      expect(all.activeConversations.map((c) => c.id)).toEqual(["conv_regular_1", "conv_pinned_1"]);
      expect(all.archivedConversations.map((c) => c.id)).toEqual(["conv_archived_99"]);

      // Searching by internal ID includes matching archived sessions directly in matchedConversations
      const byConvId = partitionAndFilterConversations(list, "conv_archived_99");
      expect(byConvId.isSearching).toBe(true);
      expect(byConvId.matchedConversations.map((c) => c.id)).toEqual(["conv_archived_99"]);

      // Searching by Agy UUID works as well
      const byAgyUuid = partitionAndFilterConversations(list, "uuid-9999");
      expect(byAgyUuid.isSearching).toBe(true);
      expect(byAgyUuid.matchedConversations.map((c) => c.id)).toEqual(["conv_pinned_1"]);
    });
  });
});
