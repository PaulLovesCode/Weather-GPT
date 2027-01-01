"use client";

import { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { MessageCircle, X, Send } from "lucide-react";
import { ChatMessage } from "../types/weather";

interface WeatherGPTDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  messages: ChatMessage[];
  onSendMessage: (message: string) => void;
  loading: boolean;
  currentLocation?: string | null;
}

const SAMPLE_PROMPTS = [
  "What should I wear today?",
  "Will it rain later today?",
  "Is it a good day for outdoor sports?",
  "What will the weather be like for the next 3 days?",
];

export function WeatherGPTDrawer({
  isOpen,
  onClose,
  messages,
  onSendMessage,
  loading,
  currentLocation,
}: WeatherGPTDrawerProps) {
  const [input, setInput] = useState("");
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);
  const previousActiveElement = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Scroll lock, focus management, Escape and focus trap
  useEffect(() => {
    if (!isOpen) return;

    previousActiveElement.current = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 100);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }

      if (e.key !== "Tab") return;
      const container = asideRef.current;
      if (!container) return;

      const focusable = Array.from(
        container.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);

      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (e.shiftKey) {
        if (active === first || !container.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !container.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "";
      previousActiveElement.current?.focus?.();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    messagesEndRef.current?.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
    });
  }, [messages, loading, isOpen]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (input.trim() && !loading) {
      onSendMessage(input.trim());
      setInput("");
    }
  };

  const handlePromptClick = (prompt: string) => {
    if (!loading) {
      onSendMessage(prompt);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 z-40 bg-ink/70 backdrop-blur-sm"
          />

          <motion.aside
            ref={asideRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="weathergpt-drawer-title"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-line bg-shell"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="flex min-w-0 items-start gap-2.5">
                <MessageCircle
                  className="mt-0.5 h-5 w-5 shrink-0 text-beacon"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2
                      id="weathergpt-drawer-title"
                      className="text-base font-semibold text-paper"
                    >
                      Ask about the weather
                    </h2>
                    <span
                      translate="no"
                      className="rounded-md border border-line px-1.5 py-0.5 text-xs text-mist"
                    >
                      WeatherGPT
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-mist">
                    {currentLocation
                      ? `Using the forecast for ${currentLocation}`
                      : "Answers about what to wear, rain, and the days ahead."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close weather assistant"
                className="-mr-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-mist transition-colors hover:bg-white/5 hover:text-paper"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Messages */}
            <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-5">
              {messages.length === 0 ? (
                <div className="flex h-full flex-col justify-center space-y-5">
                  <div className="space-y-1.5">
                    <h3 className="text-base font-medium text-paper">
                      Ask a question about the weather
                    </h3>
                    <p className="text-sm leading-relaxed text-mist">
                      Get a quick answer about temperature, rain, or what to
                      wear today.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <p className="text-sm text-mist">Suggested questions</p>
                    {SAMPLE_PROMPTS.map((prompt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handlePromptClick(prompt)}
                        disabled={loading}
                        className="block min-h-11 w-full rounded-lg border border-line px-3.5 py-3 text-left text-sm text-paper transition-colors hover:border-mist/40 hover:bg-white/[0.03] disabled:opacity-50"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => (
                  <motion.div
                    key={msg.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2 }}
                    className={`flex ${
                      msg.role === "user" ? "justify-end" : "justify-start"
                    }`}
                  >
                    <div
                      className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                        msg.role === "user"
                          ? "rounded-br-sm bg-paper text-ink"
                          : "rounded-bl-sm border border-line bg-ink/60 text-paper"
                      }`}
                    >
                      {msg.content}
                    </div>
                  </motion.div>
                ))
              )}

              {loading && (
                <div className="flex justify-start">
                  <div
                    role="status"
                    className="flex items-center gap-2 rounded-xl rounded-bl-sm border border-line bg-ink/60 px-3.5 py-3 text-sm text-mist"
                  >
                    <span
                      className="flex items-center gap-1"
                      aria-hidden="true"
                    >
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-mist" />
                      <span
                        className="h-1.5 w-1.5 animate-pulse rounded-full bg-mist"
                        style={{ animationDelay: "150ms" }}
                      />
                      <span
                        className="h-1.5 w-1.5 animate-pulse rounded-full bg-mist"
                        style={{ animationDelay: "300ms" }}
                      />
                    </span>
                    Checking the forecast…
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Input */}
            <form onSubmit={handleSubmit} className="border-t border-line p-4">
              <div className="flex items-center gap-2">
                <input
                  ref={inputRef}
                  type="text"
                  name="question"
                  autoComplete="off"
                  aria-label="Ask a question about the weather"
                  placeholder="Ask about today’s weather…"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  className="h-12 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3.5 text-base text-paper placeholder:text-mist focus:border-beacon focus:outline-none focus:ring-2 focus:ring-beacon/20 sm:text-sm"
                />
                <button
                  type="submit"
                  aria-label="Send message"
                  disabled={loading || !input.trim()}
                  className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-lg bg-paper px-4 text-sm font-medium text-ink transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>Send</span>
                </button>
              </div>
            </form>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
