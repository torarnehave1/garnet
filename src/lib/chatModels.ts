// The chat models available in Garnet, matching vegrai-chat's picker (vegrai-chat/src/lib/models.ts)
// plus the logged-in user's dynamic Azure Foundry models (loaded via src/api/azureModels.ts).
export interface ChatModel {
  id: string
  name: string
  group: string
}

export const CHAT_MODELS: ChatModel[] = [
  { id: 'auto', name: 'Auto', group: 'Anthropic' },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', group: 'Anthropic' },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5 (≈ 20× Haiku)', group: 'Anthropic' },
  { id: 'claude-opus-5-5', name: 'Opus 5.5 (≈ 40× Haiku)', group: 'Anthropic' },
  { id: 'openai/gpt-5.6-sol', name: 'GPT-5.6 Sol', group: 'OpenAI' },
  { id: 'openai/gpt-5.6-terra', name: 'GPT-5.6 Terra', group: 'OpenAI' },
  { id: 'openai/gpt-5.6-luna', name: 'GPT-5.6 Luna', group: 'OpenAI' },
  { id: 'grok/grok-4.5', name: 'Grok 4.5', group: 'Grok' },
  { id: 'grok/grok-4.3', name: 'Grok 4.3', group: 'Grok' },
  { id: 'gemini/gemini-2.5-flash', name: 'Gemini 2.5 Flash (own key)', group: 'Gemini' },
  { id: 'gemini/gemini-2.5-pro', name: 'Gemini 2.5 Pro (own key)', group: 'Gemini' },
  { id: 'kimi/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', group: 'Kimi' },
]

export const CHAT_MODEL_GROUPS = [...new Set(CHAT_MODELS.map((m) => m.group))]

const KEY = 'garnet_chat_model_v2'
let dynamicModelNames = new Map<string, string>()

export function setDynamicModels(models: { id: string; name: string }[]) {
  dynamicModelNames = new Map(models.map((m) => [m.id, m.name]))
}

export function readChatModel(): string {
  try {
    const s = localStorage.getItem(KEY)
    if (s && (CHAT_MODELS.some((m) => m.id === s) || s.startsWith('azure/'))) return s
  } catch {
    /* storage blocked */
  }
  return 'auto'
}

export function saveChatModel(id: string) {
  try {
    localStorage.setItem(KEY, id)
  } catch {
    /* storage blocked */
  }
}

export const DEFAULT_CHAT_MODEL = 'auto'

export const chatModelName = (id: string) =>
  !id
    ? ''
    : dynamicModelNames.get(id) ||
      CHAT_MODELS.find((m) => m.id === id)?.name ||
      id
        .replace(/^azure\//, 'Azure: ')
        .replace(/^claude-/, '')
        .replace(/-(\d)-(\d).*$/, ' $1.$2')
        .replace(/^./, (c) => c.toUpperCase())
