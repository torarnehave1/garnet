import type { User } from '../lib/types'

const API = 'https://agent.vegvisr.org'

export type AzureApiFormat = 'anthropic' | 'openai'

export interface AzureChatModel {
  id: string
  modelId: string
  name: string
  endpoint: string
  deployment: string
  apiFormat: AzureApiFormat
  hasOwnKey: boolean
  updatedAt: string | null
}

export async function loadAzureModels(user: User): Promise<AzureChatModel[]> {
  if (!user.token) return []
  const r = await fetch(API + '/azure-models', {
    credentials: 'omit',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Token': user.token,
    },
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j?.error || `Azure models: HTTP ${r.status}`)
  return Array.isArray(j?.models) ? j.models : []
}
