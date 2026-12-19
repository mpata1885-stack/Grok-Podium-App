import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  CalendarClock,
  Loader2,
  MessageSquare,
  RotateCcw,
  Send,
  User as UserIcon,
  Zap,
} from 'lucide-react';
import { InstallJob, Technician, Workspace } from '../types/hvac';
import {
  extractTownFromAddress,
  formatDurationDays,
  hasEstimateDeposit,
  toDateString,
} from '../utils/scheduling';

export type ChatModelMode = 'balanced' | 'fast';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  modelUsed?: string;
}

interface DispatchChatViewProps {
  workspace: Workspace | null;
  technicians: Technician[];
  installJobs: InstallJob[];
  getIdToken: () => Promise<string>;
}

const QUICK_PROMPTS = [
  'Which active installs have upcoming "Needs to Be Done By" deadlines?',
  'Which scheduled jobs are Unassigned and which 2-tech crew fits best?',
  'Summarize ready-to-schedule deposits and customer preferred timing notes.',
  'Draft a short, friendly text confirming a 2-tech install appointment.',
];

function formatTimeLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function renderFormattedText(text: string): React.ReactNode {
  const lines = text.split('\n');
  return lines.map((line, lineIdx) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return <div key={lineIdx} className="h-2" />;
    }

    const isBullet = /^[-*•]\s+/.test(trimmed);
    const content = isBullet ? trimmed.replace(/^[-*•]\s+/, '') : line;

    // Safely render **bold** spans without raw HTML injection
    const segments = content.split(/(\*\*[^*]+\*\*)/g);
    const renderedSegments = segments.map((seg, segIdx) => {
      if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
        return (
          <strong key={segIdx} className="font-semibold text-slate-900">
            {seg.slice(2, -2)}
          </strong>
        );
      }
      return <React.Fragment key={segIdx}>{seg}</React.Fragment>;
    });

    if (isBullet) {
      return (
        <div key={lineIdx} className="flex items-start gap-2 pl-1 my-0.5">
          <span className="text-blue-600 font-bold select-none">·</span>
          <span className="flex-1">{renderedSegments}</span>
        </div>
      );
    }

    return (
      <p key={lineIdx} className="leading-relaxed">
        {renderedSegments}
      </p>
    );
  });
}

