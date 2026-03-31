import { useState, useRef, useEffect, useCallback } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { Send, Plus, Bot, Copy, Check, Trash2, Upload } from "lucide-react";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
}

interface Conversation {
  id: string;
  title: string;
  messages: Message[];
}

const SKILL_TEMPLATES = [
  { label: "通用助手", prompt: "你是一个聪明、幽默、乐于助人的中文AI助手。" },
  { label: "Java 专家", prompt: "你是一名资深 Java Spring Boot 工程师，回答专业且注重最佳实践。" },
  { label: "代码助手", prompt: "你是一个代码生成专家，生成高质量、可直接运行的代码，并附带中文注释。" },
  { label: "文案专家", prompt: "你是一个专业的营销文案和产品文案撰写专家。" },
  { label: "英语翻译", prompt: "你是一名优秀的英语翻译和润色专家，请帮我翻译和优化英文。" },
];

function App() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [currentConvId, setCurrentConvId] = useState<string>("");
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [streamingContent, setStreamingContent] = useState("");
  const [selectedSkill, setSelectedSkill] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [currentDocumentName, setCurrentDocumentName] = useState<string>(""); // 当前上传的文档名

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const eventSourceRef = useRef<EventSource | null>(null);

  const currentConversation = conversations.find(c => c.id === currentConvId) || 
    { id: "", title: "新对话", messages: [] };

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [currentConversation.messages, streamingContent, scrollToBottom]);

  // 页面加载时获取所有会话
  useEffect(() => {
    loadAllConversations();
  }, []);

  // 切换会话时加载历史
  useEffect(() => {
    if (currentConvId) loadHistory(currentConvId);
  }, [currentConvId]);

  const loadAllConversations = async () => {
    try {
      const res = await fetch("http://localhost:8080/ai/conversations");
      if (res.ok) {
        const data = await res.json();
        const formatted = data.map((c: any) => ({
          id: c.id,
          title: c.title || "新对话",
          messages: [],
        }));
        setConversations(formatted);
        if (formatted.length > 0) setCurrentConvId(formatted[0].id);
      }
    } catch (err) {
      console.error("加载会话列表失败", err);
    }
  };

  const loadHistory = async (convId: string) => {
    try {
      const res = await fetch(`http://localhost:8080/ai/history/${convId}`);
      if (res.ok) {
        const history = await res.json();
        setConversations(prev =>
          prev.map(conv =>
            conv.id === convId
              ? {
                  ...conv,
                  messages: history.map((m: any) => ({
                    id: (m.id || Date.now() + Math.random()).toString(),
                    role: m.role as "user" | "assistant",
                    content: m.content || "",
                  })),
                }
              : conv
          )
        );
      }
    } catch (err) {
      console.error("加载历史失败", err);
    }
  };

  // ==================== 文件上传 ====================
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.name.endsWith(".txt") && !file.name.endsWith(".md")) {
      alert("目前仅支持 .txt 和 .md 文件");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);

    try {
      const res = await fetch("http://localhost:8080/ai/upload", {
        method: "POST",
        body: formData,
      });

      const result = await res.text();
      if (res.ok) {
        setCurrentDocumentName(file.name);
        alert(`✅ 上传成功：${file.name}`);
      } else {
        alert("上传失败：" + result);
      }
    } catch (err) {
      alert("上传失败，请检查后端是否启动");
    }
  };

  // ==================== 发送消息 ====================
  const sendMessage = async () => {
    if (!input.trim() || isLoading) return;

    const userMessage: Message = {
      id: Date.now().toString(),
      role: "user",
      content: input.trim(),
    };

    setConversations(prev =>
      prev.map(conv =>
        conv.id === currentConvId
          ? {
              ...conv,
              messages: [...conv.messages, userMessage],
              title: conv.messages.length === 0 ? input.slice(0, 25) + "..." : conv.title,
            }
          : conv
      )
    );

    const currentInput = input.trim();
    const currentSystemPrompt = SKILL_TEMPLATES[selectedSkill].prompt;

    setInput("");
    setIsLoading(true);
    setStreamingContent("");

    let accumulatedContent = "";

    // 保存用户消息
    fetch("http://localhost:8080/ai/save-message", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: currentConvId, role: "user", content: currentInput }),
    });

    try {
      let url = `http://localhost:8080/ai/chat/stream?message=${encodeURIComponent(currentInput)}&conversationId=${currentConvId}`;
      if (selectedSkill !== 0) {
        url += `&systemPrompt=${encodeURIComponent(currentSystemPrompt)}`;
      }

      eventSourceRef.current = new EventSource(url);

      eventSourceRef.current.onmessage = (event) => {
        const data = event.data?.trim();
        if (!data) return;

        if (data === "[DONE]") {
          const finalContent = accumulatedContent.trim();
          if (finalContent) {
            const assistantMsg: Message = {
              id: Date.now().toString(),
              role: "assistant",
              content: finalContent,
            };

            setConversations(prev =>
              prev.map(conv =>
                conv.id === currentConvId ? { ...conv, messages: [...conv.messages, assistantMsg] } : conv
              )
            );

            fetch("http://localhost:8080/ai/save-message", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                conversationId: currentConvId,
                role: "assistant",
                content: finalContent,
              }),
            });
          }
          setStreamingContent("");
          setIsLoading(false);
          eventSourceRef.current?.close();
        } else if (data.startsWith("[ERROR]")) {
          alert(data);
          setIsLoading(false);
          eventSourceRef.current?.close();
        } else {
          accumulatedContent += data;
          setStreamingContent(prev => prev + data);
        }
      };
    } catch (error) {
      console.error(error);
      setIsLoading(false);
    }
  };

  const copyToClipboard = (content: string, id: string) => {
    navigator.clipboard.writeText(content);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const createNewConversation = async () => {
    const newId = "conv_" + Date.now();
    const newTitle = `新对话 ${conversations.length + 1}`;

    const newConv: Conversation = { id: newId, title: newTitle, messages: [] };
    setConversations(prev => [...prev, newConv]);
    setCurrentConvId(newId);

    fetch("http://localhost:8080/ai/save-conversation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: newId, title: newTitle }),
    });
  };

  const deleteConversation = (id: string) => {
    if (conversations.length === 1) {
      alert("至少保留一个对话！");
      return;
    }
    setConversations(prev => prev.filter(c => c.id !== id));
    if (currentConvId === id && conversations.length > 1) {
      setCurrentConvId(conversations[0].id);
    }
  };

  return (
    <div className="flex h-screen bg-gray-950 text-gray-100">
      {/* 侧边栏 */}
      <div className="w-72 border-r border-gray-800 flex flex-col">
        <div className="p-4 border-b border-gray-800 flex items-center justify-between">
          <h1 className="text-xl font-semibold flex items-center gap-2">
            <Bot className="w-6 h-6 text-emerald-500" /> 本地 AI 助手
          </h1>
          <button onClick={createNewConversation} className="p-2 hover:bg-gray-800 rounded-lg">
            <Plus className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          {conversations.map(conv => (
            <div
              key={conv.id}
              onClick={() => setCurrentConvId(conv.id)}
              className={`group px-4 py-3 rounded-xl cursor-pointer flex justify-between items-center ${
                conv.id === currentConvId ? "bg-gray-800" : "hover:bg-gray-900"
              }`}
            >
              <span className="line-clamp-1 flex-1 pr-2">{conv.title}</span>
              <button
                onClick={(e) => { e.stopPropagation(); deleteConversation(conv.id); }}
                className="opacity-0 group-hover:opacity-100 text-red-400 hover:text-red-500 p-1"
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* 主聊天区域 */}
      <div className="flex-1 flex flex-col">
        <div className="h-14 border-b border-gray-800 flex items-center px-6 justify-between">
          <div className="flex items-center gap-3">
            <Bot className="w-5 h-5 text-emerald-500" />
            <div>
              <p className="font-medium">Ollama 本地模型</p>
              <p className="text-xs text-gray-500">qwen2.5:7b • 支持文档对话</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* 文件上传 */}
            <label className="cursor-pointer flex items-center gap-2 bg-gray-800 hover:bg-gray-700 px-4 py-1.5 rounded-lg text-sm transition-colors">
              <Upload className="w-4 h-4" />
              上传文档
              <input
                type="file"
                accept=".txt,.md"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>

            {currentDocumentName && (
              <div className="text-xs text-emerald-400 bg-gray-800 px-3 py-1.5 rounded-lg flex items-center gap-1">
                📄 {currentDocumentName}
              </div>
            )}

            {/* 技能选择 */}
            <select
              value={selectedSkill}
              onChange={(e) => setSelectedSkill(Number(e.target.value))}
              className="bg-gray-800 border border-gray-700 rounded-lg px-4 py-1.5 text-sm focus:outline-none focus:border-emerald-500"
            >
              {SKILL_TEMPLATES.map((skill, index) => (
                <option key={index} value={index}>
                  {skill.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* 消息列表 */}
        <div className="flex-1 overflow-y-auto p-6 space-y-8">
          {currentConversation.messages.length === 0 && !streamingContent && (
            <div className="h-full flex flex-col items-center justify-center text-center">
              <Bot className="w-20 h-20 text-gray-600 mb-6" />
              <h2 className="text-3xl font-semibold mb-3">欢迎使用本地 AI 助手</h2>
              <p className="text-gray-400 max-w-md">支持多个对话 • 文件上传 • 技能切换</p>
            </div>
          )}

          {currentConversation.messages.map((msg) => (
            <div key={msg.id} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"} group`}>
              <div className={`max-w-3xl ${msg.role === "user" ? "bg-blue-600" : "bg-gray-800"} rounded-2xl px-5 py-4 relative`}>
                {msg.role === "assistant" && (
                  <button
                    onClick={() => copyToClipboard(msg.content, msg.id)}
                    className="absolute top-3 right-3 opacity-0 group-hover:opacity-100 text-gray-400 hover:text-white"
                  >
                    {copiedId === msg.id ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  </button>
                )}

                {msg.role === "user" ? (
                  <p className="whitespace-pre-wrap">{msg.content}</p>
                ) : (
                  <div className="prose prose-invert prose-pre:bg-gray-900 prose-pre:border prose-pre:border-gray-700 max-w-none">
                    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]}>
                      {msg.content}
                    </ReactMarkdown>
                  </div>
                )}
              </div>
            </div>
          ))}

          {streamingContent && (
            <div className="flex justify-start">
              <div className="bg-gray-800 rounded-2xl px-5 py-4 max-w-3xl">
                <div className="prose prose-invert prose-pre:bg-gray-900 prose-pre:border prose-pre:border-gray-700 max-w-none">
                  <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]}>
                    {streamingContent}
                  </ReactMarkdown>
                </div>
                <span className="inline-block w-2 h-4 bg-emerald-500 animate-pulse ml-1" />
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* 输入框 */}
        <div className="p-6 border-t border-gray-800 bg-gray-950">
          <div className="max-w-4xl mx-auto relative">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), sendMessage())}
              placeholder="输入消息...（Enter 发送）"
              className="w-full bg-gray-900 border border-gray-700 rounded-3xl px-6 py-4 pr-16 min-h-[56px] max-h-40 focus:outline-none focus:border-emerald-500 resize-y"
            />
            <button
              onClick={sendMessage}
              disabled={!input.trim() || isLoading}
              className="absolute right-4 bottom-3 p-3 bg-emerald-600 hover:bg-emerald-500 disabled:bg-gray-700 rounded-2xl transition-colors"
            >
              <Send className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;