import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { DEFAULT_SKILLS } from "~/types/agent";
import {
  applyQuoteToSections,
  formatMessageWithQuoteSections,
  hasSendableQuoteSections,
  normalizeQuotedText,
  removeQuoteFromSections,
  shouldRemoveQuoteOnBackspace,
  type MessageQuote,
  type QuoteSection,
} from "~/utils/agent-quote";
import { filterAppSkills } from "~/utils/agent-strategy-parser";
import { createImeCompositionTracker, isImeComposingKeyEvent } from "~/utils/ime";

interface UseAgentComposerOptions {
  hasElectron: boolean;
  onClearSelectionQuote: () => void;
}

export type SubmitAgentMessageFn = (rawText: string, clearComposer?: boolean) => Promise<boolean>;

/**
 * Manages the multi-section chat composer, inline quote pills, IME composition tracking,
 * slash-command skill filtering/selection, and keyboard shortcuts.
 */
export function useAgentComposer({ hasElectron, onClearSelectionQuote }: UseAgentComposerOptions) {
  const [composerSections, setComposerSections] = useState<QuoteSection[]>([
    { id: "sec_init", quote: null, comment: "" },
  ]);
  const [activeSectionId, setActiveSectionId] = useState<string>("sec_init");
  const sectionTextareaRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composerImeRef = useRef(createImeCompositionTracker());

  // Slash command and skills state
  const [availableSkills, setAvailableSkills] = useState<SkillManifest[]>(DEFAULT_SKILLS);
  const [isSlashOpen, setIsSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);

  const activeSection =
    composerSections.find((s) => s.id === activeSectionId) ||
    composerSections[composerSections.length - 1] ||
    composerSections[0];
  const activeComment = activeSection?.comment ?? "";
  const hasSendableContent = hasSendableQuoteSections(composerSections);

  const composerSectionsRef = useRef(composerSections);
  composerSectionsRef.current = composerSections;
  const activeSectionIdRef = useRef(activeSectionId);
  activeSectionIdRef.current = activeSectionId;

  const resetComposer = useCallback(() => {
    const freshId = `sec_${Date.now()}`;
    setComposerSections([{ id: freshId, quote: null, comment: "" }]);
    setActiveSectionId(freshId);
  }, []);

  const setSingleInputText = useCallback((text: string) => {
    const current = composerSectionsRef.current;
    if (current.length === 0) {
      const id = `sec_${Date.now()}`;
      setComposerSections([{ id, quote: null, comment: text }]);
      setActiveSectionId(id);
    } else {
      setComposerSections(current.map((sec, idx) => (idx === 0 ? { ...sec, comment: text } : sec)));
    }
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, []);

  const handleApplyQuote = useCallback(
    (quote: MessageQuote) => {
      const normalized = normalizeQuotedText(quote.text);
      if (!normalized) return;
      const quoteObj: MessageQuote = { text: normalized, role: quote.role };

      const { nextSections, targetId } = applyQuoteToSections(
        composerSectionsRef.current,
        activeSectionIdRef.current,
        quoteObj,
        () => `sec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      );
      setComposerSections(nextSections);
      setActiveSectionId(targetId);

      onClearSelectionQuote();
      if (typeof window !== "undefined") {
        window.getSelection()?.removeAllRanges();
        requestAnimationFrame(() => {
          const el = sectionTextareaRefs.current.get(targetId) || inputRef.current;
          el?.focus();
        });
      }
    },
    [onClearSelectionQuote],
  );

  const handleRemoveSectionQuote = useCallback((sectionId: string) => {
    const { nextSections, focusTargetId } = removeQuoteFromSections(
      composerSectionsRef.current,
      sectionId,
    );
    setComposerSections(nextSections);
    if (focusTargetId) {
      setActiveSectionId(focusTargetId);
      requestAnimationFrame(() => {
        const el = sectionTextareaRefs.current.get(focusTargetId);
        el?.focus();
      });
    }
  }, []);

  // Fetch skills from Electron (filtering repository dev-only skills)
  const refreshSkills = useCallback(async () => {
    if (!hasElectron || !window.electronAPI?.agent?.listSkills) return;
    try {
      const skills = await window.electronAPI.agent.listSkills();
      if (skills && skills.length > 0) {
        const appSkills = filterAppSkills(skills);
        if (appSkills.length > 0) {
          setAvailableSkills(appSkills);
        }
      }
    } catch (err) {
      console.error("Failed to list skills:", err);
    }
  }, [hasElectron]);

  useEffect(() => {
    void refreshSkills();
  }, [refreshSkills]);

  const filteredSkills = useMemo(() => {
    const base = availableSkills.length > 0 ? availableSkills : DEFAULT_SKILLS;
    const list = filterAppSkills(base);
    if (!slashQuery) return list;
    const q = slashQuery.toLowerCase();
    return list.filter(
      (s) =>
        s.id.toLowerCase().includes(q) ||
        s.displayName.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q),
    );
  }, [availableSkills, slashQuery]);

  const selectSkill = useCallback((skill: SkillManifest, withExample = false) => {
    const text = withExample && skill.examplePrompt ? skill.examplePrompt : `/${skill.id} `;
    const current = composerSectionsRef.current;
    let targetId = activeSectionIdRef.current;
    if (current.length === 0) {
      targetId = `sec_${Date.now()}`;
      setComposerSections([{ id: targetId, quote: null, comment: text }]);
      setActiveSectionId(targetId);
    } else {
      const activeIdx = current.findIndex((s) => s.id === targetId);
      const targetIdx = activeIdx !== -1 ? activeIdx : current.length - 1;
      targetId = current[targetIdx].id;
      setComposerSections(
        current.map((s, idx) => (idx === targetIdx ? { ...s, comment: text } : s)),
      );
      setActiveSectionId(targetId);
    }
    setIsSlashOpen(false);
    setTimeout(() => {
      const el = sectionTextareaRefs.current.get(targetId) || inputRef.current;
      if (el) {
        el.focus();
        el.selectionStart = text.length;
        el.selectionEnd = text.length;
        el.style.height = "auto";
        el.style.height = Math.min(el.scrollHeight, 160) + "px";
      }
    }, 0);
  }, []);

  const handleSectionInputChange = useCallback((sectionId: string, val: string) => {
    setActiveSectionId(sectionId);
    setComposerSections((prev) =>
      prev.map((s) => (s.id === sectionId ? { ...s, comment: val } : s)),
    );

    const slashMatch = val.match(/^\/([a-zA-Z0-9_-]*)$/);
    if (slashMatch) {
      setSlashQuery(slashMatch[1].toLowerCase());
      setIsSlashOpen(true);
      setSlashIndex(0);
    } else {
      setIsSlashOpen(false);
    }
  }, []);

  const sendWith = useCallback(
    (onSubmitMessage: SubmitAgentMessageFn) => {
      if (!hasSendableQuoteSections(composerSections)) return;
      const outgoingText = formatMessageWithQuoteSections(composerSections);
      if (!outgoingText) return;
      void onSubmitMessage(outgoingText, true);
    },
    [composerSections],
  );

  const handleSectionKeyDown = useCallback(
    (
      e: KeyboardEvent<HTMLTextAreaElement>,
      section: QuoteSection,
      index: number,
      onSubmitMessage: SubmitAgentMessageFn,
    ) => {
      if (isImeComposingKeyEvent(e, composerImeRef.current)) {
        return;
      }

      if (isSlashOpen && filteredSkills.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSlashIndex((prev) => (prev + 1) % filteredSkills.length);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSlashIndex((prev) => (prev - 1 + filteredSkills.length) % filteredSkills.length);
          return;
        }
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          const targetSkill = filteredSkills[slashIndex];
          if (targetSkill) {
            selectSkill(targetSkill, false);
          }
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setIsSlashOpen(false);
          return;
        }
      }

      if (e.key === "Backspace") {
        const el = e.currentTarget;
        if (shouldRemoveQuoteOnBackspace(el.selectionStart, el.selectionEnd)) {
          if (section.quote) {
            e.preventDefault();
            handleRemoveSectionQuote(section.id);
            return;
          }
          if (composerSections.length > 1 && !section.comment) {
            e.preventDefault();
            const prevSec = composerSections[index - 1];
            setComposerSections((prev) => prev.filter((s) => s.id !== section.id));
            if (prevSec) {
              setActiveSectionId(prevSec.id);
              requestAnimationFrame(() => {
                const prevEl = sectionTextareaRefs.current.get(prevSec.id);
                if (prevEl) {
                  prevEl.focus();
                  prevEl.setSelectionRange(prevEl.value.length, prevEl.value.length);
                }
              });
            }
            return;
          }
        }
      }

      if (e.key === "Escape" && section.quote) {
        e.preventDefault();
        handleRemoveSectionQuote(section.id);
        return;
      }

      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendWith(onSubmitMessage);
      }
    },
    [
      composerSections,
      filteredSkills,
      handleRemoveSectionQuote,
      isSlashOpen,
      selectSkill,
      sendWith,
      slashIndex,
    ],
  );

  const getAuditUserPrompt = useCallback(
    () => formatMessageWithQuoteSections(composerSections) || activeComment,
    [activeComment, composerSections],
  );

  return {
    composerSections,
    activeSectionId,
    setActiveSectionId,
    sectionTextareaRefs,
    inputRef,
    composerImeRef,
    activeSection,
    activeComment,
    hasSendableContent,
    isSlashOpen,
    setIsSlashOpen,
    setSlashQuery,
    slashIndex,
    filteredSkills,
    refreshSkills,
    selectSkill,
    resetComposer,
    setSingleInputText,
    handleApplyQuote,
    handleRemoveSectionQuote,
    handleSectionInputChange,
    handleSectionKeyDown,
    sendWith,
    getAuditUserPrompt,
  };
}