export const DispatchChatView: React.FC<DispatchChatViewProps> = ({
  workspace,
  technicians,
  installJobs,
  getIdToken,
}) => {
  const storageKey = `dispatchflow_chat_history_v1_${workspace?.id || 'default'}`;

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const raw = window.sessionStorage.getItem(storageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as ChatMessage[];
      return Array.isArray(parsed) ? parsed.slice(-40) : [];
    } catch {
      return [];
    }
  });
  const [modelMode, setModelMode] = useState<ChatModelMode>('balanced');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [lastFailedText, setLastFailedText] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Persist conversation history across tab switches in the current browser session
  useEffect(() => {
    try {
      if (messages.length === 0) {
        window.sessionStorage.removeItem(storageKey);
      } else {
        window.sessionStorage.setItem(storageKey, JSON.stringify(messages.slice(-40)));
      }
    } catch {
      // Ignore storage quota issues
    }
  }, [messages, storageKey]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  // Build compact live dispatch snapshot so Gemini answers using real board state
  const dispatchContext = useMemo(() => {
    const today = toDateString(new Date());
    const techById = new Map(technicians.map((t) => [t.id, t]));
    const activeJobs = installJobs.filter(
      (j) => j.status !== 'completed' && j.status !== 'cancelled'
    );

    const unassignedScheduled = activeJobs.filter(
      (j) => j.startDate.trim() && !j.assignedTechIds.some((id) => techById.has(id))
    );
    const assignedScheduled = activeJobs.filter(
      (j) => j.startDate.trim() && j.assignedTechIds.some((id) => techById.has(id))
    );
    const readyQueue = activeJobs.filter(
      (j) => !j.startDate.trim() && hasEstimateDeposit(j)
    );
    const noDepositQueue = activeJobs.filter(
      (j) => !j.startDate.trim() && !hasEstimateDeposit(j)
    );

    const serializeJob = (j: InstallJob) => ({
      customerName: j.customerName,
      town: extractTownFromAddress(j.address),
      jobType: j.jobType,
      urgency: j.urgency,
      status: j.status,
      startDate: j.startDate || '',
      startTime: j.startTime || '',
      neededByDate: j.neededByDate || '',
      preferredTimingNotes: j.preferredTimingNotes || '',
      durationDays: Number(formatDurationDays(j.durationDays)),
      crewSize: j.crewSize,
      requiredSkills: j.requiredSkills,
      assignedTechs: j.assignedTechIds
        .map((id) => techById.get(id)?.name)
        .filter(Boolean),
      hasDeposit: hasEstimateDeposit(j),
      isFinanced: Boolean(j.isFinanced),
      hasMassSaveRebate: Boolean(j.hasMassSaveRebate),
      massSaveRebateAmount: j.hasMassSaveRebate ? j.massSaveRebateAmount || 0 : 0,
      electrical: j.electrical || '',
      gotUtilities: j.gotUtilities || '',
      soldBy: j.soldBy || '',
      saleAmount: j.saleAmount || 0,
      acceptedEquipment: (j.acceptedEquipment || '').slice(0, 160),
      notes: (j.notes || '').slice(0, 160),
    });

    return {
      today,
      companyName: workspace?.companyName || 'Monomoy Mechanical',
      hqAddress: workspace?.hqAddress || 'Cape Cod, MA',
      counts: {
        totalActiveInstalls: activeJobs.length,
        unassignedScheduled: unassignedScheduled.length,
        assignedScheduled: assignedScheduled.length,
        readyWithDeposit: readyQueue.length,
        awaitingDeposit: noDepositQueue.length,
        completedCount: installJobs.filter((j) => j.status === 'completed').length,
      },
      technicians: technicians.map((t) => ({
        name: t.name,
        role: t.role,
        vanLabel: t.vanLabel,
        status: t.status,
        skills: t.skills,
        daysOff: t.daysOff.slice(0, 10),
      })),
      unassignedScheduledJobs: unassignedScheduled.slice(0, 20).map(serializeJob),
      scheduledJobs: assignedScheduled.slice(0, 30).map(serializeJob),
      readyQueueJobs: readyQueue.slice(0, 25).map(serializeJob),
      awaitingDepositJobs: noDepositQueue.slice(0, 20).map(serializeJob),
    };
  }, [installJobs, technicians, workspace]);

  const sendMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || sending) return;

    setErrorMsg('');
    setLastFailedText(null);

    const userMsg: ChatMessage = {
      id: `u_${Date.now().toString(36)}`,
      role: 'user',
      text: trimmed,
      timestamp: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setSending(true);

    try {
      const token = await getIdToken();
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          mode: modelMode,
          messages: nextHistory.slice(-24).map((m) => ({
            role: m.role,
            text: m.text,
          })),
          dispatchContext,
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        reply?: string;
        modelUsed?: string;
        error?: string;
      };

      if (!res.ok || !payload.reply) {
        throw new Error(payload.error || 'Unable to get a response from the dispatch assistant.');
      }

      const botMsg: ChatMessage = {
        id: `m_${Date.now().toString(36)}`,
        role: 'model',
        text: payload.reply,
        timestamp: new Date().toISOString(),
        modelUsed: payload.modelUsed,
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch (err) {
      // Roll back the unanswered user message into retry state so conversation stays alternating & clean
      setMessages((prev) => prev.filter((m) => m.id !== userMsg.id));
      setLastFailedText(trimmed);
      setInput(trimmed);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not reach the dispatch assistant right now. Please try again.'
      );
    } finally {
      setSending(false);
      textareaRef.current?.focus();
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleClearChat = () => {
    setMessages([]);
    setErrorMsg('');
    setLastFailedText(null);
    try {
      window.sessionStorage.removeItem(storageKey);
    } catch {
      // Ignore storage errors
    }
    textareaRef.current?.focus();
  };

  const deadlineCount = useMemo(
    () =>
      installJobs.filter(
        (j) =>
          j.status !== 'completed' &&
          j.status !== 'cancelled' &&
          Boolean((j.neededByDate || '').trim())
      ).length,
    [installJobs]
  );

  return (
    <div className="max-w-5xl mx-auto flex flex-col h-[calc(100vh-7.5rem)] min-h-[520px] bg-white border border-blue-200 rounded-lg overflow-hidden">
      {/* Top Toolbar */}
      <div className="px-5 py-3.5 bg-blue-50/85 border-b border-blue-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-md bg-blue-600 flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-blue-950 truncate">
              Cape Cod HVAC Dispatch Assistant
            </h2>
            <p className="text-[11px] text-blue-800/80 font-mono tabular-nums truncate">
              Live context: {dispatchContext.counts.totalActiveInstalls} active jobs ·{' '}
              {dispatchContext.counts.unassignedScheduled} unassigned · {deadlineCount} with deadlines
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Speed / Reasoning Model Toggle */}
          <div className="inline-flex items-center p-0.5 bg-white border border-blue-200 rounded-md">
            <button
              type="button"
              onClick={() => setModelMode('balanced')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded transition-colors cursor-pointer ${
                modelMode === 'balanced'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-blue-900/75 hover:text-blue-950'
              }`}
              title="General dispatch planning and scheduling analysis (gemini-4-hydrogen)"
            >
              <MessageSquare className="w-3 h-3" />
              <span>General</span>
            </button>
            <button
              type="button"
              onClick={() => setModelMode('fast')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded transition-colors cursor-pointer ${
                modelMode === 'fast'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-blue-900/75 hover:text-blue-950'
              }`}
              title="Fast responses for quick lookups and text drafts (gemini-3.1-flash-lite)"
            >
              <Zap className="w-3 h-3" />
              <span>Fast</span>
            </button>
          </div>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              disabled={sending}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-blue-800 bg-white border border-blue-200 hover:bg-blue-50 rounded-md transition-colors cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>New Chat</span>
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Message Thread */}
      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4 bg-[#F4F8FC]">
        {messages.length === 0 ? (
          <div className="max-w-2xl mx-auto py-8 space-y-6">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700">
                <CalendarClock className="w-4 h-4" />
                <span>Connected to your live Cape Cod schedule &amp; crew roster</span>
              </div>
              <h3 className="text-base font-bold text-slate-900">
                Ask about crew availability, deadlines, or customer scheduling
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                This assistant reads your active installs, Unassigned dates, &ldquo;Needs to Be Done By&rdquo; deadlines, customer timing notes, and 13-tech skill roster to help you dispatch faster.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={sending}
                  onClick={() => void sendMessage(prompt)}
                  className="p-3.5 text-left bg-white border border-slate-200 hover:border-blue-400 hover:bg-blue-50/30 rounded-md text-xs font-medium text-slate-800 transition-colors cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex items-start gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                {!isUser && (
                  <div className="w-7 h-7 rounded-md bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0 mt-0.5">
                    <Bot className="w-4 h-4 text-blue-700" />
                  </div>
                )}

                <div
                  className={`max-w-[82%] rounded-lg px-4 py-3 text-xs ${
                    isUser
                      ? 'bg-blue-700 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 shadow-2xs'
                  }`}
                >
                  <div
                    className={`flex items-center justify-between gap-4 mb-1 text-[10px] ${
                      isUser ? 'text-blue-100' : 'text-slate-400'
                    }`}
                  >
                    <span className="font-semibold">
                      {isUser ? 'Dispatcher' : 'Dispatch Assistant'}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatTimeLabel(msg.timestamp)}
                    </span>
                  </div>

                  {isUser ? (
                    <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>
                  ) : (
                    <div className="space-y-1">{renderFormattedText(msg.text)}</div>
                  )}
                </div>

                {isUser && (
                  <div className="w-7 h-7 rounded-md bg-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                    <UserIcon className="w-4 h-4 text-slate-700" />
                  </div>
                )}
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex items-start gap-3">
            <div className="w-7 h-7 rounded-md bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0 mt-0.5">
              <Bot className="w-4 h-4 text-blue-700" />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 text-xs text-slate-600 inline-flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700" />
              <span>Checking crew availability and schedule...</span>
            </div>
          </div>
        )}

        <div ref={threadEndRef} />
      </div>

      {/* Error Bar */}
      {errorMsg && (
        <div className="px-5 py-2.5 bg-red-50 border-t border-red-200 flex flex-wrap items-center justify-between gap-2 text-xs text-red-700 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">{errorMsg}</span>
          </div>
          {lastFailedText && (
            <button
              type="button"
              onClick={() => void sendMessage(lastFailedText)}
              className="px-2.5 py-1 text-xs font-semibold text-red-900 bg-white border border-red-300 hover:bg-red-100/60 rounded cursor-pointer shrink-0"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="px-4 py-3 bg-white border-t border-slate-200 flex items-end gap-2.5 shrink-0"
      >
        <textarea
          ref={textareaRef}
          rows={2}
          maxLength={4000}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void sendMessage(input);
            }
          }}
          placeholder="Ask about crew assignments, deadlines, customer timing notes, or draft a scheduling message..."
          className="flex-1 resize-none px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors shrink-0 cursor-pointer"
        >
          {sending ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Send className="w-4 h-4" />
          )}
          <span>Send</span>
        </button>
      </form>
    </div>
  );
};
